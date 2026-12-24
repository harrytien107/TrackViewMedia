import {
  CLIENT_LINKS_STORAGE_KEY,
  PLATFORM_ORDER,
  PLATFORM_SHORT_LABEL,
  foodieLinkKey,
  loadClientLinks,
  normalizeClientKey,
  resolveClientLinks,
  sanitizeLinksMap,
  saveClientLinks,
  type ClientLinksMap,
  type ClientPlatformLinks,
} from '../shared/client-links';
import {
  CAPTURED_VIDEOS_STORAGE_KEY,
  clearCapturedProfiles,
  countCapturedStats,
  gsmrRowPlatform,
  loadCapturedProfiles,
  matchCapturedVideos,
  parseClipboardViewCount,
  parseGsmrPostedDate,
  profileKeyFromUrl,
  sanitizeCapturedProfiles,
  type CapturedProfilesMap,
  type CapturedVideo,
} from '../shared/captured-views';
import type { OpenUrlsRequest, OpenUrlsResponse, Platform } from '../shared/types';

export const GSMR_HOSTNAME = 'gsmr-hq.vercel.app';
const BAR_ATTR = 'client-links';
const POST_BAR_ATTR = 'post-autofill';
const MODAL_ATTR = 'client-links-modal';
const TOOLBAR_ATTR = 'autofill-toolbar';
const ROW_LEFT_ATTR = 'views-left';
const ROW_RIGHT_ATTR = 'views-right';
const PICKER_ATTR = 'views-picker';

const PLATFORM_PLACEHOLDERS: Record<Platform, string> = {
  Instagram: 'https://www.instagram.com/handle/reels/ or @handle',
  TikTok: 'https://www.tiktok.com/@handle or @handle',
  Facebook: 'https://www.facebook.com/page/reels/ or page',
  YouTube: 'https://www.youtube.com/@handle/shorts or @handle',
};

const PASTE_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6 2.5h4a1 1 0 0 1 1 1V4H5v-.5a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.4"/><path d="M5 3.5H3.5A1.5 1.5 0 0 0 2 5v8.5A1.5 1.5 0 0 0 3.5 15h9a1.5 1.5 0 0 0 1.5-1.5V5a1.5 1.5 0 0 0-1.5-1.5H11" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 8.5h5M5.5 11.2h3.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';

interface RowToolsState {
  row: HTMLElement;
  input: HTMLInputElement;
  leftHost: HTMLSpanElement;
  rightHost: HTMLSpanElement;
  pasteBtn: HTMLButtonElement;
  pickBtn: HTMLButtonElement;
  badgeBtn: HTMLButtonElement;
  candidates: CapturedVideo[];
  allPool: CapturedVideo[];
  matchedVideoId: string | null;
  feedbackTimer: number | null;
}

interface AutofillSummary {
  filled: number;
  ambiguous: number;
  skippedFilled: number;
  unmatched: number;
  hasCachedVideos: boolean;
}

let storedLinks: ClientLinksMap = {};
let capturedProfiles: CapturedProfilesMap = {};
let clientStatusNotes = new Map<string, string>();
let postStatusNotes = new WeakMap<HTMLElement, string>();
let globalStatusNote = '';
let initialized = false;
let scanTimer: number | null = null;
let pollTimer: number | null = null;
let observer: MutationObserver | null = null;
let storageListener: ((changes: Record<string, chrome.storage.StorageChange>, area: string) => void) | null = null;
let activeModal: HTMLDivElement | null = null;
let activePicker: HTMLDivElement | null = null;
const rowToolsMap = new Map<HTMLElement, RowToolsState>();

export function isGsmrHost(loc: Pick<Location, 'hostname'> = location): boolean {
  return loc.hostname === GSMR_HOSTNAME;
}

export function isGsmrStatsPage(loc: Pick<Location, 'hostname' | 'pathname'> = location): boolean {
  return isGsmrHost(loc) && (loc.pathname === '/stats' || loc.pathname.startsWith('/stats/'));
}

