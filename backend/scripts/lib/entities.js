/**
 * Locate each [type, substring] pair in order and return sidecar-style entities.
 * Offsets are Unicode code points (the unit the Python sidecar uses), half-open [start, end).
 * @param {string} text
 * @param {Array<[string, string]>} pairs
 * @returns {Array<{ type: string, start: number, end: number }>}
 */
export function entitiesFor(text, pairs) {
  const cps = Array.from(text);
  let from = 0;
  return pairs.map(([type, sub]) => {
    const subCps = Array.from(sub);
    for (let i = from; i <= cps.length - subCps.length; i += 1) {
      if (subCps.every((c, k) => cps[i + k] === c)) {
        from = i + subCps.length;
        return { type, start: i, end: i + subCps.length };
      }
    }
    throw new Error('substring not found in text');
  });
}
