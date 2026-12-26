/**
 * Reads crisis_safety_plans.version_history whatever way it was stored.
 *
 * It used to be written double-encoded, as a JSON string. The next update then
 * spread that string into the array one character at a time. Nothing was lost:
 * joining the characters gives back the earlier JSON, possibly several levels
 * deep. Rows are stored cleanly again the next time the plan is saved.
 */
export function restoreVersionHistory(value: unknown): unknown[] {
  if (typeof value === 'string') {
    try {
      return restoreVersionHistory(JSON.parse(value));
    } catch {
      return [value]; // keep unreadable history rather than dropping it
    }
  }
  if (!Array.isArray(value)) return [];
  const items: unknown[] = value;
  const firstEntry = items.findIndex((item) => typeof item !== 'string');
  const end = firstEntry === -1 ? items.length : firstEntry;
  if (end === 0) return items;
  return [...restoreVersionHistory(items.slice(0, end).join('')), ...items.slice(end)];
}