export function setReactInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (setter) setter.call(input, value);
  else input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function openUrls(urls: string[]): Promise<void> {
  if (!urls.length) return;
  try {
    const response = await chrome.runtime.sendMessage<OpenUrlsRequest, OpenUrlsResponse>({
      type: 'open-urls',
      urls,
    });
    if (response && response.opened > 0) return;
  } catch {
    // Fall back to window.open when background messaging is unavailable.
  }
  for (const url of urls) {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

function closeModal(): void {
  activeModal?.remove();
  activeModal = null;
}

function closePicker(): void {
  activePicker?.remove();
  activePicker = null;
}

function capturedVideosForClient(clientName: string, platform?: Platform): CapturedVideo[] {
  const links = resolveClientLinks(storedLinks, clientName);
  const platforms = platform ? [platform] : PLATFORM_ORDER;
  const collected: CapturedVideo[] = [];
  for (const plat of platforms) {
    const url = links[plat];
    if (!url) continue;
    const key = profileKeyFromUrl(url, plat);
    if (!key) continue;
    const list = capturedProfiles[key];
    if (list?.length) collected.push(...list);
  }
  return collected;
}

function countDatedCapturedForClient(clientName: string): number {
  return capturedVideosForClient(clientName).filter((item) => Boolean(item.day)).length;
}

export function extractFoodieName(post: HTMLElement): string | null {
  const head = post.querySelector('.stats-post-head');
  if (!head) return null;
  const titleText = head.querySelector('strong')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const foodiePrefix = titleText.match(/^Foodie:\s*(.+)$/i);
  if (foodiePrefix) return foodiePrefix[1].trim() || null;
  const isTaggedFoodie = Boolean(head.querySelector('.ptag-foodie')) ||
    /\bfoodie\s+collab\b/i.test(head.textContent ?? '');
  return isTaggedFoodie && titleText ? titleText : null;
}

function applyAutofilledInput(
  state: RowToolsState,
  video: CapturedVideo,
  note: string,
  allPool: CapturedVideo[],
): void {
  setReactInputValue(state.input, video.views_number);
  state.input.style.boxShadow = 'inset 0 0 0 1.5px #10b981';
  state.input.title = `${note}${video.caption ? `\n${video.caption}` : ''}`;
  state.allPool = allPool;
  state.matchedVideoId = video.video_id;
  state.candidates = [];
  state.badgeBtn.textContent = '✓';
  state.badgeBtn.title = `${state.input.title}\nClick to inspect or switch video`;
  state.badgeBtn.setAttribute('aria-label', `Auto-filled ${video.views_number}. Click to change video`);
  state.badgeBtn.hidden = false;
  state.pickBtn.hidden = true;
  updateRowToolsLayout(state);
}

function openCandidatePicker(state: RowToolsState, anchorBtn: HTMLElement, heading: string, items: CapturedVideo[]): void {
  closePicker();
  if (!items.length) return;

  const host = document.createElement('div');
  host.dataset.trackViewMedia = PICKER_ATTR;
  host.style.cssText = 'position:fixed!important;inset:0!important;z-index:2147483550!important;';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      .overlay { position:fixed; inset:0; background:transparent;
        font:500 12px/1.4 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif; color:#eef4fb; }
      .menu { position:fixed; width:310px; max-width:calc(100vw - 20px); max-height:280px; overflow:auto;
        background:#0f1b2b; border:1px solid #35506d; border-radius:10px;
        box-shadow:0 14px 36px rgba(0,0,0,.42); padding:8px; box-sizing:border-box; }
      .title { font-size:11px; font-weight:700; color:#9db4cb; padding:2px 6px 6px;
        display:flex; justify-content:space-between; align-items:center; gap:8px; }
      .item { display:flex; align-items:center; gap:6px; width:100%; margin:2px 0; }
      .choose { flex:1; min-width:0; text-align:left; cursor:pointer; background:#16263a; color:#f2f7fc;
        border:1px solid #2b425c; border-radius:7px; padding:7px 9px; font:inherit; }
      .choose:hover { background:#1d354f; border-color:#6be0c4; }
      .choose.active { border-color:#10b981; background:#12322d; }
      .top { display:flex; justify-content:space-between; gap:8px; font-weight:700; }
      .views { color:#6be0c4; }
      .date { color:#9fb4ca; font-weight:600; font-size:11px; }
      .cap { color:#c3d3e4; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; margin-top:2px; }
      .open { flex:0 0 auto; cursor:pointer; background:#102033; color:#b8cde2; border:1px solid #2e4560;
        border-radius:7px; padding:7px 8px; font:700 11px/1 inherit; }
      .open:hover { background:#1c334d; color:#fff; }
    </style>
    <div class="overlay">
      <div class="menu" role="menu" aria-label="Choose matching video views">
        <div class="title"><span class="heading"></span><span>Click to fill</span></div>
        <div class="list"></div>
      </div>
    </div>`;

  const overlay = shadow.querySelector<HTMLElement>('.overlay')!;
  const menu = shadow.querySelector<HTMLElement>('.menu')!;
  const headingEl = shadow.querySelector<HTMLElement>('.heading')!;
  const list = shadow.querySelector<HTMLElement>('.list')!;
  headingEl.textContent = heading;

  const anchorRect = anchorBtn.getBoundingClientRect();
  const top = Math.min(window.innerHeight - 220, Math.max(12, anchorRect.bottom + 6));
  const left = Math.min(window.innerWidth - 326, Math.max(12, anchorRect.left));
  menu.style.top = `${top}px`;
  menu.style.left = `${left}px`;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cleanup();
    }
  };
  const cleanup = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    closePicker();
  };
  window.addEventListener('keydown', onKeyDown, true);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) cleanup();
  });

  for (const candidate of items.slice(0, 20)) {
    const row = document.createElement('div');
    row.className = 'item';

    const choose = document.createElement('button');
    choose.type = 'button';
    choose.className = `choose${state.matchedVideoId === candidate.video_id ? ' active' : ''}`;
    const topLine = document.createElement('div');
    topLine.className = 'top';
    const viewsSpan = document.createElement('span');
    viewsSpan.className = 'views';
    viewsSpan.textContent = `${candidate.views_number} (${candidate.views_display})`;
    const dateSpan = document.createElement('span');
    dateSpan.className = 'date';
    dateSpan.textContent = candidate.date_label ?? candidate.day ?? 'No date';
    topLine.append(viewsSpan, dateSpan);
    choose.appendChild(topLine);
    if (candidate.caption) {
      const cap = document.createElement('div');
      cap.className = 'cap';
      cap.textContent = candidate.caption;
      choose.appendChild(cap);
    }
    choose.addEventListener('click', () => {
      applyAutofilledInput(
        state,
        candidate,
        `Picked ${candidate.views_number} (${candidate.date_label ?? candidate.day ?? ''})`,
        state.allPool.length ? state.allPool : items,
      );
      cleanup();
    });
    row.appendChild(choose);

    if (candidate.video_url) {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'open';
      openBtn.textContent = '↗';
      openBtn.title = `Open video: ${candidate.video_url}`;
      openBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        void openUrls([candidate.video_url]);
      });
      row.appendChild(openBtn);
    }

    list.appendChild(row);
  }

  document.body.appendChild(host);
  activePicker = host;
}

function autofillPostElement(post: HTMLElement, clientName: string): AutofillSummary {
  const foodieName = extractFoodieName(post);
  const linkOwner = foodieName ? foodieLinkKey(foodieName) : clientName;
  const datedVideos = countDatedCapturedForClient(linkOwner);
  const summary: AutofillSummary = {
    filled: 0,
    ambiguous: 0,
    skippedFilled: 0,
    unmatched: 0,
    hasCachedVideos: datedVideos > 0,
  };
  if (datedVideos === 0) return summary;

  const head = post.querySelector('.stats-post-head');
  const headText = head ? Array.from(head.childNodes).map((n) => n.textContent ?? '').join(' ') : '';
  const postedDay = parseGsmrPostedDate(headText);
  if (!postedDay) return summary;

  for (const row of Array.from(post.querySelectorAll<HTMLElement>('.stats-row:not(.stats-row-head)'))) {
    const platText = row.querySelector('.stats-plat')?.textContent ?? '';
    const platform = gsmrRowPlatform(platText);
    const isFoodieOther = Boolean(foodieName) && platText.trim().toLowerCase() === 'other';
    if (!platform && !isFoodieOther) continue;

    const state = ensureRowTools(row);
    if (!state) continue;

    if (state.input.value.trim()) {
      summary.skippedFilled += 1;
      continue;
    }

    const pool = platform
      ? capturedVideosForClient(linkOwner, platform)
      : capturedVideosForClient(linkOwner);
    state.allPool = pool;
    const match = matchCapturedVideos(pool, postedDay);
    if (match.kind === 'exact' || match.kind === 'near') {
      const matchedPlat = platform ?? match.match.platform;
      const note = match.kind === 'exact'
        ? `Auto-filled ${match.match.views_number} from ${matchedPlat} (${match.match.date_label ?? match.match.day})`
        : `Auto-filled ${match.match.views_number} from ${matchedPlat} (${match.match.date_label ?? match.match.day}, ±1d timezone match)`;
      applyAutofilledInput(state, match.match, note, pool);
      summary.filled += 1;
    } else if (match.kind === 'ambiguous') {
      state.candidates = match.candidates;
      state.pickBtn.textContent = `Pick (${match.candidates.length})`;
      state.pickBtn.title = `${match.candidates.length} videos matched ${postedDay} — click to choose`;
      state.pickBtn.hidden = false;
      state.badgeBtn.hidden = true;
      updateRowToolsLayout(state);
      summary.ambiguous += 1;
    } else {
      summary.unmatched += 1;
    }
  }
  return summary;
}

function autofillClientSection(section: HTMLElement, clientName: string): AutofillSummary {
  const summary: AutofillSummary = {
    filled: 0,
    ambiguous: 0,
    skippedFilled: 0,
    unmatched: 0,
    hasCachedVideos: countDatedCapturedForClient(clientName) > 0,
  };

  for (const post of Array.from(section.querySelectorAll<HTMLElement>('.stats-post'))) {
    const postSummary = autofillPostElement(post, clientName);
    if (postSummary.hasCachedVideos) summary.hasCachedVideos = true;
    summary.filled += postSummary.filled;
    summary.ambiguous += postSummary.ambiguous;
    summary.skippedFilled += postSummary.skippedFilled;
    summary.unmatched += postSummary.unmatched;
  }
  return summary;
}

function formatClientSummary(summary: AutofillSummary): string {
  if (!summary.hasCachedVideos) return 'Open links first to cache';
  const parts: string[] = [];
  if (summary.filled > 0) parts.push(`Filled ${summary.filled}`);
  if (summary.ambiguous > 0) parts.push(`${summary.ambiguous} pick`);
  if (parts.length) return parts.join(' · ');
  if (summary.skippedFilled > 0) return 'Already filled';
  return 'No date matches';
}

function runAutofillAll(): void {
  let totalFilled = 0;
  let totalAmbiguous = 0;
  let clientsWithFill = 0;
  let clientsWithCache = 0;

  for (const section of Array.from(document.querySelectorAll<HTMLElement>('section.stats-group'))) {
    const clientName = section.querySelector<HTMLElement>('h2.stats-group-title .client-tag')
      ?.textContent?.replace(/\s+/g, ' ').trim();
    if (!clientName) continue;
    const summary = autofillClientSection(section, clientName);
    if (summary.hasCachedVideos) {
      clientsWithCache += 1;
      clientStatusNotes.set(normalizeClientKey(clientName), formatClientSummary(summary));
    }
    if (summary.filled > 0) clientsWithFill += 1;
    totalFilled += summary.filled;
    totalAmbiguous += summary.ambiguous;
  }

  if (clientsWithCache === 0) {
    globalStatusNote = 'No cached profile videos yet — open client links first so TrackViewMedia can capture views.';
  } else if (totalFilled === 0 && totalAmbiguous === 0) {
    globalStatusNote = `Checked ${clientsWithCache} cached client${clientsWithCache === 1 ? '' : 's'} — no empty date matches found.`;
  } else {
    const parts: string[] = [];
    if (totalFilled > 0) {
      parts.push(`Filled ${totalFilled} view${totalFilled === 1 ? '' : 's'} across ${clientsWithFill} client${clientsWithFill === 1 ? '' : 's'}`);
    }
    if (totalAmbiguous > 0) {
      parts.push(`${totalAmbiguous} row${totalAmbiguous === 1 ? '' : 's'} need Pick`);
    }
    globalStatusNote = `${parts.join(' · ')}. Review and click Save stats.`;
  }

  refreshAllBars();
  refreshGlobalToolbar();
}

function openLinksEditor(storageName: string, displayName: string = storageName, handleHint?: string): void {
  closeModal();
  const current = resolveClientLinks(storedLinks, storageName);
  const host = document.createElement('div');
  host.dataset.trackViewMedia = MODAL_ATTR;
  host.style.cssText = 'position:fixed!important;inset:0!important;z-index:2147483600!important;';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      .backdrop { position:fixed; inset:0; background:rgba(7,14,24,.62); backdrop-filter:blur(2px);
        display:grid; place-items:center; padding:16px;
        font:500 13px/1.45 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif; color:#eef4fb; }
      .dialog { width:100%; max-width:460px; background:#0f1b2b; border:1px solid #2f455e;
        border-radius:12px; box-shadow:0 20px 50px rgba(0,0,0,.45); padding:18px 20px; box-sizing:border-box; }
      .head { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:6px; }
      h2 { margin:0; font-size:16px; font-weight:700; color:#f7fbff; }
      .close { background:none; border:none; color:#9fb3c8; font-size:18px; line-height:1;
        cursor:pointer; padding:4px 6px; border-radius:6px; }
      .close:hover { background:rgba(255,255,255,.08); color:#fff; }
      .hint { margin:0 0 14px; font-size:12px; color:#9db1c7; }
      .fields { display:flex; flex-direction:column; gap:10px; }
      label { display:flex; flex-direction:column; gap:4px; font-size:12px; font-weight:650; color:#d7e4f2; }
      input { width:100%; box-sizing:border-box; background:#091320; color:#f4f9ff;
        border:1px solid #3c536d; border-radius:8px; padding:8px 10px;
        font:500 12.5px/1.35 inherit; }
      input:focus { outline:2px solid #6be0c4; outline-offset:1px; border-color:#6be0c4; }
      .error { margin:10px 0 0; font-size:12px; color:#ff9696; min-height:16px; }
      .actions { display:flex; justify-content:flex-end; gap:8px; margin-top:14px; }
      .btn { cursor:pointer; border-radius:8px; padding:8px 14px; font:700 12.5px/1.2 inherit; }
      .btn-cancel { background:#182a3e; color:#cfe0f2; border:1px solid #354c66; }
      .btn-cancel:hover { background:#20364f; }
      .btn-save { background:#6be0c4; color:#071b1a; border:1px solid #6be0c4; }
      .btn-save:hover { background:#85ecd3; }
      button:focus-visible { outline:2px solid #ffdf69; outline-offset:2px; }
    </style>
    <div class="backdrop" role="presentation">
      <form class="dialog" role="dialog" aria-modal="true" aria-label="Edit platform links">
        <div class="head">
          <h2></h2>
          <button type="button" class="close" aria-label="Close">×</button>
        </div>
        <p class="hint">Paste a full URL or just a @handle (automatically links to Reels / Shorts).</p>
        <div class="fields"></div>
        <p class="error" role="alert"></p>
        <div class="actions">
          <button type="button" class="btn btn-cancel">Cancel</button>
          <button type="submit" class="btn btn-save">Save links</button>
        </div>
      </form>
    </div>`;

  const title = shadow.querySelector('h2')!;
  title.textContent = `${displayName} — Platform links`;
  if (handleHint && /^[A-Za-z0-9._-]+$/.test(handleHint)) {
    const hintEl = shadow.querySelector<HTMLElement>('.hint');
    if (hintEl) {
      hintEl.textContent = `Paste a full URL or just @${handleHint} (automatically links to Reels / Shorts).`;
    }
  }
  const fields = shadow.querySelector('.fields')!;
  const errorEl = shadow.querySelector<HTMLElement>('.error')!;
  const inputs = new Map<Platform, HTMLInputElement>();

  for (const platform of PLATFORM_ORDER) {
    const label = document.createElement('label');
    label.textContent = platform;
    const input = document.createElement('input');
    input.type = 'text';
    input.name = platform;
    input.value = current[platform] ?? '';
    input.placeholder = PLATFORM_PLACEHOLDERS[platform];
    input.autocomplete = 'off';
    label.appendChild(input);
    fields.appendChild(label);
    inputs.set(platform, input);
  }

  const backdrop = shadow.querySelector<HTMLElement>('.backdrop')!;
  const form = shadow.querySelector<HTMLFormElement>('form')!;
  const closeBtn = shadow.querySelector<HTMLButtonElement>('.close')!;
  const cancelBtn = shadow.querySelector<HTMLButtonElement>('.btn-cancel')!;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cleanupAndClose();
    }
  };
  const cleanupAndClose = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    closeModal();
  };

  window.addEventListener('keydown', onKeyDown, true);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) cleanupAndClose();
  });
  closeBtn.addEventListener('click', cleanupAndClose);
  cancelBtn.addEventListener('click', cleanupAndClose);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    errorEl.textContent = '';
    const draft: ClientPlatformLinks = {};
    for (const platform of PLATFORM_ORDER) {
      draft[platform] = inputs.get(platform)?.value ?? '';
    }
    void saveClientLinks(storageName, draft).then((updated) => {
      storedLinks = updated;
      refreshAllBars();
      refreshGlobalToolbar();
      scanGsmrStats();
      cleanupAndClose();
    }).catch((err: unknown) => {
      errorEl.textContent = err instanceof Error ? err.message : 'Could not save links.';
    });
  });

  document.body.appendChild(host);
  activeModal = host;
  inputs.get('Instagram')?.focus();
}

function renderBar(host: HTMLElement, clientName: string, slot: string): void {
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const links = resolveClientLinks(storedLinks, clientName);
  const configured = PLATFORM_ORDER.filter((platform) => Boolean(links[platform]));
  const cachedCount = countDatedCapturedForClient(clientName);
  const note = clientStatusNotes.get(normalizeClientKey(clientName)) ?? '';

  shadow.innerHTML = `
    <style>
      :host { all: initial; display:inline-flex; align-items:center; vertical-align:middle; }
      .bar { display:inline-flex; flex-wrap:wrap; align-items:center; gap:4px;
        font:600 11px/1 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif; }
      button { pointer-events:auto; cursor:pointer; display:inline-flex; align-items:center; gap:3px;
        height:24px; padding:0 8px; border-radius:6px; box-sizing:border-box;
        font:650 11px/1 inherit; transition:filter .12s ease, background .12s ease; }
      button:hover:not(:disabled) { filter:brightness(1.08); }
      button:focus-visible { outline:2px solid #0f766e; outline-offset:1px; }
      .plat { border:1px solid transparent; }
      .plat-Instagram { background:#fce7f3; color:#9d174d; border-color:#f9a8d4; }
      .plat-TikTok { background:#e2e8f0; color:#0f172a; border-color:#cbd5e1; }
      .plat-Facebook { background:#dbeafe; color:#1d4ed8; border-color:#93c5fd; }
      .plat-YouTube { background:#fee2e2; color:#b91c1c; border-color:#fca5a5; }
      .open-all { background:#0f172a; color:#f8fafc; border:1px solid #0f172a; }
      .autofill { background:#0d9488; color:#fff; border:1px solid #0f766e; }
      .autofill.empty { background:#f0fdfa; color:#0f766e; border-color:#99f6e4; }
      .edit { background:#f8fafc; color:#334155; border:1px solid #cbd5e1; }
      .edit:hover { background:#e2e8f0; }
      .note { font-size:11px; font-weight:600; color:#0f766e; margin-left:4px; }
    </style>
    <div class="bar"></div>`;

  const bar = shadow.querySelector<HTMLElement>('.bar')!;

  for (const platform of configured) {
    const url = links[platform]!;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `plat plat-${platform}`;
    btn.dataset.platform = platform;
    btn.textContent = `${PLATFORM_SHORT_LABEL[platform]} ↗`;
    btn.title = `Open ${clientName} on ${platform}\n${url}`;
    btn.setAttribute('aria-label', `Open ${clientName} on ${platform}`);
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void openUrls([url]);
    });
    bar.appendChild(btn);
  }

  if (configured.length >= 2) {
    const openAll = document.createElement('button');
    openAll.type = 'button';
    openAll.className = 'open-all';
    openAll.textContent = 'Open all';
    openAll.title = `Open all ${configured.length} platforms for ${clientName}`;
    openAll.setAttribute('aria-label', `Open all platforms for ${clientName}`);
    openAll.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void openUrls(configured.map((platform) => links[platform]!));
    });
    bar.appendChild(openAll);
  }

  if (slot === 'group' && configured.length > 0) {
    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = `autofill${cachedCount > 0 ? '' : ' empty'}`;
    autoBtn.textContent = cachedCount > 0 ? `Auto-fill (${cachedCount})` : 'Auto-fill';
    autoBtn.title = cachedCount > 0
      ? `Auto-fill empty Views inputs for ${clientName} from ${cachedCount} cached video${cachedCount === 1 ? '' : 's'}`
      : `Open ${clientName}'s platform links first so TrackViewMedia caches their views`;
    autoBtn.setAttribute('aria-label', `Auto-fill views for ${clientName}`);
    autoBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const section = host.closest<HTMLElement>('section.stats-group');
      if (!section) return;
      const summary = autofillClientSection(section, clientName);
      clientStatusNotes.set(normalizeClientKey(clientName), formatClientSummary(summary));
      renderBar(host, clientName, slot);
    });
    bar.appendChild(autoBtn);
  }

  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'edit';
  edit.textContent = configured.length ? 'Edit' : '+ Set links';
  edit.title = configured.length
    ? `Edit platform links for ${clientName}`
    : `Set platform links for ${clientName}`;
  edit.setAttribute('aria-label', `Edit platform links for ${clientName}`);
  edit.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openLinksEditor(clientName);
  });
  bar.appendChild(edit);

  if (slot === 'group' && note) {
    const noteEl = document.createElement('span');
    noteEl.className = 'note';
    noteEl.textContent = note;
    bar.appendChild(noteEl);
  }
}

