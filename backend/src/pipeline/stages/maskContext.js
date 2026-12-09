const MASK_CONTEXT_CONCURRENCY = 3;

function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Run an async mapper over `items` with bounded concurrency, preserving order.
 * @template T, R
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
async function mapWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      results[idx] = await fn(items[idx], idx);
    }
  }

  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

/**
 * Stage 6: mask_context
 * Detects and masks every retrieved chunk (origin: retrieved, same session, concurrency 3).
 * Trims lowest-score chunks until total context tokens <= CONTEXT_MAX_TOKENS.
 * FAIL-CLOSED: if detect or mask fails for any chunk, throws immediately.
 */
export async function runMaskContextStage(ctx, deps) {
  const maxTokens = ctx.env.CONTEXT_MAX_TOKENS;
  const chunks = ctx.retrievedChunks || [];
  const isAdminDemo = ctx.user.role === 'admin' && ctx.options?.demo === true;

  const processed = await mapWithConcurrency(
    chunks,
    MASK_CONTEXT_CONCURRENCY,
    async (chunk) => {
      if (ctx.signal?.aborted) {
        const abortErr = new Error('Request aborted');
        abortErr.name = 'AbortError';
        abortErr.code = 'ABORTED';
        throw abortErr;
      }

      const rawText = typeof chunk.text === 'string' ? chunk.text : '';
      const detected = await deps.detection.detectText(rawText, {
        signal: ctx.signal,
      });

      const masked = await deps.maskText({
        text: rawText,
        entities: detected.entities,
        sessionId: ctx.sessionId,
        origin: 'retrieved',
      });

      return {
        docId: chunk.docId,
        title: chunk.title,
        page: chunk.page,
        heading: chunk.heading ?? null,
        department: chunk.department,
        classification_level: chunk.classification_level,
        score: chunk.score,
        maskedText: masked.maskedText,
        brandedText: masked.brandedText,
        beforeText: rawText,
        entities: detected.entities,
        entityCount: masked.placeholders.length,
        tokens: estimateTokens(masked.maskedText),
      };
    }
  );

  // Trim lowest-score chunks until total tokens <= CONTEXT_MAX_TOKENS
  const kept = [...processed];
  const trimmed = [];
  let totalTokens = kept.reduce((sum, c) => sum + c.tokens, 0);

  while (totalTokens > maxTokens && kept.length > 0) {
    // Find lowest-score chunk (tie-break by last index)
    let minIdx = 0;
    for (let i = 1; i < kept.length; i += 1) {
      if ((kept[i].score ?? 0) <= (kept[minIdx].score ?? 0)) {
        minIdx = i;
      }
    }
    const [removed] = kept.splice(minIdx, 1);
    totalTokens -= removed.tokens;
    trimmed.push({
      docId: removed.docId,
      title: removed.title,
      page: removed.page,
      score: removed.score,
      reason: 'exceeds_context_token_cap',
    });
  }

  ctx.maskedChunks = kept;
  ctx.contextTokens = totalTokens;
  ctx.contextEntities = kept.flatMap((c) => c.entities);

  return {
    input: {
      chunkCount: chunks.length,
      contextMaxTokens: maxTokens,
    },
    output: {
      chunks: kept.map((c) => ({
        docId: c.docId,
        title: c.title,
        maskedText: c.maskedText,
        entityCount: c.entityCount,
        ...(isAdminDemo ? { beforeText: c.beforeText } : {}),
      })),
      contextTokens: totalTokens,
      trimmed,
    },
    decisions: {
      trimmedCount: trimmed.length,
      reason: `Masked ${kept.length} chunk(s) (${totalTokens} tokens), trimmed ${trimmed.length}`,
    },
  };
}
