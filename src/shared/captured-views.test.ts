import { describe, expect, it, vi } from 'vitest';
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
  recordCapturedProfileVideos,
  toCapturedVideo,
  type CapturedVideo,
} from './captured-views';
import type { VideoRecord } from './types';

function makeRecord(partial: Partial<VideoRecord>): VideoRecord {
  return {
    platform: 'Instagram',
    username: 'ssam_kbbq',
    video_id: 'v1',
    video_url: 'https://www.instagram.com/reel/v1/',
    caption: 'Korean BBQ',
    published_at: null,
    published_date: '2026-11-24',
    views: '1.2K',
    views_exact: false,
    likes: null,
    likes_exact: null,
    comments: null,
    comments_exact: null,
    collected_at: '2026-12-01T00:00:00.000Z',
    ...partial,
  };
}

describe('captured-views helpers', () => {
  it('parses GSMR HQ posted dates and handles year wraparound', () => {
    const dec2026 = new Date(2026, 11, 24); // 24 Dec 2026
    expect(parseGsmrPostedDate('Posted Tue 24 Nov · Reel', dec2026)).toBe('2026-11-24');
    expect(parseGsmrPostedDate('Making ofPosted Tue 24 Nov · Reel', dec2026)).toBe('2026-11-24');
    expect(parseGsmrPostedDate('Posted Wed 14 Oct', dec2026)).toBe('2026-10-14');
    expect(parseGsmrPostedDate('Posted Thu 3 Dec · Reel', dec2026)).toBe('2026-12-03');
    expect(parseGsmrPostedDate('Posted Mon 15 Dec 2025', dec2026)).toBe('2025-12-15');

    const jan2027 = new Date(2027, 0, 4); // 4 Jan 2027
    expect(parseGsmrPostedDate('Posted Tue 24 Nov · Reel', jan2027)).toBe('2026-11-24');
    expect(parseGsmrPostedDate('Posted Thu 31 Dec', jan2027)).toBe('2026-12-31');
    expect(parseGsmrPostedDate('Posted Fri 1 Jan', jan2027)).toBe('2027-01-01');
  });

  it('maps GSMR platform labels to public TrackViewMedia platforms', () => {
    expect(gsmrRowPlatform('IG Reels')).toBe('Instagram');
    expect(gsmrRowPlatform('Instagram')).toBe('Instagram');
    expect(gsmrRowPlatform('TikTok')).toBe('TikTok');
    expect(gsmrRowPlatform('FB')).toBe('Facebook');
    expect(gsmrRowPlatform('YT')).toBe('YouTube');
    expect(gsmrRowPlatform('IG Story')).toBeNull();
    expect(gsmrRowPlatform('IG Photo')).toBeNull();
    expect(gsmrRowPlatform('Other')).toBeNull();
  });

  it('derives consistent profile keys across social URLs including bare Facebook pages', () => {
    expect(profileKeyFromUrl('https://www.instagram.com/ssam_kbbq/reels/')).toBe('Instagram:ssam_kbbq');
    expect(profileKeyFromUrl('https://www.tiktok.com/@tungthitsizzlingsteak')).toBe('TikTok:tungthitsizzlingsteak');
    expect(profileKeyFromUrl('https://www.youtube.com/@VietnamBible')).toBe('YouTube:vietnambible');
    expect(profileKeyFromUrl('https://www.facebook.com/profile.php?id=61574788228123&sk=reels_tab')).toBe('Facebook:61574788228123');
    expect(profileKeyFromUrl('https://www.facebook.com/torder19', 'Facebook')).toBe('Facebook:torder19');
  });

  it('parses clipboard view counts from plain numbers, abbreviated strings, or badges', () => {
    expect(parseClipboardViewCount('1200')).toBe('1200');
    expect(parseClipboardViewCount('≈ 1.2K views')).toBe('1200');
    expect(parseClipboardViewCount('11.3K')).toBe('11300');
    expect(parseClipboardViewCount('12,345 views\nsecond line')).toBe('12345');
    expect(parseClipboardViewCount('not a number')).toBeNull();
    expect(parseClipboardViewCount('')).toBeNull();
  });

  it('matches exact days first, then ±1 day offsets, and flags ambiguous same-day videos', () => {
    const v1: CapturedVideo = toCapturedVideo(makeRecord({ video_id: 'a', published_date: '2026-11-24', views: '1.2K' }))!;
    const v2: CapturedVideo = toCapturedVideo(makeRecord({ video_id: 'b', published_date: '2026-11-24', views: '3.4K' }))!;
    const v3: CapturedVideo = toCapturedVideo(makeRecord({ video_id: 'c', published_date: '2026-11-29', views: 500, views_exact: true }))!;

    expect(matchCapturedVideos([v1, v3], '2026-11-24')).toMatchObject({ kind: 'exact', match: { video_id: 'a', views_number: '1200' } });
    expect(matchCapturedVideos([v1, v2], '2026-11-24')).toMatchObject({ kind: 'ambiguous', candidates: [v1, v2] });
    expect(matchCapturedVideos([v3], '2026-11-30')).toMatchObject({ kind: 'near', match: { video_id: 'c', views_number: '500' } });
    expect(matchCapturedVideos([v3], '2026-12-05')).toEqual({ kind: 'none', candidates: [] });
  });

  it('persists and merges captured profile videos without losing exact view counts', async () => {
    const store: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: store[key] })),
          set: vi.fn(async (entries: Record<string, unknown>) => { Object.assign(store, entries); }),
        },
      },
    });

    await expect(recordCapturedProfileVideos('Instagram:ssam_kbbq', [
      makeRecord({ video_id: 'v1', views: 1234, views_exact: true, published_date: '2026-11-24' }),
    ])).resolves.toBe(true);

    // Abbreviated follow-up should not overwrite exact views.
    await expect(recordCapturedProfileVideos('Instagram:ssam_kbbq', [
      makeRecord({ video_id: 'v1', views: '1.2K', views_exact: false, published_date: '2026-11-24' }),
    ])).resolves.toBe(false);

    const loaded = await loadCapturedProfiles();
    expect(loaded['Instagram:ssam_kbbq']).toHaveLength(1);
    expect(loaded['Instagram:ssam_kbbq'][0].views_number).toBe('1234');
    expect(countCapturedStats(loaded)).toEqual({ profiles: 1, videos: 1 });
    expect(store[CAPTURED_VIDEOS_STORAGE_KEY]).toBeDefined();

    store.keep_me = 'saved-links';
    const remove = vi.fn(async (key: string) => { delete store[key]; });
    vi.stubGlobal('chrome', {
      storage: { local: { get: vi.fn(async (key: string) => ({ [key]: store[key] })), remove } },
    });
    await clearCapturedProfiles();
    expect(remove).toHaveBeenCalledWith(CAPTURED_VIDEOS_STORAGE_KEY);
    expect(store[CAPTURED_VIDEOS_STORAGE_KEY]).toBeUndefined();
    expect(store.keep_me).toBe('saved-links');
    vi.unstubAllGlobals();
  });
});