function ensureBar(container: HTMLElement, clientName: string, slot: string): HTMLElement {
  const existing = container.querySelector<HTMLElement>(`:scope > [data-track-view-media="${BAR_ATTR}"][data-tvm-slot="${slot}"]`);
  const normalized = normalizeClientKey(clientName);
  if (existing) {
    if (existing.dataset.tvmClientKey !== normalized) {
      existing.dataset.tvmClient = clientName;
      existing.dataset.tvmClientKey = normalized;
      renderBar(existing, clientName, slot);
    }
    return existing;
  }
  const host = document.createElement('span');
  host.dataset.trackViewMedia = BAR_ATTR;
  host.dataset.tvmSlot = slot;
  host.dataset.tvmClient = clientName;
  host.dataset.tvmClientKey = normalized;
  host.style.cssText = 'display:inline-flex!important;align-items:center!important;margin-left:8px!important;vertical-align:middle!important;';
  container.appendChild(host);
  renderBar(host, clientName, slot);
  return host;
}

function renderPostAutofillBar(host: HTMLElement, post: HTMLElement, clientName: string): void {
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const cachedCount = countDatedCapturedForClient(clientName);
  const note = postStatusNotes.get(post) ?? '';

  shadow.innerHTML = `
    <style>
      :host { all: initial; display:inline-flex; align-items:center; margin-left:auto; }
      .post-bar { display:inline-flex; align-items:center; gap:6px;
        font:600 11px/1 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif; }
      .btn { pointer-events:auto; cursor:pointer; height:22px; padding:0 8px; border-radius:6px;
        border:1px solid #99f6e4; background:#f0fdfa; color:#0f766e; font:650 11px/1 inherit; }
      .btn:hover { background:#ccfbf1; border-color:#5eead4; }
      .btn.ready { background:#0d9488; border-color:#0f766e; color:#fff; }
      .btn.ready:hover { background:#0f766e; }
      .btn:focus-visible { outline:2px solid #0f766e; outline-offset:1px; }
      .note { font-size:11px; font-weight:600; color:#0f766e; }
    </style>
    <div class="post-bar">
      <button type="button" class="btn"></button>
      <span class="note"></span>
    </div>`;

  const btn = shadow.querySelector<HTMLButtonElement>('.btn')!;
  const noteEl = shadow.querySelector<HTMLElement>('.note')!;
  btn.className = `btn${cachedCount > 0 ? ' ready' : ''}`;
  btn.textContent = 'Auto-fill post';
  btn.title = cachedCount > 0
    ? `Auto-fill empty Views inputs for this post only (${cachedCount} cached videos for ${clientName})`
    : `Open ${clientName}'s platform links first to cache videos`;
  btn.setAttribute('aria-label', `Auto-fill views for this ${clientName} post`);
  noteEl.textContent = note;
  noteEl.hidden = !note;

  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const summary = autofillPostElement(post, clientName);
    postStatusNotes.set(post, formatClientSummary(summary));
    renderPostAutofillBar(host, post, clientName);
  });
}

