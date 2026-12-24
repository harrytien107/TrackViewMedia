import { formatViewsForCopy } from './clipboard';
import { localDate, verifiedCalendarDate, verifiedDateLabel, verifiedRelativeDate, verifiedTimestamp } from './metadata';
import { contextFromUrl } from './urls';
import type { Platform, VideoRecord } from './types';

export const CAPTURED_VIDEOS_STORAGE_KEY = 'tvm_captured_profile_videos:v1';
const MAX_PROFILES = 60;
const MAX_VIDEOS_PER_PROFILE = 80;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const RESERVED_FACEBOOK_SLUGS = new Set([
  'reel', 'reels', 'watch', 'videos', 'video', 'profile.php', 'people',
  'groups', 'events', 'marketplace', 'gaming', 'pages', 'share', 'sharer',
  'login', 'help', 'settings', 'notifications', 'messages',
]);

export interface CapturedVideo {
  video_id: string;
  video_url: string;
  platform: Platform;
  /** Calendar day YYYY-MM-DD in local time (or source-provided calendar day). */
  day: string | null;
  /** UTC calendar day YYYY-MM-DD when derived from an exact timestamp. */
  utc_day: string | null;
  /** Human-readable short date for tooltips and pickers. */
  date_label: string | null;
  /** Spreadsheet-ready integer string (e.g. "1200"). */
  views_number: string;
  /** Compact display views string (e.g. "≈ 1.2K" or "227"). */
  views_display: string;
  views_exact: boolean | null;
  caption: string | null;
  updated_at: number;
}

export type CapturedProfilesMap = Record<string, CapturedVideo[]>;

export type MatchResult =
  | { kind: 'exact' | 'near'; match: CapturedVideo; candidates: CapturedVideo[] }
  | { kind: 'ambiguous'; candidates: CapturedVideo[] }
  | { kind: 'none'; candidates: [] };

export function profileKey(platform: Platform, username: string): string | null {
  const clean = username.trim().replace(/^@/, '').toLowerCase();
  return clean ? `${platform}:${clean}` : null;
}

