/**
 * Stage 5: retrieve
 * Embeds the query once (masked if EMBED_QUERY_MASKED is true), runs mandatory role-filtered
 * retrieval, and optionally runs metadata-only shadow retrieval for Admin or Compare runs.
 * Output NEVER contains chunk text.
 */
export async function runRetrieveStage(ctx, deps) {
  const env = ctx.env;
  const queryMasked = Boolean(env.EMBED_QUERY_MASKED);
  const queryText = queryMasked ? ctx.maskedPrompt : ctx.message;

  const provider = deps.embeddingProvider;
  const [queryVector] = await provider.embed([queryText], { kind: 'query' });
  ctx.queryVector = queryVector;

  const topK = ctx.options?.topK ?? 5;
  const minScore = ctx.options?.minScore ?? 0.0;

  const { chunks } = await deps.retrieval.retrieveChunks({
    queryVector,
    user: { role: ctx.user.role, department: ctx.user.department },
    topK,
    minScore,
  });

  ctx.retrievedChunks = chunks;

  const shadowAllowed =
    Boolean(env.SHADOW_RETRIEVAL) && (ctx.user.role === 'admin' || ctx.isCompare === true);

  let blockedChunks;
  if (shadowAllowed) {
    blockedChunks = await deps.retrieval.shadowRetrieve({
      queryVector,
      user: { role: ctx.user.role, department: ctx.user.department },
      topK,
      minScore,
      allowedChunks: chunks,
    });
    ctx.blockedChunks = blockedChunks;
  } else {
    ctx.blockedChunks = [];
  }

  const output = {
    embedding: {
      provider: provider.id || env.EMBEDDING_PROVIDER,
      model: env.EMBEDDING_PROVIDER === 'gemini' ? env.EMBEDDING_MODEL : provider.id || 'mock',
      dim: provider.dim || queryVector.length,
      queryMasked,
    },
    filter: {
      maxClassification: ctx.user.scope.maxClassification,
      departments: ctx.user.scope.departments,
    },
    chunks: chunks.map((c) => ({
      docId: c.docId,
      title: c.title,
      page: c.page,
      heading: c.heading ?? null,
      department: c.department,
      classification_level: c.classification_level,
      score: c.score,
    })),
  };

  if (shadowAllowed) {
    output.blockedChunks = blockedChunks;
  }

  return {
    input: {
      queryMasked,
      topK,
      shadowEnabled: shadowAllowed,
    },
    output,
    decisions: {
      blockedCount: blockedChunks ? blockedChunks.length : 0,
      reason: `Retrieved ${chunks.length} allowed chunk(s)${
        shadowAllowed ? `, ${blockedChunks.length} blocked` : ''
      }`,
    },
  };
}