function renderFoodiePostBar(host: HTMLElement, post: HTMLElement, clientName: string, foodieName: string): void {
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const key = foodieLinkKey(foodieName);
  const links = resolveClientLinks(storedLinks, key);
  const configured = PLATFORM_ORDER.filter((platform) => Boolean(links[platform]));
  const cachedCount = countDatedCapturedForClient(key);
  const note = postStatusNotes.get(post) ?? '';

  shadow.innerHTML = `
    <style>
      :host { all: initial; display:inline-flex; align-items:center; margin-left:auto; }
      .post-bar { display:inline-flex; flex-wrap:wrap; align-items:center; gap:4px;
        font:600 11px/1 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif; }
      button { pointer-events:auto; cursor:pointer; display:inline-flex; align-items:center; gap:3px;
        height:22px; padding:0 7px; border-radius:6px; box-sizing:border-box;
        font:650 11px/1 inherit; transition:filter .12s ease, background .12s ease; }
      button:hover { filter:brightness(1.06); }
      button:focus-visible { outline:2px solid #0f766e; outline-offset:1px; }
      .plat { border:1px solid transparent; }
      .plat-Instagram { background:#fce7f3; color:#9d174d; border-color:#f9a8d4; }
      .plat-TikTok { background:#e2e8f0; color:#0f172a; border-color:#cbd5e1; }
      .plat-Facebook { background:#dbeafe; color:#1d4ed8; border-color:#93c5fd; }
      .plat-YouTube { background:#fee2e2; color:#b91c1c; border-color:#fca5a5; }
      .open-all { background:#0f172a; color:#f8fafc; border:1px solid #0f172a; }
      .btn { border:1px solid #99f6e4; background:#f0fdfa; color:#0f766e; }
      .btn.ready { background:#0d9488; border-color:#0f766e; color:#fff; }
      .edit { background:#fffbeb; color:#92400e; border:1px solid #fcd34d; }
      .edit:hover { background:#fef3c7; }
      .note { font-size:11px; font-weight:600; color:#0f766e; margin-left:2px; }
    </style>
    <div class="post-bar"></div>`;

  const bar = shadow.querySelector<HTMLElement>('.post-bar')!;

  for (const platform of configured) {
    const url = links[platform]!;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `plat plat-${platform}`;
    btn.dataset.platform = platform;
    btn.textContent = `${PLATFORM_SHORT_LABEL[platform]} ↗`;
    btn.title = `Open foodie ${foodieName} on ${platform}\n${url}`;
    btn.setAttribute('aria-label', `Open foodie ${foodieName} on ${platform}`);
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void openUrls([url]);
    });
    bar.appendChild(btn);
  }

  if (configured.length >= 2) {
    const openAll = document.createElement('button');
    openAll.type = 'button';
    openAll.className = 'open-all';
    openAll.textContent = 'Open all';
    openAll.title = `Open all ${configured.length} platforms for foodie ${foodieName}`;
    openAll.setAttribute('aria-label', `Open all platforms for foodie ${foodieName}`);
    openAll.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void openUrls(configured.map((platform) => links[platform]!));
    });
    bar.appendChild(openAll);
  }

  if (configured.length > 0) {
    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = `btn${cachedCount > 0 ? ' ready' : ''}`;
    autoBtn.textContent = cachedCount > 0 ? `Auto-fill (${cachedCount})` : 'Auto-fill';
    autoBtn.title = cachedCount > 0
      ? `Auto-fill views from ${foodieName}'s cached videos (${cachedCount})`
      : `Open ${foodieName}'s links first to cache their views`;
    autoBtn.setAttribute('aria-label', `Auto-fill views for foodie ${foodieName}`);
    autoBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const summary = autofillPostElement(post, clientName);
      postStatusNotes.set(post, formatClientSummary(summary));
      renderFoodiePostBar(host, post, clientName, foodieName);
    });
    bar.appendChild(autoBtn);
  }

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'edit';
  editBtn.textContent = configured.length ? 'Edit foodie' : '+ Foodie links';
  editBtn.title = configured.length
    ? `Edit platform links for foodie ${foodieName}`
    : `Set platform links for foodie ${foodieName}`;
  editBtn.setAttribute('aria-label', `Edit platform links for foodie ${foodieName}`);
  editBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openLinksEditor(key, `${foodieName} (Foodie)`, foodieName);
  });
  bar.appendChild(editBtn);

  if (note) {
    const noteEl = document.createElement('span');
    noteEl.className = 'note';
    noteEl.textContent = note;
    bar.appendChild(noteEl);
  }
}