export function profileKeyFromUrl(url: string, expectedPlatform?: Platform): string | null {
  const ctx = contextFromUrl(url);
  if (ctx && ctx.kind === 'profile' && (!expectedPlatform || ctx.platform === expectedPlatform)) {
    return profileKey(ctx.platform, ctx.username);
  }
  if (!expectedPlatform || expectedPlatform === 'Facebook') {
    try {
      const parsed = new URL(url);
      if (/^(?:www\.|m\.|web\.)?facebook\.com$/i.test(parsed.hostname)) {
        const path = decodeURI(parsed.pathname);
        if (/^\/profile\.php$/i.test(path)) {
          const id = parsed.searchParams.get('id');
          if (id && /^\d+$/.test(id)) return profileKey('Facebook', id);
        }
        const person = path.match(/^\/people\/[^/]+\/(\d+)\/?$/i);
        if (person) return profileKey('Facebook', person[1]);
        const slug = path.match(/^\/([\w.-]+)(?:\/(?:reels|videos))?\/?$/i);
        if (slug && !RESERVED_FACEBOOK_SLUGS.has(slug[1].toLowerCase())) {
          return profileKey('Facebook', slug[1]);
        }
      }
    } catch {
      return null;
    }
  }
  return null;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDayParts(year: number, monthIndex: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

function localCalendarDay(date: Date): string {
  return formatDayParts(date.getFullYear(), date.getMonth(), date.getDate());
}

function inferYearForMonthDay(monthIndex: number, day: number, now: Date): string | null {
  let year = now.getFullYear();
  const candidate = new Date(Date.UTC(year, monthIndex, day));
  if (candidate.getUTCMonth() !== monthIndex || candidate.getUTCDate() !== day) return null;
  const nowUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  if (candidate.getTime() - nowUtc > 7 * 86_400_000) {
    year -= 1;
    const prev = new Date(Date.UTC(year, monthIndex, day));
    if (prev.getUTCMonth() !== monthIndex || prev.getUTCDate() !== day) return null;
  }
  return formatDayParts(year, monthIndex, day);
}

function dayFromDateLabel(label: string, now: Date): string | null {
  const valid = verifiedDateLabel(label);
  if (!valid) return null;
  const numeric = valid.match(/^(\d{1,2})[-/](\d{1,2})$/);
  if (numeric) {
    return inferYearForMonthDay(Number(numeric[1]) - 1, Number(numeric[2]), now);
  }
  const monthFirst = valid.match(/^([a-z]+)\.?\s+(\d{1,2})$/i);
  const dayFirst = valid.match(/^(\d{1,2})\s+([a-z]+)\.?$/i);
  const monthText = (monthFirst?.[1] ?? dayFirst?.[2] ?? '').toLowerCase();
  const day = Number(monthFirst?.[2] ?? dayFirst?.[1]);
  const monthIndex = MONTHS.findIndex((m) => monthText === m || monthText.startsWith(m));
  if (monthIndex < 0 || !Number.isInteger(day)) return null;
  return inferYearForMonthDay(monthIndex, day, now);
}

function dayFromRelativeLabel(relative: string, now: Date): string | null {
  const valid = verifiedRelativeDate(relative);
  if (!valid) return null;
  const lower = valid.toLowerCase();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (lower === 'today' || /\b(?:minutes?|hours?)\s+ago$/i.test(lower) || /^\d+\s*[mh]\b/i.test(lower)) {
    return localCalendarDay(base);
  }
  if (lower === 'yesterday') {
    base.setDate(base.getDate() - 1);
    return localCalendarDay(base);
  }
  const daysMatch = lower.match(/^(\d{1,3})\s*(?:days?\s+ago|d(?:\s+ago)?)$/);
  if (daysMatch) {
    const offset = Number(daysMatch[1]);
    if (offset >= 0 && offset <= 90) {
      base.setDate(base.getDate() - offset);
      return localCalendarDay(base);
    }
  }
  return null;
}

/**
 * Parse GSMR HQ's post date header, e.g. "Posted Tue 24 Nov · Reel",
 * "Posted Wed 14 Oct", or "Posted Mon 15 Dec 2025".
 */
export function parseGsmrPostedDate(text: string, now: Date = new Date()): string | null {
  const match = text.match(/Posted\s+(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\s+)?(\d{1,2})\s+([A-Za-z]{3,9})(?:\s+(\d{4}))?\b/i);
  if (!match) return null;
  const day = Number(match[1]);
  const monthText = match[2].toLowerCase();
  const monthIndex = MONTHS.findIndex((m) => monthText === m || monthText.startsWith(m));
  if (monthIndex < 0 || !Number.isInteger(day) || day < 1 || day > 31) return null;
  if (match[3]) {
    const year = Number(match[3]);
    const check = new Date(Date.UTC(year, monthIndex, day));
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== monthIndex || check.getUTCDate() !== day) {
      return null;
    }
    return formatDayParts(year, monthIndex, day);
  }
  return inferYearForMonthDay(monthIndex, day, now);
}

/** Map GSMR HQ platform row text to TrackViewMedia Platform (null for non-public formats like IG Story/Photo). */
export function gsmrRowPlatform(label: string): Platform | null {
  const norm = label.trim().replace(/\s+/g, ' ').toLowerCase();
  if (norm === 'ig reels' || norm === 'ig reel' || norm === 'instagram') return 'Instagram';
  if (norm === 'tiktok' || norm === 'tt') return 'TikTok';
  if (norm === 'fb' || norm === 'facebook') return 'Facebook';
  if (norm === 'yt' || norm === 'youtube' || norm === 'yt shorts') return 'YouTube';
  return null;
}

/** Parse a pasted clipboard snippet (e.g. "1200", "1.2K", "≈ 11.3K views", "12,345") into digits only. */
export function parseClipboardViewCount(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const firstLine = trimmed.split(/\r?\n/)[0]?.trim() ?? '';
  if (!firstLine) return null;
  const formatted = formatViewsForCopy(firstLine);
  if (formatted && /^\d+$/.test(formatted)) return formatted;
  const embedded = firstLine.match(/(\d+(?:[.,]\d+)?\s*[KMB]|\d{1,3}(?:,\d{3})+|\d+)/i);
  if (!embedded) return null;
  const fallback = formatViewsForCopy(embedded[1]);
  return fallback && /^\d+$/.test(fallback) ? fallback : null;
}

export function toCapturedVideo(record: VideoRecord, now: Date = new Date()): CapturedVideo | null {
  const viewsNumber = formatViewsForCopy(record.views);
  if (!viewsNumber || !/^\d+$/.test(viewsNumber)) return null;

  let day: string | null = null;
  let utcDay: string | null = null;
  let dateLabel: string | null = null;

  const iso = verifiedTimestamp(record.published_at);
  if (iso) {
    day = localCalendarDay(new Date(iso));
    utcDay = iso.slice(0, 10);
    dateLabel = localDate(iso).short;
  } else {
    const cal = verifiedCalendarDate(record.published_date);
    if (cal) {
      day = cal;
      utcDay = cal;
      dateLabel = localDate(null, cal).short;
    } else if (record.published_label) {
      day = dayFromDateLabel(record.published_label, now);
      utcDay = day;
      dateLabel = record.published_label;
    } else if (record.published_relative) {
      day = dayFromRelativeLabel(record.published_relative, now);
      utcDay = day;
      dateLabel = `~${record.published_relative}`;
    }
  }

  const viewsDisplay = `${record.views_exact === false ? '≈ ' : ''}${String(record.views)}`;
  return {
    video_id: record.video_id,
    video_url: record.video_url,
    platform: record.platform,
    day,
    utc_day: utcDay,
    date_label: dateLabel,
    views_number: viewsNumber,
    views_display: viewsDisplay,
    views_exact: record.views_exact ?? null,
    caption: record.caption ? record.caption.slice(0, 160) : null,
    updated_at: now.getTime(),
  };
}

function dayEpoch(day: string): number | null {
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function dayDistance(a: string, b: string): number {
  const ea = dayEpoch(a);
  const eb = dayEpoch(b);
  if (ea === null || eb === null) return Number.POSITIVE_INFINITY;
  return Math.round(Math.abs(ea - eb) / 86_400_000);
}

/**
 * Match a GSMR HQ post's posted calendar day against captured videos for one client+platform.
 * Prefers exact day matches (local or UTC), then falls back to ±1 day for timezone offsets.
 */
export function matchCapturedVideos(videos: readonly CapturedVideo[], postedDay: string): MatchResult {
  const exact: CapturedVideo[] = [];
  const near: CapturedVideo[] = [];
  for (const video of videos) {
    const d1 = video.day ? dayDistance(video.day, postedDay) : Number.POSITIVE_INFINITY;
    const d2 = video.utc_day ? dayDistance(video.utc_day, postedDay) : Number.POSITIVE_INFINITY;
    const dist = Math.min(d1, d2);
    if (dist === 0) exact.push(video);
    else if (dist === 1) near.push(video);
  }
  if (exact.length === 1) return { kind: 'exact', match: exact[0], candidates: exact };
  if (exact.length > 1) return { kind: 'ambiguous', candidates: exact };
  if (near.length === 1) return { kind: 'near', match: near[0], candidates: near };
  if (near.length > 1) return { kind: 'ambiguous', candidates: near };
  return { kind: 'none', candidates: [] };
}

function mergeCapturedEntry(prior: CapturedVideo | undefined, next: CapturedVideo): CapturedVideo {
  if (!prior) return next;
  const keepPriorViews = prior.views_exact === true && next.views_exact !== true;
  const keepPriorDate = Boolean(prior.day) && !next.day;
  return {
    ...prior,
    ...next,
    day: keepPriorDate ? prior.day : (next.day ?? prior.day),
    utc_day: keepPriorDate ? prior.utc_day : (next.utc_day ?? prior.utc_day),
    date_label: keepPriorDate ? prior.date_label : (next.date_label ?? prior.date_label),
    views_number: keepPriorViews ? prior.views_number : next.views_number,
    views_display: keepPriorViews ? prior.views_display : next.views_display,
    views_exact: keepPriorViews ? prior.views_exact : next.views_exact,
    caption: next.caption ?? prior.caption,
    updated_at: Math.max(prior.updated_at, next.updated_at),
  };
}

export function sanitizeCapturedProfiles(value: unknown): CapturedProfilesMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: CapturedProfilesMap = {};
  for (const [key, list] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const valid: CapturedVideo[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const v = item as Partial<CapturedVideo>;
      if (typeof v.video_id !== 'string' || typeof v.views_number !== 'string' || !/^\d+$/.test(v.views_number)) continue;
      if (v.platform !== 'Instagram' && v.platform !== 'TikTok' && v.platform !== 'Facebook' && v.platform !== 'YouTube') continue;
      valid.push({
        video_id: v.video_id,
        video_url: typeof v.video_url === 'string' ? v.video_url : '',
        platform: v.platform,
        day: typeof v.day === 'string' ? v.day : null,
        utc_day: typeof v.utc_day === 'string' ? v.utc_day : null,
        date_label: typeof v.date_label === 'string' ? v.date_label : null,
        views_number: v.views_number,
        views_display: typeof v.views_display === 'string' ? v.views_display : v.views_number,
        views_exact: typeof v.views_exact === 'boolean' ? v.views_exact : null,
        caption: typeof v.caption === 'string' ? v.caption : null,
        updated_at: typeof v.updated_at === 'number' ? v.updated_at : 0,
      });
    }
    if (valid.length) out[key] = valid;
  }
  return out;
}

export async function loadCapturedProfiles(): Promise<CapturedProfilesMap> {
  const data = await chrome.storage.local.get(CAPTURED_VIDEOS_STORAGE_KEY);
  return sanitizeCapturedProfiles(data[CAPTURED_VIDEOS_STORAGE_KEY]);
}

export function countCapturedStats(map: CapturedProfilesMap): { profiles: number; videos: number } {
  let profiles = 0;
  let videos = 0;
  for (const list of Object.values(map)) {
    if (list.length > 0) {
      profiles += 1;
      videos += list.length;
    }
  }
  return { profiles, videos };
}

export async function clearCapturedProfiles(): Promise<void> {
  await chrome.storage.local.remove(CAPTURED_VIDEOS_STORAGE_KEY);
}

export async function recordCapturedProfileVideos(
  key: string,
  records: readonly VideoRecord[],
  now: Date = new Date(),
): Promise<boolean> {
  const incoming = records
    .map((record) => toCapturedVideo(record, now))
    .filter((item): item is CapturedVideo => item !== null);
  if (!incoming.length) return false;

  const current = await loadCapturedProfiles();
  const existingList = current[key] ?? [];
  const byId = new Map<string, CapturedVideo>(existingList.map((item) => [item.video_id, item]));
  let changed = false;

  for (const item of incoming) {
    const prior = byId.get(item.video_id);
    const merged = mergeCapturedEntry(prior, item);
    if (
      !prior ||
      prior.views_number !== merged.views_number ||
      prior.day !== merged.day ||
      prior.utc_day !== merged.utc_day ||
      prior.caption !== merged.caption ||
      prior.views_exact !== merged.views_exact
    ) {
      changed = true;
    }
    byId.set(item.video_id, merged);
  }
  if (!changed) return false;

  // Prefer videos with a known date, then most recently updated.
  const sorted = Array.from(byId.values())
    .sort((a, b) => Number(Boolean(b.day)) - Number(Boolean(a.day)) || b.updated_at - a.updated_at)
    .slice(0, MAX_VIDEOS_PER_PROFILE);

  const next: CapturedProfilesMap = { ...current, [key]: sorted };

  // Evict oldest profiles if exceeding cap.
  const keys = Object.keys(next);
  if (keys.length > MAX_PROFILES) {
    const byFreshness = keys
      .map((k) => ({ k, latest: Math.max(...next[k].map((v) => v.updated_at), 0) }))
      .sort((a, b) => b.latest - a.latest)
      .slice(0, MAX_PROFILES);
    const keep = new Set(byFreshness.map((x) => x.k));
    for (const k of keys) if (!keep.has(k)) delete next[k];
  }

  await chrome.storage.local.set({ [CAPTURED_VIDEOS_STORAGE_KEY]: next });
  return true;
}
