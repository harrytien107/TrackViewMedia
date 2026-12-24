import { describe, expect, it, vi } from 'vitest';
import {
  CLIENT_LINKS_STORAGE_KEY,
  foodieLinkKey,
  loadClientLinks,
  normalizeClientKey,
  normalizePlatformUrl,
  resolveClientLinks,
  saveClientLinks,
} from './client-links';

describe('client-links helpers', () => {
  it('normalizes client and foodie keys consistently', () => {
    expect(normalizeClientKey('  Tungthit   Sizzling Steak ')).toBe('tungthit sizzling steak');
    expect(normalizeClientKey('SSAM')).toBe('ssam');
    expect(foodieLinkKey('  lucyspalette_ ')).toBe('foodie:lucyspalette_');
    expect(foodieLinkKey('huahua (Yuki)')).toBe('foodie:huahua (yuki)');
  });

  it('normalizes full URLs, bare domains, and @handles', () => {
    expect(normalizePlatformUrl('Instagram', 'https://www.instagram.com/ssam_kbbq/reels/'))
      .toBe('https://www.instagram.com/ssam_kbbq/reels/');
    expect(normalizePlatformUrl('Instagram', '@ssam_kbbq'))
      .toBe('https://www.instagram.com/ssam_kbbq/reels/');
    expect(normalizePlatformUrl('TikTok', 'tungthitsizzlingsteak'))
      .toBe('https://www.tiktok.com/@tungthitsizzlingsteak');
    expect(normalizePlatformUrl('Facebook', 'torder19'))
      .toBe('https://www.facebook.com/torder19/reels/');
    expect(normalizePlatformUrl('YouTube', '@SSam-2026'))
      .toBe('https://www.youtube.com/@SSam-2026/shorts');
    expect(normalizePlatformUrl('Facebook', 'facebook.com/profile.php?id=61574788228123&sk=reels_tab'))
      .toBe('https://facebook.com/profile.php?id=61574788228123&sk=reels_tab');
    expect(normalizePlatformUrl('Instagram', '   ')).toBeNull();
  });

  it('rejects non-http protocols and malformed strings', () => {
    expect(() => normalizePlatformUrl('Instagram', 'javascript:alert(1)')).toThrow();
    expect(() => normalizePlatformUrl('TikTok', 'not a valid handle with spaces')).toThrow();
  });

  it('resolves defaults and applies user overrides including explicit clears', () => {
    expect(resolveClientLinks({}, 'SSAM')).toEqual({
      Instagram: 'https://www.instagram.com/ssam_kbbq/reels/',
      YouTube: 'https://www.youtube.com/@SSam-2026/shorts',
    });
    expect(resolveClientLinks({
      ssam: {
        Instagram: '',
        TikTok: 'https://www.tiktok.com/@ssam_kbbq',
      },
    }, 'SSAM')).toEqual({
      TikTok: 'https://www.tiktok.com/@ssam_kbbq',
      YouTube: 'https://www.youtube.com/@SSam-2026/shorts',
    });
  });

  it('persists and reloads normalized client links in chrome.storage.local', async () => {
    const store: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: store[key] })),
          set: vi.fn(async (entries: Record<string, unknown>) => { Object.assign(store, entries); }),
        },
      },
    });

    const saved = await saveClientLinks('Bon Apetit Cafe', {
      Instagram: '@bonapetitcafe',
      TikTok: 'https://www.tiktok.com/@bonapetitcafe',
      Facebook: '',
      YouTube: '',
    });
    expect(saved['bon apetit cafe']).toEqual({
      Instagram: 'https://www.instagram.com/bonapetitcafe/reels/',
      TikTok: 'https://www.tiktok.com/@bonapetitcafe',
      Facebook: '',
      YouTube: '',
    });
    expect(store[CLIENT_LINKS_STORAGE_KEY]).toEqual(saved);
    await expect(loadClientLinks()).resolves.toEqual(saved);
  });
});
