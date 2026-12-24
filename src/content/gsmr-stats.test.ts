// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://gsmr-hq.vercel.app/stats"}
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLIENT_LINKS_STORAGE_KEY } from '../shared/client-links';
import { CAPTURED_VIDEOS_STORAGE_KEY } from '../shared/captured-views';
import { startGsmrStats, stopGsmrStats } from './gsmr-stats';

describe('GSMR HQ /stats quick-open platform buttons', () => {
  afterEach(() => {
    stopGsmrStats();
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('injects platform buttons, Open all, and inline editor on Ready to log and Monthly input', async () => {
    const stored: Record<string, unknown> = {};
    const sendMessage = vi.fn(async () => ({ opened: 1 }));
    const storageListeners: Array<(changes: Record<string, chrome.storage.StorageChange>, area: string) => void> = [];

    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: stored[key] })),
          set: vi.fn(async (entries: Record<string, unknown>) => {
            Object.assign(stored, entries);
            for (const listener of storageListeners) {
              listener({ [CLIENT_LINKS_STORAGE_KEY]: { newValue: entries[CLIENT_LINKS_STORAGE_KEY] } }, 'local');
            }
          }),
        },
        onChanged: {
          addListener: vi.fn((fn) => storageListeners.push(fn)),
          removeListener: vi.fn((fn) => {
            const idx = storageListeners.indexOf(fn);
            if (idx >= 0) storageListeners.splice(idx, 1);
          }),
        },
      },
      runtime: { sendMessage },
    });

    document.body.innerHTML = `
      <main>
        <section class="stats-group">
          <h2 class="stats-group-title"><span class="client-tag">SSAM</span> <span class="muted small">3 posts</span></h2>
        </section>
        <section class="stats-group">
          <h2 class="stats-group-title"><span class="client-tag">Bon Apetit Cafe</span> <span class="muted small">5 posts</span></h2>
        </section>
      </main>`;

    await startGsmrStats();

    const bars = document.querySelectorAll<HTMLElement>('[data-track-view-media="client-links"]');
    expect(bars).toHaveLength(2);

    // SSAM has 2 verified default links (Instagram + YouTube), so it shows IG, YT, Open all, and Edit.
    const ssamShadow = bars[0].shadowRoot!;
    expect(ssamShadow.querySelector('[data-platform="Instagram"]')?.textContent).toContain('IG');
    expect(ssamShadow.querySelector('[data-platform="YouTube"]')?.textContent).toContain('YT');
    expect(ssamShadow.querySelector('.open-all')).not.toBeNull();

    ssamShadow.querySelector<HTMLButtonElement>('[data-platform="Instagram"]')!.click();
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'open-urls',
      urls: ['https://www.instagram.com/ssam_kbbq/reels/'],
    });

    ssamShadow.querySelector<HTMLButtonElement>('.open-all')!.click();
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'open-urls',
      urls: [
        'https://www.instagram.com/ssam_kbbq/reels/',
        'https://www.youtube.com/@SSam-2026/shorts',
      ],
    });

    // Bon Apetit Cafe has no defaults yet, so it shows "+ Set links".
    const bacShadow = bars[1].shadowRoot!;
    expect(bacShadow.querySelector('.edit')?.textContent).toBe('+ Set links');
    bacShadow.querySelector<HTMLButtonElement>('.edit')!.click();

    const modal = document.querySelector<HTMLDivElement>('[data-track-view-media="client-links-modal"]')!;
    expect(modal).not.toBeNull();
    const modalShadow = modal.shadowRoot!;
    modalShadow.querySelector<HTMLInputElement>('input[name="Instagram"]')!.value = '@bonapetitcafe';
    modalShadow.querySelector<HTMLInputElement>('input[name="TikTok"]')!.value = 'https://www.tiktok.com/@bonapetitcafe';
    modalShadow.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));

    await vi.waitFor(() => {
      expect(document.querySelector('[data-track-view-media="client-links-modal"]')).toBeNull();
    });
    const refreshedBacShadow = bars[1].shadowRoot!;
    expect(refreshedBacShadow.querySelector('[data-platform="Instagram"]')).not.toBeNull();
    expect(refreshedBacShadow.querySelector('[data-platform="TikTok"]')).not.toBeNull();
    expect(refreshedBacShadow.querySelector('.open-all')).not.toBeNull();

    // Switch DOM to Monthly input view and verify active client tab gets the bar.
    document.body.innerHTML = `
      <main>
        <div class="tabs tabs-scroll" role="tablist">
          <button type="button" role="tab" aria-selected="true" class="tab on"><span class="tab-dot"></span>Bon Apetit Cafe<span class="tab-count">!</span></button>
          <button type="button" role="tab" aria-selected="false" class="tab"><span class="tab-dot"></span>SSAM<span class="tab-count">!</span></button>
        </div>
        <div class="row-gap month-pick"></div>
        <div class="stats-post"><div class="stats-post-head"><strong>November 2026</strong></div></div>
      </main>`;

    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(120);
    const monthlyBar = document.querySelector<HTMLElement>('[data-track-view-media="client-links"][data-tvm-slot="monthly"]')!;
    expect(monthlyBar).not.toBeNull();
    expect(monthlyBar.dataset.tvmClient).toBe('Bon Apetit Cafe');
    expect(monthlyBar.shadowRoot?.querySelector('[data-platform="Instagram"]')).not.toBeNull();
    expect(monthlyBar.shadowRoot?.querySelector('[data-platform="TikTok"]')).not.toBeNull();
  });

  it('auto-fills matched views, shows Pick menu for ambiguous dates, and pastes clipboard views per row', async () => {
    const stored: Record<string, unknown> = {
      [CAPTURED_VIDEOS_STORAGE_KEY]: {
        'Instagram:ssam_kbbq': [
          {
            video_id: 'ig1',
            video_url: 'https://www.instagram.com/reel/ig1/',
            platform: 'Instagram',
            day: '2026-11-30',
            utc_day: '2026-11-30',
            date_label: '30 Nov 2026',
            views_number: '12400',
            views_display: '≈ 12.4K',
            views_exact: false,
            caption: 'Bendigo opening reel',
            updated_at: 1000,
          },
        ],
        'YouTube:ssam-2026': [
          {
            video_id: 'yt1',
            video_url: 'https://www.youtube.com/shorts/yt1',
            platform: 'YouTube',
            day: '2026-11-30',
            utc_day: '2026-11-30',
            date_label: '30 Nov 2026',
            views_number: '900',
            views_display: '900',
            views_exact: true,
            caption: 'Short A',
            updated_at: 1000,
          },
          {
            video_id: 'yt2',
            video_url: 'https://www.youtube.com/shorts/yt2',
            platform: 'YouTube',
            day: '2026-11-30',
            utc_day: '2026-11-30',
            date_label: '30 Nov 2026',
            views_number: '4500',
            views_display: '≈ 4.5K',
            views_exact: false,
            caption: 'Short B',
            updated_at: 1001,
          },
        ],
      },
    };
    const readText = vi.fn(async () => '≈ 3.4K views');
    Object.defineProperty(navigator, 'clipboard', {
      value: { readText },
      configurable: true,
    });
    const removeMock = vi.fn(async (key: string) => { delete stored[key]; });
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: stored[key] })),
          set: vi.fn(async (entries: Record<string, unknown>) => { Object.assign(stored, entries); }),
          remove: removeMock,
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      runtime: { sendMessage: vi.fn(async () => ({ opened: 1 })) },
    });

    document.body.innerHTML = `
      <main>
        <div class="stats-queue">
          <section class="stats-group">
            <h2 class="stats-group-title"><span class="client-tag">SSAM</span> <span class="muted small">2 posts</span></h2>
            <div class="stats-post" id="post-1">
              <div class="stats-post-head"><strong>Bendigo opening</strong><span class="muted small">Posted Mon 30 Nov · Reel</span></div>
              <div class="stats-grid" role="table">
                <div class="stats-row stats-row-head" role="row"><span>Platform</span><span>Views (7-day)</span><span>Likes</span></div>
                <div class="stats-row" role="row" id="row-story">
                  <span class="stats-plat">IG Story</span>
                  <input inputmode="numeric" aria-label="IG Story Views (7-day)" value="">
                  <input inputmode="numeric" aria-label="IG Story Likes" value="">
                </div>
                <div class="stats-row" role="row" id="row-ig">
                  <span class="stats-plat">IG Reels</span>
                  <input inputmode="numeric" aria-label="IG Reels Views (7-day)" value="">
                  <input inputmode="numeric" aria-label="IG Reels Likes" value="">
                </div>
                <div class="stats-row" role="row" id="row-yt">
                  <span class="stats-plat">YT</span>
                  <input inputmode="numeric" aria-label="YT Views (7-day)" value="">
                  <input inputmode="numeric" aria-label="YT Likes" value="">
                </div>
              </div>
            </div>
            <div class="stats-post" id="post-2">
              <div class="stats-post-head"><strong>Second post</strong><span class="muted small">Posted Mon 30 Nov · Reel</span></div>
              <div class="stats-grid" role="table">
                <div class="stats-row stats-row-head" role="row"><span>Platform</span><span>Views (7-day)</span><span>Likes</span></div>
                <div class="stats-row" role="row" id="row-ig-2">
                  <span class="stats-plat">IG Reels</span>
                  <input inputmode="numeric" aria-label="IG Reels Views (7-day)" value="">
                  <input inputmode="numeric" aria-label="IG Reels Likes" value="">
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>`;

    const igInput = document.querySelector<HTMLInputElement>('#row-ig input[aria-label*="Views"]')!;
    const igInput2 = document.querySelector<HTMLInputElement>('#row-ig-2 input[aria-label*="Views"]')!;
    const igLikes = document.querySelector<HTMLInputElement>('#row-ig input[aria-label*="Likes"]')!;
    const storyInput = document.querySelector<HTMLInputElement>('#row-story input[aria-label*="Views"]')!;
    const ytInput = document.querySelector<HTMLInputElement>('#row-yt input[aria-label*="Views"]')!;
    const igInputEvents = vi.fn();
    igInput.addEventListener('input', igInputEvents);

    await startGsmrStats();

    // Per-post Auto-fill button fills ONLY post-1, leaving post-2 untouched.
    const post1Bar = document.querySelector<HTMLElement>('#post-1 [data-track-view-media="post-autofill"]')!;
    expect(post1Bar).not.toBeNull();
    post1Bar.shadowRoot!.querySelector<HTMLButtonElement>('.btn')!.click();

    expect(igInput.value).toBe('12400');
    expect(igInput.style.paddingLeft).toBe('26px');
    expect(igInput.style.paddingRight).toBe('30px');
    expect(igInputEvents).toHaveBeenCalledTimes(1);
    expect(igLikes.value).toBe('');
    expect(storyInput.value).toBe('');
    expect(igInput2.value).toBe('');

    // Clicking the green ✓ circle on the left opens the matched video chooser.
    const igLeft = document.querySelector<HTMLElement>('#row-ig [data-track-view-media="views-left"]')!;
    const igBadge = igLeft.shadowRoot!.querySelector<HTMLButtonElement>('.badge')!;
    expect(igBadge.hidden).toBe(false);
    igBadge.click();
    expect(document.querySelector('[data-track-view-media="views-picker"]')).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('[data-track-view-media="views-picker"]')).toBeNull();

    // YouTube had 2 videos on 30 Nov, so it shows Pick (2) on the left instead of guessing.
    expect(ytInput.value).toBe('');
    const ytLeft = document.querySelector<HTMLElement>('#row-yt [data-track-view-media="views-left"]')!;
    const pickBtn = ytLeft.shadowRoot!.querySelector<HTMLButtonElement>('.pick')!;
    expect(pickBtn.hidden).toBe(false);
    expect(pickBtn.textContent).toBe('Pick (2)');

    pickBtn.click();
    const picker = document.querySelector<HTMLElement>('[data-track-view-media="views-picker"]')!;
    expect(picker).not.toBeNull();
    const choices = picker.shadowRoot!.querySelectorAll<HTMLButtonElement>('.choose');
    expect(choices).toHaveLength(2);
    choices[1].click();
    expect(ytInput.value).toBe('4500');
    expect(document.querySelector('[data-track-view-media="views-picker"]')).toBeNull();

    // Global toolbar fills remaining posts (post-2).
    const toolbar = document.querySelector<HTMLElement>('[data-track-view-media="autofill-toolbar"]')!;
    toolbar.shadowRoot!.querySelector<HTMLButtonElement>('.btn')!.click();
    expect(igInput2.value).toBe('12400');

    // Clicking the row Paste button on the right of IG Story fills parsed clipboard views.
    const storyRight = document.querySelector<HTMLElement>('#row-story [data-track-view-media="views-right"]')!;
    storyRight.shadowRoot!.querySelector<HTMLButtonElement>('.paste')!.click();
    await vi.waitFor(() => {
      expect(storyInput.value).toBe('3400');
    });
    expect(readText).toHaveBeenCalledTimes(1);

    // Clear cache button on /stats toolbar clears captured videos without touching saved links.
    const clearCacheBtn = toolbar.shadowRoot!.querySelector<HTMLButtonElement>('.clear-cache')!;
    expect(clearCacheBtn.disabled).toBe(false);
    clearCacheBtn.click();
    await vi.waitFor(() => {
      expect(removeMock).toHaveBeenCalledWith(CAPTURED_VIDEOS_STORAGE_KEY);
      expect(toolbar.shadowRoot!.querySelector<HTMLButtonElement>('.clear-cache')!.disabled).toBe(true);
    });
    expect(toolbar.shadowRoot!.querySelector('.meta')?.textContent).toContain('Auto-fill cache cleared');
  });

  it('gives Foodie collab posts their own platform links and auto-fills their Other row from the foodie account', async () => {
    const stored: Record<string, unknown> = {
      [CAPTURED_VIDEOS_STORAGE_KEY]: {
        'Instagram:lucyspalette_': [
          {
            video_id: 'f1',
            video_url: 'https://www.instagram.com/reel/f1/',
            platform: 'Instagram',
            day: '2026-11-14',
            utc_day: '2026-11-14',
            date_label: '14 Nov 2026',
            views_number: '22500',
            views_display: '≈ 22.5K',
            views_exact: false,
            caption: 'SSAM collab reel',
            updated_at: 2000,
          },
        ],
      },
    };
    const sendMessage = vi.fn(async () => ({ opened: 1 }));
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: stored[key] })),
          set: vi.fn(async (entries: Record<string, unknown>) => { Object.assign(stored, entries); }),
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      runtime: { sendMessage },
    });

    document.body.innerHTML = `
      <main>
        <div class="stats-queue">
          <section class="stats-group">
            <h2 class="stats-group-title"><span class="client-tag">SSAM</span> <span class="muted small">1 post</span></h2>
            <div class="stats-post" id="foodie-post">
              <div class="stats-post-head">
                <strong>Foodie: lucyspalette_</strong>
                <span class="muted small">Posted Sat 14 Nov · Foodie collab</span>
                <span class="ptag ptag-foodie">Foodie</span>
              </div>
              <div class="stats-grid" role="table">
                <div class="stats-row stats-row-head" role="row"><span>Platform</span><span>Views (7-day)</span></div>
                <div class="stats-row" role="row" id="foodie-row">
                  <span class="stats-plat">Other</span>
                  <input inputmode="numeric" aria-label="Other Views (7-day)" value="">
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>`;

    await startGsmrStats();

    const foodieBar = document.querySelector<HTMLElement>('#foodie-post [data-track-view-media="post-autofill"]')!;
    expect(foodieBar.dataset.tvmFoodie).toBe('lucyspalette_');
    const editBtn = foodieBar.shadowRoot!.querySelector<HTMLButtonElement>('.edit')!;
    expect(editBtn.textContent).toBe('+ Foodie links');

    // Open foodie link editor and save Instagram handle
    editBtn.click();
    const modal = document.querySelector<HTMLElement>('[data-track-view-media="client-links-modal"]')!;
    expect(modal.shadowRoot!.querySelector('h2')?.textContent).toBe('lucyspalette_ (Foodie) — Platform links');
    modal.shadowRoot!.querySelector<HTMLInputElement>('input[name="Instagram"]')!.value = '@lucyspalette_';
    modal.shadowRoot!.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));

    await vi.waitFor(() => {
      expect(document.querySelector('[data-track-view-media="client-links-modal"]')).toBeNull();
    });

    // Foodie bar now has IG quick-open and Auto-fill (1)
    const igBtn = foodieBar.shadowRoot!.querySelector<HTMLButtonElement>('[data-platform="Instagram"]')!;
    expect(igBtn).not.toBeNull();
    igBtn.click();
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'open-urls',
      urls: ['https://www.instagram.com/lucyspalette_/reels/'],
    });

    const autoBtn = foodieBar.shadowRoot!.querySelector<HTMLButtonElement>('.btn')!;
    expect(autoBtn.textContent).toBe('Auto-fill (1)');
    autoBtn.click();

    const otherInput = document.querySelector<HTMLInputElement>('#foodie-row input')!;
    expect(otherInput.value).toBe('22500');
  });
});
