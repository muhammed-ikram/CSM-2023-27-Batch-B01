import { routePrompt as defaultRoutePrompt } from '../../services/routing/router.js';

/**
 * Stage 7: route
 * Computes complexity + sensitivity routing using the masked message, query embedding vector
 * from stage 5, attachment count, retrieved chunks (classifications), and all entities from
 * stages 3 and 6.
 */
export async function runRouteStage(ctx, deps) {
  const routePrompt = deps.routePrompt || defaultRoutePrompt;
  const allEntities = [
    ...(ctx.detectResult?.allEntities || []),
    ...(ctx.contextEntities || []),
  ];
  const chunks = ctx.maskedChunks || [];

  const decision = routePrompt({
    text: ctx.maskedPrompt,
    embedding: ctx.queryVector || null,
    attachmentCount: (ctx.attachments || []).length,
    retrievedChunks: chunks,
    entities: allEntities,
    policy: ctx.policy,
    env: ctx.env,
    logger: deps.logger,
  });

  const maxOutputTokens = ctx.env.CHAT_MAX_OUTPUT_TOKENS;
  ctx.routeDecision = decision;

  return {
    input: {
      attachmentCount: (ctx.attachments || []).length,
      chunkCount: chunks.length,
      entityCount: allEntities.length,
    },
    output: {
      ...decision,
      maxOutputTokens,
    },
    decisions: {
      tier: decision.tier,
      forced: Boolean(decision.sensitivity?.forced),
      reasons: decision.reasons,
    },
  };
}
