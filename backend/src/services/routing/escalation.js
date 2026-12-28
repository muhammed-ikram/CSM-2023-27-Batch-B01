import { getAdapter as defaultGetAdapter } from '../../adapters/llm/registry.js';

const TIER_ORDER = ['small', 'medium', 'large'];
const MIN_ANSWER_CHARS = 15;
const REFUSAL_PATTERNS = [
  /\b(i'm sorry|i am sorry),?\s+(but\s+)?i\s+(cannot|can't|am unable)\b/i,
  /\bi\s+(cannot|can't)\s+(assist|help|comply|fulfill|provide|answer)\b/i,
  /\bas an ai( language model)?,?\s+i\s+(cannot|can't|do not|don't)\b/i,
  /\bi\s+am\s+unable\s+to\s+(assist|help|comply|fulfill|provide|answer)\b/i,
];

/**
 * Inspect an adapter response for weak/unacceptable output that should trigger escalation.
 * @param {string} text
 * @returns {string | null} reason string if weak, null if acceptable
 */
export function detectWeakOutput(text) {
  const trimmed = String(text ?? '').trim();
  if (trimmed.length === 0) {
    return 'empty_answer';
  }
  if (trimmed.length < MIN_ANSWER_CHARS) {
    return 'too_short';
  }
  if (REFUSAL_PATTERNS.some((re) => re.test(trimmed))) {
    return 'refusal';
  }
  return null;
}

/**
 * Run LLM generation with automatic tier escalation (small -> medium -> large) on
 * adapter error, timeout, empty answer, very short answer (< 15 chars), or refusal.
 *
 * SECURITY INVARIANT: A sensitivity-forced request NEVER leaves the small tier.
 *
 * @param {{
 *   decision: { tier: 'small' | 'medium' | 'large', sensitivity?: { forced?: boolean } },
 *   messages: Array<{ role: 'system' | 'user' | 'assistant', content: string }>,
 *   maxTokens?: number,
 *   temperature?: number,
 *   getAdapterImpl?: typeof defaultGetAdapter,
 * }} params
 */
export async function runWithEscalation({
  decision,
  messages,
  maxTokens = 512,
  temperature,
  getAdapterImpl = defaultGetAdapter,
}) {
  const forced = Boolean(decision?.sensitivity?.forced);
  const startTier = forced ? 'small' : decision.tier;
  const startIdx = TIER_ORDER.indexOf(startTier);
  if (startIdx === -1) {
    throw new Error(`Invalid starting tier: ${String(startTier)}`);
  }

  const maxIdx = forced ? 0 : TIER_ORDER.length - 1;
  const attempts = [];

  for (let idx = startIdx; idx <= maxIdx; idx += 1) {
    const tier = TIER_ORDER[idx];
    const adapter = getAdapterImpl(tier);

    try {
      const response = await adapter.generate({ messages, maxTokens, temperature });
      const weakReason = detectWeakOutput(response.text);

      const canEscalate = idx < maxIdx;
      const isAcceptableAtCeiling = weakReason === 'too_short' || weakReason === 'refusal';

      if (!weakReason || (!canEscalate && isAcceptableAtCeiling)) {
        attempts.push({
          tier,
          status: 'ok',
          reason: weakReason ? `accepted_at_ceiling_${weakReason}` : 'ok',
          tokensIn: response.tokensIn,
          tokensOut: response.tokensOut,
        });
        return {
          response,
          attempts,
          finalTier: tier,
          escalated: idx > startIdx,
          failed: false,
        };
      }

      attempts.push({
        tier,
        status: 'escalate',
        reason: weakReason,
        tokensIn: response.tokensIn,
        tokensOut: response.tokensOut,
      });
    } catch (err) {
      const reason = err?.code === 'ADAPTER_TIMEOUT' ? 'timeout' : err?.code || 'adapter_error';
      attempts.push({
        tier,
        status: 'error',
        reason,
        tokensIn: 0,
        tokensOut: 0,
      });
    }
  }

  const finalTier = attempts[attempts.length - 1]?.tier || startTier;
  const lastReason = attempts[attempts.length - 1]?.reason || 'unknown';
  const errorMessage = forced
    ? `Sensitivity-forced small tier failed (${lastReason}); escalation to external tiers is blocked by policy.`
    : `Generation failed at ${finalTier} tier (${lastReason}) with no higher tier available.`;

  return {
    response: null,
    attempts,
    finalTier,
    escalated: attempts.length > 1,
    failed: true,
    errorMessage,
  };
}