function ensurePostAutofillBar(post: HTMLElement, clientName: string): HTMLElement | null {
  const head = post.querySelector<HTMLElement>('.stats-post-head');
  if (!head) return null;
  const foodieName = extractFoodieName(post);
  const existing = head.querySelector<HTMLElement>(`:scope > [data-track-view-media="${POST_BAR_ATTR}"]`);

  if (foodieName) {
    const normalized = foodieLinkKey(foodieName);
    if (existing) {
      existing.dataset.tvmClient = clientName;
      existing.dataset.tvmFoodie = foodieName;
      existing.dataset.tvmClientKey = normalized;
      renderFoodiePostBar(existing, post, clientName, foodieName);
      return existing;
    }
    const host = document.createElement('span');
    host.dataset.trackViewMedia = POST_BAR_ATTR;
    host.dataset.tvmClient = clientName;
    host.dataset.tvmFoodie = foodieName;
    host.dataset.tvmClientKey = normalized;
    host.style.cssText = 'display:inline-flex!important;align-items:center!important;margin-left:auto!important;';
    head.appendChild(host);
    renderFoodiePostBar(host, post, clientName, foodieName);
    return host;
  }

  const links = resolveClientLinks(storedLinks, clientName);
  const hasLinks = PLATFORM_ORDER.some((platform) => Boolean(links[platform]));
  if (!hasLinks) {
    existing?.remove();
    return null;
  }
  const normalized = normalizeClientKey(clientName);
  if (existing) {
    delete existing.dataset.tvmFoodie;
    if (existing.dataset.tvmClientKey !== normalized) {
      existing.dataset.tvmClient = clientName;
      existing.dataset.tvmClientKey = normalized;
    }
    renderPostAutofillBar(existing, post, clientName);
    return existing;
  }
  const host = document.createElement('span');
  host.dataset.trackViewMedia = POST_BAR_ATTR;
  host.dataset.tvmClient = clientName;
  host.dataset.tvmClientKey = normalized;
  host.style.cssText = 'display:inline-flex!important;align-items:center!important;margin-left:auto!important;';
  head.appendChild(host);
  renderPostAutofillBar(host, post, clientName);
  return host;
}

