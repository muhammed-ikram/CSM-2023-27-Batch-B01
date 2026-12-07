import {
  CLASSIFICATION_SEVERITY,
  DEFAULT_ENTITY_SEVERITY,
  ENTITY_SEVERITY,
} from '../../config/sensitivity.js';

/**
 * Compute sensitivity score in [0, 1] using noisy-OR:
 *   score = 1 - product_i(1 - severity_i)
 * Forces the small self-hosted tier when score >= threshold.
 *
 * @param {{
 *   entities?: Array<{ type: string }>,
 *   retrievedChunks?: Array<{ classification_level?: number }>,
 *   threshold?: number,
 * }} params
 * @returns {{ score: number, forced: boolean, reasons: string[] }}
 */
export function computeSensitivity({ entities = [], retrievedChunks = [], threshold = 0.7 }) {
  let complementProduct = 1.0;
  const reasons = [];

  for (const ent of entities) {
    const type = String(ent?.type || '').toUpperCase();
    const sev = Object.prototype.hasOwnProperty.call(ENTITY_SEVERITY, type)
      ? ENTITY_SEVERITY[type]
      : DEFAULT_ENTITY_SEVERITY;
    if (sev > 0) {
      complementProduct *= 1 - sev;
      reasons.push(`entity:${type}(${sev})`);
    }
  }

  for (const chunk of retrievedChunks) {
    const level = chunk?.classification_level;
    const sev = Object.prototype.hasOwnProperty.call(CLASSIFICATION_SEVERITY, level)
      ? CLASSIFICATION_SEVERITY[level]
      : 0;
    if (sev > 0) {
      complementProduct *= 1 - sev;
      const label = level === 2 ? 'Confidential' : level === 1 ? 'Internal' : 'Public';
      reasons.push(`chunk:${label}(${sev})`);
    }
  }

  const rawScore = 1 - complementProduct;
  const score = Number(Math.max(0, Math.min(1, rawScore)).toFixed(6));
  const forced = score >= threshold;

  return { score, forced, reasons };
}
