import {
  COMPLEX_KEYWORDS,
  SIMPLE_KEYWORDS,
  TASK_TYPE_PATTERNS,
} from '../../config/routingKeywords.js';

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function countKeywordHits(lowerText, keywords) {
  let hits = 0;
  for (const kw of keywords) {
    const re = new RegExp(`(?<![a-z0-9])${escapeRegex(kw)}(?![a-z0-9])`);
    if (re.test(lowerText)) {
      hits += 1;
    }
  }
  return hits;
}

/**
 * Derive a coarse task type from prompt text.
 * @param {string} text
 * @returns {'summarize' | 'rewrite' | 'extract' | 'qa' | 'explain' | 'compare' | 'analyze' | 'plan' | 'other'}
 */
export function deriveTaskType(text) {
  const trimmed = String(text || '').trim();
  for (const entry of TASK_TYPE_PATTERNS) {
    if (entry.patterns.some((re) => re.test(trimmed))) {
      return entry.type;
    }
  }
  return 'other';
}

/**
 * Compute deterministic heuristic complexity score in [0, 1].
 *
 * Formula (clamped to [0, 1]):
 *   base           = 0.35
 *   + length       = min(0.20, text.length / 2000)
 *   + complexKW    = min(0.45, complexHits * 0.22)
 *   - simpleKW     = min(0.35, simpleHits * 0.18)
 *   + multiQ       = questionMarks >= 2 ? min(0.12, (questionMarks - 1) * 0.06) : 0
 *   + attachments  = attachmentCount > 0 ? min(0.15, attachmentCount * 0.08) : 0
 *   + chunks       = retrievedChunks > 0 ? min(0.12, retrievedChunks * 0.03) : 0
 *
 * @param {{ text: string, attachmentCount?: number, retrievedChunkCount?: number }} input
 * @returns {{ score: number, taskType: string, signals: Record<string, number> }}
 */
export function computeHeuristicComplexity({
  text = '',
  attachmentCount = 0,
  retrievedChunkCount = 0,
}) {
  const str = String(text || '');
  const lower = str.toLowerCase();
  const simpleHits = countKeywordHits(lower, SIMPLE_KEYWORDS);
  const complexHits = countKeywordHits(lower, COMPLEX_KEYWORDS);
  const questionMarks = (str.match(/\?/g) || []).length;

  let score = 0.35;
  score += Math.min(0.2, str.length / 2000);
  score += Math.min(0.45, complexHits * 0.22);
  score -= Math.min(0.35, simpleHits * 0.18);
  if (questionMarks >= 2) {
    score += Math.min(0.12, (questionMarks - 1) * 0.06);
  }
  if (attachmentCount > 0) {
    score += Math.min(0.15, attachmentCount * 0.08);
  }
  if (retrievedChunkCount > 0) {
    score += Math.min(0.12, retrievedChunkCount * 0.03);
  }

  const clamped = Number(Math.max(0, Math.min(1, score)).toFixed(4));

  return {
    score: clamped,
    taskType: deriveTaskType(str),
    signals: {
      charLength: str.length,
      simpleHits,
      complexHits,
      questionMarks,
      attachmentCount,
      retrievedChunkCount,
    },
  };
}
