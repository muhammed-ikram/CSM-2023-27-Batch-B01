/**
 * Pure Unicode code-point slicing and entity highlight span resolution.
 * Matches Python sidecar / backend Unicode code-point offsets (never UTF-16 indices).
 */

/**
 * Slice a string using Unicode code-point offsets.
 * @param {string} text
 * @param {number} start
 * @param {number} end
 * @returns {string}
 */
export function sliceByCodePoints(text, start, end) {
  if (typeof text !== 'string' || !text) return '';
  const cps = Array.from(text);
  const safeStart = Math.max(0, Math.min(cps.length, start));
  const safeEnd = Math.max(safeStart, Math.min(cps.length, end));
  return cps.slice(safeStart, safeEnd).join('');
}

/**
 * Resolve entity spans into non-overlapping ordered segments using code-point offsets.
 * Sorts by start asc, end desc (longest span wins on tie), and skips overlapping spans.
 * @param {string} text
 * @param {Array<{ type: string, start: number, end: number, detector?: string, confidence?: number }>} entities
 */
export function buildHighlightSegments(text, entities = []) {
  const cps = Array.from(typeof text === 'string' ? text : '');
  const total = cps.length;

  const valid = (Array.isArray(entities) ? entities : [])
    .filter(
      (e) =>
        e &&
        typeof e.type === 'string' &&
        Number.isInteger(e.start) &&
        Number.isInteger(e.end) &&
        e.start >= 0 &&
        e.end > e.start &&
        e.end <= total
    )
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const segments = [];
  let cursor = 0;

  for (const entity of valid) {
    if (entity.start < cursor) {
      continue;
    }
    if (entity.start > cursor) {
      segments.push({
        kind: 'text',
        text: cps.slice(cursor, entity.start).join(''),
        key: `t-${cursor}-${entity.start}`,
      });
    }
    segments.push({
      kind: 'entity',
      text: cps.slice(entity.start, entity.end).join(''),
      entity,
      key: `e-${entity.start}-${entity.end}-${entity.type}`,
    });
    cursor = entity.end;
  }

  if (cursor < total) {
    segments.push({
      kind: 'text',
      text: cps.slice(cursor).join(''),
      key: `t-${cursor}-${total}`,
    });
  }

  return segments;
}
