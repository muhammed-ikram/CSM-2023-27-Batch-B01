import { resolveEntities } from '../../services/masking/maskService.js';
import { createTokenRegex } from '../../services/masking/placeholder.js';

const UNVERIFIED_ENTITY_TYPES = new Set(['PERSON', 'ORG', 'LOCATION']);

/**
 * Find all placeholder token ranges in `text` expressed as Unicode code-point half-open
 * intervals `[start, end)` so they can be compared directly against sidecar entity offsets.
 * @param {string} text
 * @returns {Array<{ start: number, end: number }>}
 */
function findPlaceholderCodePointRanges(text) {
  const ranges = [];
  const regex = createTokenRegex();
  let match;
  let lastUtf16 = 0;
  let cpPos = 0;

  while ((match = regex.exec(text)) !== null) {
    // Only count real (unescaped) placeholders: group 1 is empty
    if (match[1] !== '') continue;
    cpPos += Array.from(text.slice(lastUtf16, match.index)).length;
    const tokenLen = Array.from(match[0]).length;
    ranges.push({ start: cpPos, end: cpPos + tokenLen });
    cpPos += tokenLen;
    lastUtf16 = match.index + match[0].length;
  }

  return ranges;
}

/**
 * Stage 10: output_scan
 * Runs sidecar /detect on the raw (masked) LLM answer.
 * FAIL-CLOSED: if detection fails, throws immediately so no answer is returned.
 *
 * Rules:
 * - Ignore any detected entity that overlaps a placeholder token.
 * - For each remaining entity:
 *   1. If its value already exists in the session vault (read-only HMAC lookup), replace it
 *      with its existing placeholder (finding: 'remasked') so role policy still applies.
 *   2. Else if its type is NOT PERSON, ORG, or LOCATION, replace with [REDACTED_<TYPE>]
 *      (finding: 'redacted').
 *   3. Else leave it unchanged and record finding: 'unverified'.
 */
export async function runOutputScanStage(ctx, deps) {
  const rawAnswer = ctx.generateResult?.maskedAnswer ?? '';
  const detected = await deps.detection.detectText(rawAnswer, {
    signal: ctx.signal,
  });

  const placeholderRanges = findPlaceholderCodePointRanges(rawAnswer);
  const nonPlaceholderEntities = detected.entities.filter(
    (e) => !placeholderRanges.some((ph) => e.start < ph.end && e.end > ph.start)
  );

  const codePoints = Array.from(rawAnswer);
  const { kept } = resolveEntities(codePoints, nonPlaceholderEntities);

  const findings = [];
  const replacements = [];
  let remasked = 0;
  let redacted = 0;
  let unverified = 0;

  for (const e of kept) {
    const existingPlaceholder = await deps.vault.findExistingPlaceholder({
      sessionId: ctx.sessionId,
      type: e.type,
      value: e.value,
    });

    if (existingPlaceholder) {
      remasked += 1;
      findings.push({ type: e.type, action: 'remasked' });
      replacements.push({ start: e.start, end: e.end, text: existingPlaceholder });
    } else if (!UNVERIFIED_ENTITY_TYPES.has(e.type)) {
      redacted += 1;
      findings.push({ type: e.type, action: 'redacted' });
      replacements.push({ start: e.start, end: e.end, text: `[REDACTED_${e.type}]` });
    } else {
      unverified += 1;
      findings.push({ type: e.type, action: 'unverified' });
    }
  }

  // Apply replacements back-to-front over codePoints (keeping existing placeholders untouched)
  let scannedAnswer = rawAnswer;
  if (replacements.length > 0) {
    const parts = [];
    let cursor = codePoints.length;
    for (let i = replacements.length - 1; i >= 0; i -= 1) {
      const r = replacements[i];
      parts.push(codePoints.slice(r.end, cursor).join(''));
      parts.push(r.text);
      cursor = r.start;
    }
    parts.push(codePoints.slice(0, cursor).join(''));
    scannedAnswer = parts.reverse().join('');
  }

  ctx.scannedAnswer = scannedAnswer;

  const counts = {
    remasked,
    redacted,
    unverified,
    total: findings.length,
  };

  return {
    input: {
      answerChars: codePoints.length,
    },
    output: {
      findings,
      counts,
    },
    decisions: {
      remaskedCount: remasked,
      redactedCount: redacted,
      unverifiedCount: unverified,
      reason: `Scanned output: ${remasked} remasked, ${redacted} redacted, ${unverified} unverified`,
    },
  };
}