function renderGlobalToolbar(host: HTMLElement): void {
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const sections = Array.from(document.querySelectorAll<HTMLElement>('section.stats-group'));
  let cachedClients = 0;
  let totalCachedVideos = 0;
  for (const section of sections) {
    const name = section.querySelector<HTMLElement>('h2.stats-group-title .client-tag')
      ?.textContent?.replace(/\s+/g, ' ').trim();
    if (!name) continue;
    const count = countDatedCapturedForClient(name);
    if (count > 0) {
      cachedClients += 1;
      totalCachedVideos += count;
    }
  }
  const cacheStats = countCapturedStats(capturedProfiles);

  shadow.innerHTML = `
    <style>
      :host { all: initial; display:block; margin:8px 0 12px; }
      .wrap { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:8px 12px;
        border-radius:10px; background:#f0fdfa; border:1px solid #99f6e4;
        font:500 12px/1.4 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif; color:#134e4a; }
      .btn { cursor:pointer; background:#0d9488; color:#fff; border:1px solid #0f766e;
        border-radius:7px; padding:6px 12px; font:700 12px/1.2 inherit; }
      .btn:hover { background:#0f766e; }
      .clear-cache { cursor:pointer; background:#fff; color:#475569; border:1px solid #cbd5e1;
        border-radius:7px; padding:6px 10px; font:650 11.5px/1.2 inherit; margin-left:auto; }
      .clear-cache:hover:not(:disabled) { background:#f1f5f9; color:#0f172a; border-color:#94a3b8; }
      .clear-cache:disabled { opacity:.45; cursor:not-allowed; }
      button:focus-visible { outline:2px solid #0f766e; outline-offset:2px; }
      .meta { color:#115e59; font-size:12px; }
      .status { color:#0f766e; font-weight:650; }
    </style>
    <div class="wrap">
      <button type="button" class="btn">Auto-fill all views</button>
      <span class="meta"></span>
      <button type="button" class="clear-cache">Clear cache</button>
    </div>`;

  const btn = shadow.querySelector<HTMLButtonElement>('.btn')!;
  const meta = shadow.querySelector<HTMLElement>('.meta')!;
  const clearBtn = shadow.querySelector<HTMLButtonElement>('.clear-cache')!;
  btn.addEventListener('click', (event) => {
    event.preventDefault();
    runAutofillAll();
  });

  clearBtn.disabled = cacheStats.videos === 0;
  clearBtn.title = cacheStats.videos > 0
    ? `Clear ${cacheStats.videos} cached video${cacheStats.videos === 1 ? '' : 's'} across ${cacheStats.profiles} profile${cacheStats.profiles === 1 ? '' : 's'} (keeps saved client & foodie links)`
    : 'No cached profile videos to clear';
  clearBtn.addEventListener('click', (event) => {
    event.preventDefault();
    if (cacheStats.videos === 0) return;
    void clearCapturedProfiles().then(() => {
      capturedProfiles = {};
      clientStatusNotes.clear();
      postStatusNotes = new WeakMap();
      globalStatusNote = 'Auto-fill cache cleared (saved links kept).';
      refreshAllBars();
      refreshGlobalToolbar();
    }).catch(() => {
      globalStatusNote = 'Could not clear auto-fill cache.';
      refreshGlobalToolbar();
    });
  });

  if (globalStatusNote) {
    meta.className = 'meta status';
    meta.textContent = globalStatusNote;
  } else if (cachedClients > 0) {
    meta.textContent = `${cachedClients}/${sections.length} clients cached (${totalCachedVideos} videos) · Auto-fill all, per client, or per post.`;
  } else if (cacheStats.videos > 0) {
    meta.textContent = `${cacheStats.videos} cached videos across ${cacheStats.profiles} profile${cacheStats.profiles === 1 ? '' : 's'} · Set client links to match them.`;
  } else {
    meta.textContent = 'Open a client’s platform links to capture views for Auto-fill, or use the paste button inside any Views box.';
  }
}

function ensureGlobalToolbar(): HTMLElement | null {
  const queue = document.querySelector<HTMLElement>('.stats-queue');
  if (!queue) return null;
  const existing = queue.querySelector<HTMLElement>(`:scope > [data-track-view-media="${TOOLBAR_ATTR}"]`);
  if (existing) {
    renderGlobalToolbar(existing);
    return existing;
  }
  const host = document.createElement('div');
  host.dataset.trackViewMedia = TOOLBAR_ATTR;
  const firstGroup = queue.querySelector('section.stats-group');
  if (firstGroup) queue.insertBefore(host, firstGroup);
  else queue.prepend(host);
  renderGlobalToolbar(host);
  return host;
}

function refreshGlobalToolbar(): void {
  const host = document.querySelector<HTMLElement>(`[data-track-view-media="${TOOLBAR_ATTR}"]`);
  if (host) renderGlobalToolbar(host);
}

function findViewsInput(row: HTMLElement): HTMLInputElement | null {
  return row.querySelector<HTMLInputElement>('input[aria-label*="views" i]') ??
    row.querySelector<HTMLInputElement>('input');
}

function updateRowToolsLayout(state: RowToolsState): void {
  // Keep right side strictly for Paste so numbers are never hidden.
  if (state.input.style.paddingRight !== '30px') {
    state.input.style.paddingRight = '30px';
  }
  // Reserve left padding only when the green ✓ indicator or Pick button is visible.
  const padLeft = !state.pickBtn.hidden
    ? '68px'
    : !state.badgeBtn.hidden
      ? '26px'
      : (state.input.dataset.tvmPrevPadLeft ?? '');
  if (state.input.style.paddingLeft !== padLeft) {
    state.input.style.paddingLeft = padLeft;
  }

  const rowRect = state.row.getBoundingClientRect();
  const inputRect = state.input.getBoundingClientRect();
  if (rowRect.width > 0 && inputRect.width > 0) {
    const leftOffset = Math.max(2, Math.round(inputRect.left - rowRect.left + 4));
    const rightOffset = Math.max(2, Math.round(rowRect.right - inputRect.right + 3));
    const topCenter = Math.round(inputRect.top - rowRect.top + inputRect.height / 2);

    state.leftHost.style.left = `${leftOffset}px`;
    state.leftHost.style.top = `${topCenter}px`;
    state.leftHost.style.transform = 'translateY(-50%)';

    state.rightHost.style.right = `${rightOffset}px`;
    state.rightHost.style.top = `${topCenter}px`;
    state.rightHost.style.transform = 'translateY(-50%)';
  } else {
    state.leftHost.style.left = '4px';
    state.leftHost.style.top = '50%';
    state.leftHost.style.transform = 'translateY(-50%)';

    state.rightHost.style.right = '4px';
    state.rightHost.style.top = '50%';
    state.rightHost.style.transform = 'translateY(-50%)';
  }
}

function flashPasteFeedback(state: RowToolsState, symbol: string, kind: 'ok' | 'err', tooltip: string): void {
  if (state.feedbackTimer !== null) window.clearTimeout(state.feedbackTimer);
  state.pasteBtn.dataset.state = kind;
  state.pasteBtn.textContent = symbol;
  state.pasteBtn.title = tooltip;
  state.feedbackTimer = window.setTimeout(() => {
    state.feedbackTimer = null;
    delete state.pasteBtn.dataset.state;
    state.pasteBtn.innerHTML = PASTE_ICON_SVG;
    state.pasteBtn.title = 'Paste view count from clipboard';
  }, 1300);
}

