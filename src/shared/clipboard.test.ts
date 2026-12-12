// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText, formatViewsForCopy, formatViewsListForCopy } from './clipboard';

describe('formatViewsForCopy', () => {
  it('returns plain integers for exact numeric counts', () => {
    expect(formatViewsForCopy(0)).toBe('0');
    expect(formatViewsForCopy(250)).toBe('250');
    expect(formatViewsForCopy(12345)).toBe('12345');
    expect(formatViewsForCopy(1_500_000)).toBe('1500000');
  });

  it('expands abbreviated K/M/B counts for spreadsheet pasting', () => {
    expect(formatViewsForCopy('1.2K')).toBe('1200');
    expect(formatViewsForCopy('11.3K')).toBe('11300');
    expect(formatViewsForCopy('7K')).toBe('7000');
    expect(formatViewsForCopy('1,2K')).toBe('1200');
    expect(formatViewsForCopy('2.5M')).toBe('2500000');
    expect(formatViewsForCopy('1.15M')).toBe('1150000');
    expect(formatViewsForCopy('1.2B')).toBe('1200000000');
  });

  it('strips display prefixes, suffixes, and thousands separators', () => {
    expect(formatViewsForCopy('≈ 1.2K views')).toBe('1200');
    expect(formatViewsForCopy('12,345 views')).toBe('12345');
    expect(formatViewsForCopy('4,200 plays')).toBe('4200');
  });

  it('returns null for missing or invalid counts', () => {
    expect(formatViewsForCopy(null)).toBeNull();
    expect(formatViewsForCopy(undefined)).toBeNull();
    expect(formatViewsForCopy('')).toBeNull();
    expect(formatViewsForCopy('   ')).toBeNull();
    expect(formatViewsForCopy(-5)).toBeNull();
    expect(formatViewsForCopy(Number.NaN)).toBeNull();
  });
});

describe('formatViewsListForCopy', () => {
  it('joins formatted view counts as newline-separated spreadsheet rows', () => {
    const result = formatViewsListForCopy([
      { views: '1.2K' },
      { views: 250 },
      { views: '2.5M' },
    ]);
    expect(result).toEqual({
      text: '1200\n250\n2500000',
      copiedCount: 3,
      missingCount: 0,
    });
  });

  it('keeps blank lines for unavailable views to preserve row alignment', () => {
    const result = formatViewsListForCopy([
      { views: '1.2K' },
      { views: null },
      { views: 980 },
    ]);
    expect(result).toEqual({
      text: '1200\n\n980',
      copiedCount: 2,
      missingCount: 1,
    });
  });

  it('returns empty text when no selected videos have views', () => {
    expect(formatViewsListForCopy([{ views: null }, { views: null }])).toEqual({
      text: '',
      copiedCount: 0,
      missingCount: 2,
    });
  });
});

describe('copyText', () => {
  const originalClipboard = navigator.clipboard;
  const originalExecCommand = document.execCommand;

  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: originalClipboard,
      configurable: true,
      writable: true,
    });
    document.execCommand = originalExecCommand;
    vi.restoreAllMocks();
  });

  it('uses navigator.clipboard.writeText when available', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    await expect(copyText('1200')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('1200');
  });

  it('falls back to execCommand when navigator.clipboard.writeText rejects', async () => {
    const writeText = vi.fn(async () => { throw new Error('blocked'); });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    let copiedValue = '';
    document.execCommand = vi.fn(() => {
      const textarea = document.querySelector('textarea');
      copiedValue = textarea?.value ?? '';
      return true;
    });

    await expect(copyText('11300')).resolves.toBe(true);
    expect(document.execCommand).toHaveBeenCalledWith('copy');
    expect(copiedValue).toBe('11300');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('returns false when both clipboard API and execCommand fail', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });
    document.execCommand = vi.fn(() => false);

    await expect(copyText('1200')).resolves.toBe(false);
    expect(document.querySelector('textarea')).toBeNull();
  });
});
