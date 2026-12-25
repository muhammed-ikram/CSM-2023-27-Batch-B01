import { Trace } from '../../models/trace.js';
import { toPersistable } from '../../services/trace/sanitizer.js';

const MASKED_PREVIEW_MAX_CHARS = 120;

/**
 * Build the trace summary object from pipeline context.
 * @param {Record<string, any>} ctx
 */
export function buildTraceSummary(ctx) {
  const gen = ctx.generateResult || {};
  const entityCount =
    (ctx.detectResult?.allEntities?.length || 0) + (ctx.contextEntities?.length || 0);
  const blockedChunkCount = Array.isArray(ctx.blockedChunks) ? ctx.blockedChunks.length : 0;
  const totalLatencyMs = Math.max(1, Math.round(performance.now() - ctx.startedAt));

  return {
    tier: gen.tier ?? ctx.routeDecision?.tier ?? null,
    model: gen.model ?? null,
    provider: gen.provider ?? null,
    selfHosted: gen.selfHosted ?? ctx.routeDecision?.selfHosted ?? null,
    tokensIn: gen.tokensIn ?? 0,
    tokensOut: gen.tokensOut ?? 0,
    cost: gen.cost ?? 0,
    baselineCost: gen.baselineCost ?? 0,
    savings: gen.savings ?? 0,
    entityCount,
    blockedChunkCount,
    escalated: Boolean(gen.escalated),
    attemptCount: Array.isArray(gen.attempts) ? gen.attempts.length : 0,
    latencyMs: totalLatencyMs,
  };
}

/**
 * Stage 12: persist
 * Saves the sanitized Trace document (with owner-bound encrypted originalPrompt and
 * maskedResponse) and writes a `chat.request` audit log entry without any clear text.
 *
 * NOTE: Unlike earlier fail-closed stages, if persist fails the orchestrator logs the error,
 * sets `traceSaved: false`, and still returns the answer to the caller.
 */
export async function runPersistStage(ctx, deps) {
  const TraceModel = deps.TraceModel || Trace;
  const auditFn = deps.audit;
  const summary = buildTraceSummary(ctx);
  ctx.summary = summary;

  const originalPromptEncrypted =
    typeof ctx.message === 'string' && ctx.user?.id
      ? deps.crypto.encryptOwned({
          ownerId: String(ctx.user.id),
          purpose: 'trace_prompt',
          plaintext: ctx.message,
        })
      : null;

  const maskedPromptPreview =
    typeof ctx.maskedPrompt === 'string'
      ? Array.from(ctx.maskedPrompt).slice(0, MASKED_PREVIEW_MAX_CHARS).join('')
      : '';

  const sanitizedStages = (ctx.stages || []).map((s) => toPersistable(s)).filter(Boolean);

  const rawSource = ctx.options?.source ?? (ctx.isCompare ? 'compare' : 'chat');
  const source = ['chat', 'compare', 'redteam'].includes(rawSource) ? rawSource : 'chat';

  await TraceModel.create({
    traceId: ctx.traceId,
    userId: String(ctx.user.id),
    role: ctx.user.role,
    department: ctx.user.department,
    sessionId: ctx.sessionId || 'unknown',
    compareId: ctx.compareId ?? null,
    source,
    createdAt: new Date(),
    status: ctx.status || 'ok',
    originalPromptEncrypted,
    maskedPromptPreview,
    stages: sanitizedStages,
    maskedResponse: ctx.scannedAnswer ?? null,
    summary,
    traceSaved: true,
  });

  await auditFn({
    actorId: String(ctx.user.id),
    action: 'chat.request',
    sessionId: ctx.sessionId || null,
    traceId: ctx.traceId,
    meta: {
      tier: summary.tier,
      model: summary.model,
      entityCount: summary.entityCount,
      blockedChunkCount: summary.blockedChunkCount,
      outcome: ctx.status || 'ok',
      source,
    },
  });

  return {
    input: {
      traceId: ctx.traceId,
      status: ctx.status || 'ok',
    },
    output: {
      traceId: ctx.traceId,
    },
    decisions: {
      reason: `Persisted trace ${ctx.traceId} (${ctx.status || 'ok'})`,
    },
  };
}