function ensureRowTools(row: HTMLElement): RowToolsState | null {
  const existing = rowToolsMap.get(row);
  if (existing && existing.leftHost.isConnected && existing.rightHost.isConnected && existing.input.isConnected) {
    updateRowToolsLayout(existing);
    return existing;
  }
  const input = findViewsInput(row);
  if (!input) return null;

  if (getComputedStyle(row).position === 'static') {
    row.dataset.tvmPrevPosition = row.style.position;
    row.style.position = 'relative';
  }
  if (input.dataset.tvmPrevPadLeft === undefined) {
    input.dataset.tvmPrevPadLeft = input.style.paddingLeft;
  }
  if (input.dataset.tvmPrevPadRight === undefined) {
    input.dataset.tvmPrevPadRight = input.style.paddingRight;
  }

  // Left slot inside Views box: green ✓ indicator (clickable to inspect/change) or amber Pick (N)
  const leftHost = document.createElement('span');
  leftHost.dataset.trackViewMedia = ROW_LEFT_ATTR;
  leftHost.style.cssText = 'position:absolute!important;z-index:5!important;display:inline-flex!important;align-items:center!important;pointer-events:none!important;';
  const leftShadow = leftHost.attachShadow({ mode: 'open' });
  leftShadow.innerHTML = `
    <style>
      :host { all: initial; }
      .left-tools { display:inline-flex; align-items:center; gap:3px;
        font:600 10.5px/1 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif; }
      .badge { pointer-events:auto; cursor:pointer; display:inline-grid; place-items:center;
        width:18px; height:18px; padding:0; border-radius:999px; box-sizing:border-box;
        border:1px solid #34d399; background:#d1fae5; color:#047857; font:700 11px/1 inherit; }
      .badge:hover { background:#a7f3d0; border-color:#10b981; }
      .pick { pointer-events:auto; cursor:pointer; height:22px; padding:0 6px; border-radius:5px;
        border:1px solid #f59e0b; background:#fef3c7; color:#92400e; font:700 10px/1 inherit; }
      .pick:hover { background:#fde68a; }
      button:focus-visible { outline:2px solid #0f766e; outline-offset:1px; }
    </style>
    <div class="left-tools">
      <button type="button" class="badge" hidden></button>
      <button type="button" class="pick" hidden></button>
    </div>`;

  // Right slot inside Views box: Paste button only
  const rightHost = document.createElement('span');
  rightHost.dataset.trackViewMedia = ROW_RIGHT_ATTR;
  rightHost.style.cssText = 'position:absolute!important;z-index:5!important;display:inline-flex!important;align-items:center!important;pointer-events:none!important;';
  const rightShadow = rightHost.attachShadow({ mode: 'open' });
  rightShadow.innerHTML = `
    <style>
      :host { all: initial; }
      .paste { pointer-events:auto; cursor:pointer; display:inline-grid; place-items:center;
        width:22px; height:22px; padding:0; border-radius:5px; box-sizing:border-box;
        border:1px solid #cbd5e1; background:#f8fafc; color:#334155;
        font:700 11px/1 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif; }
      .paste:hover { background:#e2e8f0; border-color:#94a3b8; color:#0f172a; }
      .paste[data-state="ok"] { background:#10b981; border-color:#059669; color:#fff; }
      .paste[data-state="err"] { background:#fee2e2; border-color:#f87171; color:#b91c1c; }
      button:focus-visible { outline:2px solid #0f766e; outline-offset:1px; }
    </style>
    <button type="button" class="paste" aria-label="Paste views" title="Paste view count from clipboard"></button>`;

  const badgeBtn = leftShadow.querySelector<HTMLButtonElement>('.badge')!;
  const pickBtn = leftShadow.querySelector<HTMLButtonElement>('.pick')!;
  const pasteBtn = rightShadow.querySelector<HTMLButtonElement>('.paste')!;
  pasteBtn.innerHTML = PASTE_ICON_SVG;

  const state: RowToolsState = {
    row,
    input,
    leftHost,
    rightHost,
    pasteBtn,
    pickBtn,
    badgeBtn,
    candidates: [],
    allPool: [],
    matchedVideoId: null,
    feedbackTimer: null,
  };

  for (const btn of [pasteBtn, pickBtn, badgeBtn]) {
    for (const evt of ['mousedown', 'pointerdown']) {
      btn.addEventListener(evt, (event) => { event.stopPropagation(); });
    }
  }

  pasteBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    void (async () => {
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
          state.input.focus();
          flashPasteFeedback(state, '!', 'err', 'Clipboard API unavailable — press Ctrl+V');
          return;
        }
        const raw = await navigator.clipboard.readText();
        const parsed = parseClipboardViewCount(raw);
        if (!parsed) {
          flashPasteFeedback(state, '?', 'err', 'No view number found in clipboard');
          return;
        }
        setReactInputValue(state.input, parsed);
        state.input.style.boxShadow = '';
        state.candidates = [];
        state.matchedVideoId = null;
        state.pickBtn.hidden = true;
        state.badgeBtn.hidden = true;
        updateRowToolsLayout(state);
        state.input.focus();
        flashPasteFeedback(state, '✓', 'ok', `Pasted ${parsed}`);
      } catch {
        state.input.focus();
        flashPasteFeedback(state, '!', 'err', 'Clipboard permission blocked — press Ctrl+V');
      }
    })();
  });

  pickBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openCandidatePicker(state, pickBtn, 'Multiple videos on this date', state.candidates);
  });

  badgeBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const list = state.allPool.length ? state.allPool : state.candidates;
    if (list.length) {
      openCandidatePicker(state, badgeBtn, 'Matched video (click to switch)', list);
    }
  });

  input.addEventListener('input', () => {
    if (!input.value.trim()) {
      input.style.boxShadow = '';
      state.matchedVideoId = null;
      state.badgeBtn.hidden = true;
      updateRowToolsLayout(state);
    }
  });

  row.append(leftHost, rightHost);
  rowToolsMap.set(row, state);
  updateRowToolsLayout(state);
  return state;
}

function removeRowTools(row: HTMLElement): void {
  const state = rowToolsMap.get(row);
  if (!state) return;
  if (state.feedbackTimer !== null) window.clearTimeout(state.feedbackTimer);
  state.leftHost.remove();
  state.rightHost.remove();
  if (row.dataset.tvmPrevPosition !== undefined) {
    row.style.position = row.dataset.tvmPrevPosition;
    delete row.dataset.tvmPrevPosition;
  }
  if (state.input.dataset.tvmPrevPadLeft !== undefined) {
    state.input.style.paddingLeft = state.input.dataset.tvmPrevPadLeft;
    delete state.input.dataset.tvmPrevPadLeft;
  }
  if (state.input.dataset.tvmPrevPadRight !== undefined) {
    state.input.style.paddingRight = state.input.dataset.tvmPrevPadRight;
    delete state.input.dataset.tvmPrevPadRight;
  }
  rowToolsMap.delete(row);
}

