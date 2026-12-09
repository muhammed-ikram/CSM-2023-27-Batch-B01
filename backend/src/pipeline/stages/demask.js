/**
 * Stage 11: demask
 * Restores, keeps masked, or redacts placeholders in the scanned answer according to the
 * requesting user's role policy and the own-input rule.
 * `answer` is live-only (stripped by toPersistable before trace persistence).
 */
export async function runDemaskStage(ctx, deps) {
  const resolver = deps.createDemaskResolver({
    role: ctx.user.role,
    policy: ctx.policy,
  });

  const demasked = await deps.demaskText({
    text: ctx.scannedAnswer,
    sessionId: ctx.sessionId,
    resolver,
    actor: String(ctx.user.id),
    traceId: ctx.traceId,
  });

  ctx.finalAnswer = demasked.text;
  ctx.demaskCounts = {
    revealed: demasked.revealed.length,
    masked: demasked.masked.length,
    redacted: demasked.redacted.length,
    unknown: demasked.unknown.length,
  };

  return {
    input: {
      role: ctx.user.role,
      sessionId: ctx.sessionId,
    },
    output: {
      role: ctx.user.role,
      revealed: demasked.revealed,
      masked: demasked.masked,
      redacted: demasked.redacted,
      unknown: demasked.unknown,
      // Live-only: stripped by toPersistable
      answer: demasked.text,
    },
    decisions: {
      reason: `Demasked for ${ctx.user.role}: ${demasked.revealed.length} revealed, ${demasked.masked.length} masked, ${demasked.redacted.length} redacted`,
    },
  };
}
