/**
 * Formats a figure that should be a number but may arrive as text.
 *
 * PostgreSQL NUMERIC and BIGINT columns reach the browser as strings. Calling
 * a number method on one throws and takes the page down, so every figure from
 * the API goes through here rather than `.toFixed()` directly.
 */
export function formatNumber(
  value: number | string | null | undefined,
  digits = 1,
  empty = '--',
): string {
  if (value === null || value === undefined || value === '') return empty;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n.toFixed(digits) : empty;
}
