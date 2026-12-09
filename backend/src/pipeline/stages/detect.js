/**
 * Stage 3: detect
 * Runs sidecar detection on the user message and every attachment.
 * FAIL-CLOSED: any detection failure throws immediately so no LLM adapter is ever called.
 */
export async function runDetectStage(ctx, deps) {
  const msgResult = await deps.detection.detectText(ctx.message, {
    signal: ctx.signal,
  });

  const combinedEntities = msgResult.entities.map((e) => ({
    type: e.type,
    start: e.start,
    end: e.end,
    detector: e.detector,
    confidence: e.confidence,
    source: 'message',
  }));

  const messageEntities = msgResult.entities;
  const attachmentEntities = new Map();

  for (const att of ctx.attachments) {
    if (ctx.signal?.aborted) {
      const abortErr = new Error('Request aborted');
      abortErr.name = 'AbortError';
      abortErr.code = 'ABORTED';
      throw abortErr;
    }

    const attResult = await deps.detection.detectText(att.text, {
      signal: ctx.signal,
    });
    attachmentEntities.set(att.attachmentId, attResult.entities);
    for (const e of attResult.entities) {
      combinedEntities.push({
        type: e.type,
        start: e.start,
        end: e.end,
        detector: e.detector,
        confidence: e.confidence,
        source: `attachment:${att.attachmentId}`,
      });
    }
  }

  ctx.detectResult = {
    messageEntities,
    attachmentEntities,
    allEntities: combinedEntities,
    dictionaryTermsUsed: msgResult.dictionaryCount,
    mode: msgResult.mode,
  };

  return {
    input: {
      messageChars: Array.from(ctx.message).length,
      attachmentCount: ctx.attachments.length,
    },
    output: {
      entities: combinedEntities,
      // Live-only: stripped by toPersistable before saving to MongoDB
      originalPrompt: ctx.message,
      dictionaryTermsUsed: msgResult.dictionaryCount,
      mode: msgResult.mode,
    },
    decisions: {
      reason: `Detected ${combinedEntities.length} entity span(s) using ${msgResult.dictionaryCount} dictionary term(s)`,
    },
  };
}
