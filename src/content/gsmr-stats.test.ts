// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://gsmr-hq.vercel.app/stats"}
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLIENT_LINKS_STORAGE_KEY } from '../shared/client-links';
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
});
