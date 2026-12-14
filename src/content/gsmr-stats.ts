import {
  CLIENT_LINKS_STORAGE_KEY,
  PLATFORM_ORDER,
  PLATFORM_SHORT_LABEL,
  loadClientLinks,
  normalizeClientKey,
  resolveClientLinks,
  sanitizeLinksMap,
  saveClientLinks,
  type ClientLinksMap,
  type ClientPlatformLinks,
} from '../shared/client-links';
import type { OpenUrlsRequest, OpenUrlsResponse, Platform } from '../shared/types';

export const GSMR_HOSTNAME = 'gsmr-hq.vercel.app';
const BAR_ATTR = 'client-links';
const MODAL_ATTR = 'client-links-modal';

const PLATFORM_PLACEHOLDERS: Record<Platform, string> = {
  Instagram: 'https://www.instagram.com/handle/reels/ or @handle',
  TikTok: 'https://www.tiktok.com/@handle or @handle',
  Facebook: 'https://www.facebook.com/page/reels/ or page',
  YouTube: 'https://www.youtube.com/@handle/shorts or @handle',
};

let storedLinks: ClientLinksMap = {};
let initialized = false;
let scanTimer: number | null = null;
let pollTimer: number | null = null;
let observer: MutationObserver | null = null;
let storageListener: ((changes: Record<string, chrome.storage.StorageChange>, area: string) => void) | null = null;
let activeModal: HTMLDivElement | null = null;

export function isGsmrHost(loc: Pick<Location, 'hostname'> = location): boolean {
  return loc.hostname === GSMR_HOSTNAME;
}

export function isGsmrStatsPage(loc: Pick<Location, 'hostname' | 'pathname'> = location): boolean {
  return isGsmrHost(loc) && (loc.pathname === '/stats' || loc.pathname.startsWith('/stats/'));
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

function openLinksEditor(clientName: string): void {
  closeModal();
  const current = resolveClientLinks(storedLinks, clientName);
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
  title.textContent = `${clientName} — Platform links`;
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
    void saveClientLinks(clientName, draft).then((updated) => {
      storedLinks = updated;
      refreshAllBars();
      cleanupAndClose();
    }).catch((err: unknown) => {
      errorEl.textContent = err instanceof Error ? err.message : 'Could not save links.';
    });
  });

  document.body.appendChild(host);
  activeModal = host;
  inputs.get('Instagram')?.focus();
}

function renderBar(host: HTMLElement, clientName: string): void {
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const links = resolveClientLinks(storedLinks, clientName);
  const configured = PLATFORM_ORDER.filter((platform) => Boolean(links[platform]));

  shadow.innerHTML = `
    <style>
      :host { all: initial; display:inline-flex; align-items:center; vertical-align:middle; }
      .bar { display:inline-flex; flex-wrap:wrap; align-items:center; gap:4px;
        font:600 11px/1 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif; }
      button { pointer-events:auto; cursor:pointer; display:inline-flex; align-items:center; gap:3px;
        height:24px; padding:0 8px; border-radius:6px; box-sizing:border-box;
        font:650 11px/1 inherit; transition:filter .12s ease, background .12s ease; }
      button:hover { filter:brightness(1.08); }
      button:focus-visible { outline:2px solid #0f766e; outline-offset:1px; }
      .plat { border:1px solid transparent; }
      .plat-Instagram { background:#fce7f3; color:#9d174d; border-color:#f9a8d4; }
      .plat-TikTok { background:#e2e8f0; color:#0f172a; border-color:#cbd5e1; }
      .plat-Facebook { background:#dbeafe; color:#1d4ed8; border-color:#93c5fd; }
      .plat-YouTube { background:#fee2e2; color:#b91c1c; border-color:#fca5a5; }
      .open-all { background:#0f172a; color:#f8fafc; border:1px solid #0f172a; }
      .edit { background:#f8fafc; color:#334155; border:1px solid #cbd5e1; }
      .edit:hover { background:#e2e8f0; }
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
}

function ensureBar(container: HTMLElement, clientName: string, slot: string): HTMLElement {
  const existing = container.querySelector<HTMLElement>(`:scope > [data-track-view-media="${BAR_ATTR}"][data-tvm-slot="${slot}"]`);
  const normalized = normalizeClientKey(clientName);
  if (existing) {
    if (existing.dataset.tvmClientKey !== normalized) {
      existing.dataset.tvmClient = clientName;
      existing.dataset.tvmClientKey = normalized;
      renderBar(existing, clientName);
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
  renderBar(host, clientName);
  return host;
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

function removeAllBars(): void {
  for (const el of Array.from(document.querySelectorAll(`[data-track-view-media="${BAR_ATTR}"]`))) {
    el.remove();
  }
}

function refreshAllBars(): void {
  for (const host of Array.from(document.querySelectorAll<HTMLElement>(`[data-track-view-media="${BAR_ATTR}"]`))) {
    const name = host.dataset.tvmClient;
    if (name) renderBar(host, name);
  }
}

export function scanGsmrStats(): void {
  scanTimer = null;
  if (!isGsmrStatsPage()) {
    removeAllBars();
    closeModal();
    return;
  }

  const activeBars = new Set<HTMLElement>();

  // 1. Ready to log: grouped client headers (<h2 class="stats-group-title">)
  for (const heading of Array.from(document.querySelectorAll<HTMLElement>('h2.stats-group-title'))) {
    const tag = heading.querySelector<HTMLElement>('.client-tag');
    const clientName = tag?.textContent?.replace(/\s+/g, ' ').trim();
    if (!clientName) continue;
    activeBars.add(ensureBar(heading, clientName, 'group'));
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

  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[data-track-view-media="${BAR_ATTR}"]`))) {
    if (!activeBars.has(el)) el.remove();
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
    storedLinks = await loadClientLinks();
  } catch {
    storedLinks = {};
  }
  storageListener = (changes, area) => {
    if (area !== 'local' || !Object.prototype.hasOwnProperty.call(changes, CLIENT_LINKS_STORAGE_KEY)) return;
    storedLinks = sanitizeLinksMap(changes[CLIENT_LINKS_STORAGE_KEY]?.newValue);
    refreshAllBars();
  };
  chrome.storage.onChanged.addListener(storageListener);

  observer = new MutationObserver((records) => {
    const externalMutation = records.some((record) => {
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      return !target?.closest(`[data-track-view-media="${BAR_ATTR}"], [data-track-view-media="${MODAL_ATTR}"]`);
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
  removeAllBars();
  closeModal();
  storedLinks = {};
}
