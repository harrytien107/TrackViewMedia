import type { Metric, VideoRecord } from './types';

const SUFFIX_MULTIPLIERS: Record<string, number> = {
  K: 1_000,
  M: 1_000_000,
  B: 1_000_000_000,
};

/**
 * Format a captured view count as a plain integer string ready for spreadsheets.
 * Expands abbreviated suffixes (e.g. "1.2K" -> "1200", "11,3K" -> "11300", "2.5M" -> "2500000")
 * and keeps exact integer counts verbatim. Returns null when views are unavailable.
 */
export function formatViewsForCopy(views: Metric | undefined): string | null {
  if (views === null || views === undefined) return null;
  if (typeof views === 'number') {
    if (!Number.isFinite(views) || views < 0) return null;
    return String(Math.round(views));
  }
  let text = views.trim().replace(/\u00a0/g, ' ');
  text = text.replace(/^≈\s*/, '').replace(/\s*(?:views?|plays?|lượt xem)\s*$/i, '').trim();
  if (!text) return null;

  const abbreviated = text.match(/^(\d+(?:[.,]\d+)?)\s*([KMB])$/i);
  if (abbreviated) {
    const base = Number(abbreviated[1].replace(',', '.'));
    const multiplier = SUFFIX_MULTIPLIERS[abbreviated[2].toUpperCase()];
    const expanded = Math.round(base * multiplier);
    if (Number.isSafeInteger(expanded) && expanded >= 0) return String(expanded);
  }

  if (/^\d{1,3}(?:,\d{3})+$/.test(text) || /^\d+$/.test(text)) {
    const numeric = Number(text.replace(/,/g, ''));
    if (Number.isSafeInteger(numeric) && numeric >= 0) return String(numeric);
  }

  return text;
}

export interface ViewsListCopyResult {
  text: string;
  copiedCount: number;
  missingCount: number;
}

/**
 * Format selected videos' view counts as newline-separated rows for pasting into a spreadsheet column.
 * Missing counts become blank lines to preserve row alignment with CSV/JSON exports.
 */
export function formatViewsListForCopy(
  records: ReadonlyArray<Pick<VideoRecord, 'views'>>,
): ViewsListCopyResult {
  let copiedCount = 0;
  let missingCount = 0;
  const lines = records.map((record) => {
    const formatted = formatViewsForCopy(record.views);
    if (formatted === null) {
      missingCount += 1;
      return '';
    }
    copiedCount += 1;
    return formatted;
  });
  return {
    text: copiedCount > 0 ? lines.join('\n') : '',
    copiedCount,
    missingCount,
  };
}

/**
 * Copy plain text using the Clipboard API when permitted, falling back to a hidden textarea
 * and execCommand('copy') for pages with restrictive clipboard policies.
 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to execCommand inside the active user gesture.
    }
  }
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false;
  const container = document.body ?? document.documentElement;
  if (!container) return false;

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.setAttribute('aria-hidden', 'true');
  textarea.style.cssText = 'position:fixed;top:0;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;';
  container.appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
}
