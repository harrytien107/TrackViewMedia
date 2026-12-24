import type { Platform } from './types';

export const CLIENT_LINKS_STORAGE_KEY = 'gsmr_client_links:v1';

export const PLATFORM_ORDER: readonly Platform[] = ['Instagram', 'TikTok', 'Facebook', 'YouTube'];

export const PLATFORM_SHORT_LABEL: Record<Platform, string> = {
  Instagram: 'IG',
  TikTok: 'TT',
  Facebook: 'FB',
  YouTube: 'YT',
};

export type ClientPlatformLinks = Partial<Record<Platform, string>>;
export type ClientLinksMap = Record<string, ClientPlatformLinks>;

/**
 * Verified default links for known GSMR HQ clients.
 * Users can override, clear, or add links for any client inline on /stats.
 */
export const DEFAULT_CLIENT_LINKS: ClientLinksMap = {
  ssam: {
    Instagram: 'https://www.instagram.com/ssam_kbbq/reels/',
    YouTube: 'https://www.youtube.com/@SSam-2026/shorts',
  },
  'tungthit sizzling steak': {
    TikTok: 'https://www.tiktok.com/@tungthitsizzlingsteak',
  },
  vietbible: {
    YouTube: 'https://www.youtube.com/@VietnamBible',
  },
};

export function normalizeClientKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function foodieLinkKey(foodieName: string): string {
  const normalized = normalizeClientKey(foodieName);
  return normalized ? `foodie:${normalized}` : '';
}

function isSafeHttpUrl(url: URL): boolean {
  return url.protocol === 'https:' || url.protocol === 'http:';
}

/**
 * Normalize a user-entered URL or @handle for a platform.
 * Returns null for empty input, a normalized https/http URL for valid input,
 * or throws an Error for malformed/unsupported values.
 */
export function normalizePlatformUrl(platform: Platform, raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;

  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) {
    const parsed = new URL(text);
    if (!isSafeHttpUrl(parsed)) {
      throw new Error(`Only http/https URLs are allowed for ${platform}.`);
    }
    return parsed.href;
  }

  if (/^(?:www\.)?(?:instagram\.com|instagr\.am|tiktok\.com|facebook\.com|fb\.com|m\.facebook\.com|youtube\.com|youtu\.be)\//i.test(text)) {
    const parsed = new URL(`https://${text}`);
    return parsed.href;
  }

  if (/^@?[A-Za-z0-9._-]+$/.test(text)) {
    const handle = text.replace(/^@/, '');
    switch (platform) {
      case 'Instagram':
        return `https://www.instagram.com/${handle}/reels/`;
      case 'TikTok':
        return `https://www.tiktok.com/@${handle}`;
      case 'Facebook':
        return `https://www.facebook.com/${handle}/reels/`;
      case 'YouTube':
        return `https://www.youtube.com/@${handle}/shorts`;
    }
  }

  throw new Error(`Enter a valid ${platform} URL or @handle.`);
}

export function resolveClientLinks(stored: ClientLinksMap, clientName: string): ClientPlatformLinks {
  const key = normalizeClientKey(clientName);
  if (!key) return {};
  const defaults = DEFAULT_CLIENT_LINKS[key] ?? {};
  const overrides = stored[key] ?? {};
  const out: ClientPlatformLinks = {};
  for (const platform of PLATFORM_ORDER) {
    const raw = Object.prototype.hasOwnProperty.call(overrides, platform)
      ? overrides[platform]
      : defaults[platform];
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const normalized = normalizePlatformUrl(platform, raw);
        if (normalized) out[platform] = normalized;
      } catch {
        // Ignore corrupted/invalid persisted values.
      }
    }
  }
  return out;
}

export function sanitizeLinksMap(value: unknown): ClientLinksMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: ClientLinksMap = {};
  for (const [rawKey, entry] of Object.entries(value as Record<string, unknown>)) {
    const key = normalizeClientKey(rawKey);
    if (!key || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const links: ClientPlatformLinks = {};
    for (const platform of PLATFORM_ORDER) {
      const candidate = (entry as Record<string, unknown>)[platform];
      if (typeof candidate === 'string') links[platform] = candidate.trim();
    }
    out[key] = links;
  }
  return out;
}

export async function loadClientLinks(): Promise<ClientLinksMap> {
  const data = await chrome.storage.local.get(CLIENT_LINKS_STORAGE_KEY);
  return sanitizeLinksMap(data[CLIENT_LINKS_STORAGE_KEY]);
}

export async function saveClientLinks(
  clientName: string,
  links: ClientPlatformLinks,
): Promise<ClientLinksMap> {
  const key = normalizeClientKey(clientName);
  if (!key) return loadClientLinks();
  const current = await loadClientLinks();
  const nextEntry: ClientPlatformLinks = {};
  for (const platform of PLATFORM_ORDER) {
    const raw = links[platform] ?? '';
    const normalized = normalizePlatformUrl(platform, raw);
    // Keep explicit empty string when clearing a default so it stays cleared.
    nextEntry[platform] = normalized ?? '';
  }
  const updated: ClientLinksMap = { ...current, [key]: nextEntry };
  await chrome.storage.local.set({ [CLIENT_LINKS_STORAGE_KEY]: updated });
  return updated;
}
