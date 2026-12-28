/**
 * Applies a partial server response to the record already on screen.
 *
 * `PATCH /patients/:id` returns only the fields it touched (id, names, status,
 * risk level). Replacing the open chart's patient with that response dropped
 * the MRN, date of birth and everything else, and the Overview tab then threw.
 * Fields the server did not send, or sent as `undefined`, keep their value.
 */
export function mergeRecordUpdate<T extends object>(current: T, update: Partial<T>): T {
  const defined = Object.fromEntries(
    Object.entries(update).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
  return { ...current, ...defined };
}
