import { getEnv } from '../../config/env.js';
import { getActiveDictionaryTerms as defaultGetActiveDictionaryTerms } from '../dictionary/dictionaryService.js';
import { createSidecarClient } from '../sidecar.js';

/**
 * Split an array of Unicode code points into segments of at most `maxCodePoints`,
 * preferring whitespace or newline boundaries so words/entities are not split mid-token.
 * Returns `{ text, offset }` where `offset` is the starting Unicode code-point index.
 *
 * @param {string} text
 * @param {number} maxCodePoints
 * @returns {Array<{ text: string, offset: number, length: number }>}
 */
export function segmentTextByCodePoints(text, maxCodePoints) {
  const codePoints = Array.from(text);
  const total = codePoints.length;
  if (total === 0) {
    return [];
  }
  if (total <= maxCodePoints) {
    return [{ text, offset: 0, length: total }];
  }

  const segments = [];
  let start = 0;

  while (start < total) {
    let end = Math.min(start + maxCodePoints, total);
    if (end < total) {
      // Search backward for a whitespace or newline boundary.
      // Keep at least half a segment if possible; otherwise accept any boundary after start.
      let splitAt = -1;
      for (let i = end; i > start; i -= 1) {
        if (/\s/.test(codePoints[i - 1])) {
          splitAt = i;
          break;
        }
      }
      if (splitAt > start) {
        end = splitAt;
      }
    }

    const slice = codePoints.slice(start, end);
    segments.push({
      text: slice.join(''),
      offset: start,
      length: slice.length,
    });
    start = end;
  }

  return segments;
}

/**
 * Create a detection service wrapping the sidecar POST /detect endpoint with active dictionary
 * loading and Unicode code-point segmentation for long texts.
 *
 * Offsets are always Unicode code points (matching the Python sidecar and Node maskText);
 * they are NEVER converted to UTF-16 code units.
 *
 * @param {{
 *   sidecarClient?: ReturnType<typeof createSidecarClient>,
 *   getActiveDictionaryTerms?: typeof defaultGetActiveDictionaryTerms,
 *   segmentChars?: number,
 *   env?: ReturnType<typeof getEnv>,
 * }} [deps]
 */
export function createDetectionService(deps = {}) {
  const getConfig = () => deps.env || getEnv();
  const sidecar = deps.sidecarClient || createSidecarClient();
  const loadDictionary = deps.getActiveDictionaryTerms || defaultGetActiveDictionaryTerms;

  /**
   * Detect sensitive entities in `text` using the sidecar and active company dictionary.
   * @param {string} text
   * @param {{ signal?: AbortSignal, dictionary?: Array<{ term: string, type: string }> }} [options]
   * @returns {Promise<{
   *   entities: Array<{ type: string, start: number, end: number, detector: string, confidence: number }>,
   *   dictionaryCount: number,
   *   mode: string | null,
   *   segmentCount: number,
   * }>}
   */
  async function detectText(text, options = {}) {
    if (typeof text !== 'string') {
      throw new Error('detectText requires a string input.');
    }

    const dictionary = Array.isArray(options.dictionary)
      ? options.dictionary
      : await loadDictionary();

    if (text.length === 0) {
      return { entities: [], dictionaryCount: dictionary.length, mode: null, segmentCount: 0 };
    }

    const maxChars = deps.segmentChars ?? getConfig().DETECT_SEGMENT_CHARS;
    const segments = segmentTextByCodePoints(text, maxChars);

    const allEntities = [];
    let mode = null;

    for (const seg of segments) {
      if (options.signal?.aborted) {
        const abortErr = new Error('Request aborted');
        abortErr.name = 'AbortError';
        abortErr.code = 'ABORTED';
        throw abortErr;
      }

      const res = await sidecar.detect({
        text: seg.text,
        dictionary,
        signal: options.signal,
      });

      if (res?.mode) {
        mode = res.mode;
      }

      const segEntities = Array.isArray(res?.entities) ? res.entities : [];
      for (const e of segEntities) {
        // Shift code-point offsets back to the full text; strip raw `text` field.
        allEntities.push({
          type: e.type,
          start: e.start + seg.offset,
          end: e.end + seg.offset,
          detector: e.detector,
          confidence: e.confidence,
        });
      }
    }

    return {
      entities: allEntities,
      dictionaryCount: dictionary.length,
      mode,
      segmentCount: segments.length,
    };
  }

  return { detectText };
}

const defaultDetectionService = createDetectionService();

export const detectText = defaultDetectionService.detectText;
