import { getAdapter as defaultGetAdapter } from '../../adapters/llm/registry.js';
import { computeEscalationCost } from '../../services/routing/cost.js';
import { runWithEscalation as defaultRunWithEscalation } from '../../services/routing/escalation.js';

/**
 * Race a promise against a CHAT_TIMEOUT_MS deadline and optional AbortSignal.
 * @template T
 * @param {Promise<T>} promise
 * @param {number} timeoutMs
 * @param {AbortSignal} [signal]
 * @returns {Promise<T>}
 */
function withDeadline(promise, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      fn(val);
    };

    const onAbort = () => {
      const err = new Error('Request aborted');
      err.name = 'AbortError';
      err.code = 'ABORTED';
      done(reject, err);
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      const err = new Error(`Chat generation exceeded deadline of ${timeoutMs}ms.`);
      err.code = 'CHAT_TIMEOUT';
      err.statusCode = 504;
      done(reject, err);
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    promise.then(
      (val) => done(resolve, val),
      (err) => done(reject, err)
    );
  });
}

/**
 * Stage 9: generate
 * Runs LLM generation with escalation, bounded by CHAT_MAX_OUTPUT_TOKENS and CHAT_TIMEOUT_MS,
 * and computes cost/baseline/savings across all attempts.
 */
export async function runGenerateStage(ctx, deps) {
  const getAdapterImpl = deps.getAdapter || defaultGetAdapter;
  const runWithEscalation = deps.runWithEscalation || defaultRunWithEscalation;
  const maxTokens = ctx.env.CHAT_MAX_OUTPUT_TOKENS;
  const timeoutMs = ctx.env.CHAT_TIMEOUT_MS;

  const start = performance.now();
  const result = await withDeadline(
    runWithEscalation({
      decision: ctx.routeDecision,
      messages: ctx.messages,
      maxTokens,
      getAdapterImpl: (tier) => getAdapterImpl(tier, { env: ctx.env, logger: deps.logger }),
    }),
    timeoutMs,
    ctx.signal
  );

  const latencyMs = Math.max(1, Math.round(performance.now() - start));
  const costs = computeEscalationCost(result.attempts || []);

  if (result.failed || !result.response) {
    const err = new Error(result.errorMessage || 'LLM generation failed.');
    err.code = 'GENERATION_FAILED';
    err.statusCode = 502;
    throw err;
  }

  const finalAdapter = getAdapterImpl(result.finalTier, { env: ctx.env, logger: deps.logger });
  const selfHosted = Boolean(finalAdapter.selfHosted);

  const totalTokensIn = result.attempts.reduce((s, a) => s + (a.tokensIn || 0), 0);
  const totalTokensOut = result.attempts.reduce((s, a) => s + (a.tokensOut || 0), 0);

  ctx.generateResult = {
    tier: result.finalTier,
    model: result.response.model,
    provider: result.response.provider,
    selfHosted,
    attempts: result.attempts,
    tokensIn: totalTokensIn,
    tokensOut: totalTokensOut,
    latencyMs,
    cost: costs.actual,
    baselineCost: costs.baseline,
    savings: costs.savings,
    escalated: result.escalated,
    maskedAnswer: result.response.text,
  };

  return {
    input: {
      tier: ctx.routeDecision.tier,
      maxTokens,
      forced: Boolean(ctx.routeDecision.sensitivity?.forced),
    },
    output: ctx.generateResult,
    decisions: {
      tier: result.finalTier,
      escalated: result.escalated,
      reason: result.escalated
        ? `Escalated to ${result.finalTier} after ${result.attempts.length} attempt(s)`
        : `Generated on ${result.finalTier} (${result.response.model})`,
    },
  };
}