function extractMonthlyClientName(tabButton: Element): string {
  const parts: string[] = [];
  for (const node of Array.from(tabButton.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.textContent ?? '');
    } else if (node instanceof Element && !node.classList.contains('tab-count') && !node.classList.contains('tab-dot')) {
      parts.push(node.textContent ?? '');
    }
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

function removeAllWidgets(): void {
  for (const el of Array.from(document.querySelectorAll(
    `[data-track-view-media="${BAR_ATTR}"], [data-track-view-media="${POST_BAR_ATTR}"], [data-track-view-media="${TOOLBAR_ATTR}"]`,
  ))) {
    el.remove();
  }
  for (const row of Array.from(rowToolsMap.keys())) {
    removeRowTools(row);
  }
}

function refreshAllBars(): void {
  for (const host of Array.from(document.querySelectorAll<HTMLElement>(`[data-track-view-media="${BAR_ATTR}"]`))) {
    const name = host.dataset.tvmClient;
    const slot = host.dataset.tvmSlot ?? 'group';
    if (name) renderBar(host, name, slot);
  }
  for (const host of Array.from(document.querySelectorAll<HTMLElement>(`[data-track-view-media="${POST_BAR_ATTR}"]`))) {
    const name = host.dataset.tvmClient;
    const foodie = host.dataset.tvmFoodie;
    const post = host.closest<HTMLElement>('.stats-post');
    if (name && post) {
      if (foodie) renderFoodiePostBar(host, post, name, foodie);
      else renderPostAutofillBar(host, post, name);
    }
  }
}

function repositionAllRowTools(): void {
  for (const state of rowToolsMap.values()) {
    if (state.row.isConnected && state.input.isConnected) {
      updateRowToolsLayout(state);
    }
  }
}

export function scanGsmrStats(): void {
  scanTimer = null;
  if (!initialized || typeof location === 'undefined') return;
  if (!isGsmrStatsPage()) {
    removeAllWidgets();
    closeModal();
    closePicker();
    return;
  }

  const activeBars = new Set<HTMLElement>();
  const activePostBars = new Set<HTMLElement>();

  // 1. Ready to log: global Auto-fill toolbar + grouped client headers + per-post Auto-fill buttons
  const toolbar = ensureGlobalToolbar();
  for (const section of Array.from(document.querySelectorAll<HTMLElement>('section.stats-group'))) {
    const heading = section.querySelector<HTMLElement>('h2.stats-group-title');
    const clientName = heading?.querySelector<HTMLElement>('.client-tag')?.textContent?.replace(/\s+/g, ' ').trim();
    if (!heading || !clientName) continue;
    activeBars.add(ensureBar(heading, clientName, 'group'));
    for (const post of Array.from(section.querySelectorAll<HTMLElement>('.stats-post'))) {
      const postBar = ensurePostAutofillBar(post, clientName);
      if (postBar) activePostBars.add(postBar);
    }
  }

  // 2. Monthly input: active client tab in .tabs.tabs-scroll + monthly card header
  const activeMonthlyTab = document.querySelector('.tabs.tabs-scroll [role="tab"][aria-selected="true"]');
  const monthlyCardHead = document.querySelector<HTMLElement>('.month-pick ~ .stats-post .stats-post-head');
  if (activeMonthlyTab && monthlyCardHead) {
    const clientName = extractMonthlyClientName(activeMonthlyTab);
    if (clientName) {
      activeBars.add(ensureBar(monthlyCardHead, clientName, 'monthly'));
    }
  }

  // 3. Views input Left/Right tools in every stats row (Ready to log + Monthly input)
  const activeRows = new Set<HTMLElement>();
  for (const row of Array.from(document.querySelectorAll<HTMLElement>('.stats-row:not(.stats-row-head)'))) {
    const state = ensureRowTools(row);
    if (state) activeRows.add(row);
  }
  for (const row of Array.from(rowToolsMap.keys())) {
    if (!activeRows.has(row) || !row.isConnected) removeRowTools(row);
  }

  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[data-track-view-media="${BAR_ATTR}"]`))) {
    if (!activeBars.has(el)) el.remove();
  }
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[data-track-view-media="${POST_BAR_ATTR}"]`))) {
    if (!activePostBars.has(el)) el.remove();
  }
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[data-track-view-media="${TOOLBAR_ATTR}"]`))) {
    if (el !== toolbar) el.remove();
  }
}

function scheduleScan(): void {
  if (scanTimer !== null) return;
  scanTimer = window.setTimeout(scanGsmrStats, 80);
}

export async function startGsmrStats(): Promise<void> {
  if (initialized) return;
  initialized = true;
  try {
    const [links, captured] = await Promise.all([loadClientLinks(), loadCapturedProfiles()]);
    storedLinks = links;
    capturedProfiles = captured;
  } catch {
    storedLinks = {};
    capturedProfiles = {};
  }
  storageListener = (changes, area) => {
    if (area !== 'local') return;
    let updated = false;
    if (Object.prototype.hasOwnProperty.call(changes, CLIENT_LINKS_STORAGE_KEY)) {
      storedLinks = sanitizeLinksMap(changes[CLIENT_LINKS_STORAGE_KEY]?.newValue);
      updated = true;
    }
    if (Object.prototype.hasOwnProperty.call(changes, CAPTURED_VIDEOS_STORAGE_KEY)) {
      capturedProfiles = sanitizeCapturedProfiles(changes[CAPTURED_VIDEOS_STORAGE_KEY]?.newValue);
      updated = true;
    }
    if (updated) {
      refreshAllBars();
      refreshGlobalToolbar();
      scanGsmrStats();
    }
  };
  chrome.storage.onChanged.addListener(storageListener);

  observer = new MutationObserver((records) => {
    const externalMutation = records.some((record) => {
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      return !target?.closest(
        `[data-track-view-media="${BAR_ATTR}"], [data-track-view-media="${POST_BAR_ATTR}"], [data-track-view-media="${MODAL_ATTR}"], [data-track-view-media="${TOOLBAR_ATTR}"], [data-track-view-media="${ROW_LEFT_ATTR}"], [data-track-view-media="${ROW_RIGHT_ATTR}"], [data-track-view-media="${PICKER_ATTR}"]`,
      );
    });
    if (externalMutation) scheduleScan();
  });
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['aria-selected', 'class'],
  });
  window.addEventListener('popstate', scheduleScan);
  window.addEventListener('hashchange', scheduleScan);
  window.addEventListener('resize', repositionAllRowTools);
  pollTimer = window.setInterval(scheduleScan, 700);
  scanGsmrStats();
}

export function stopGsmrStats(): void {
  initialized = false;
  observer?.disconnect();
  observer = null;
  if (scanTimer !== null) window.clearTimeout(scanTimer);
  scanTimer = null;
  if (pollTimer !== null) window.clearInterval(pollTimer);
  pollTimer = null;
  if (storageListener) {
    chrome.storage.onChanged.removeListener(storageListener);
    storageListener = null;
  }
  window.removeEventListener('popstate', scheduleScan);
  window.removeEventListener('hashchange', scheduleScan);
  window.removeEventListener('resize', repositionAllRowTools);
  removeAllWidgets();
  closeModal();
  closePicker();
  storedLinks = {};
  capturedProfiles = {};
  clientStatusNotes = new Map();
  postStatusNotes = new WeakMap();
  globalStatusNote = '';
}
