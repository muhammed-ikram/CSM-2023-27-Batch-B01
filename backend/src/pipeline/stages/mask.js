/**
 * Stage 4: mask
 * Masks the user message (origin: user_input) and every attachment (origin: attachment)
 * into the same session vault, producing structural MaskedText wrappers for build_prompt.
 */
export async function runMaskStage(ctx, deps) {
  const msgMask = await deps.maskText({
    text: ctx.message,
    entities: ctx.detectResult.messageEntities,
    sessionId: ctx.sessionId,
    origin: 'user_input',
  });

  const maskedAttachments = [];
  const allPlaceholders = msgMask.placeholders.map(({ placeholder, type, origin }) => ({
    placeholder,
    type,
    origin,
  }));
  const allDropped = [...msgMask.droppedEntities];

  for (const att of ctx.attachments) {
    const entities = ctx.detectResult.attachmentEntities.get(att.attachmentId) || [];
    const attMask = await deps.maskText({
      text: att.text,
      entities,
      sessionId: ctx.sessionId,
      origin: 'attachment',
    });

    maskedAttachments.push({
      attachmentId: att.attachmentId,
      filename: att.filename,
      maskedText: attMask.maskedText,
      brandedText: attMask.brandedText,
    });

    for (const p of attMask.placeholders) {
      allPlaceholders.push({
        placeholder: p.placeholder,
        type: p.type,
        origin: p.origin,
      });
    }
    allDropped.push(...attMask.droppedEntities);
  }

  ctx.maskedPrompt = msgMask.maskedText;
  ctx.maskedPromptBranded = msgMask.brandedText;
  ctx.maskedAttachments = maskedAttachments;

  return {
    input: {
      entityCount: ctx.detectResult.allEntities.length,
      sessionId: ctx.sessionId,
    },
    output: {
      maskedPrompt: msgMask.maskedText,
      attachments: maskedAttachments.map(({ attachmentId, filename, maskedText }) => ({
        attachmentId,
        filename,
        maskedText,
      })),
      placeholders: allPlaceholders,
      droppedEntities: allDropped,
    },
    decisions: {
      reason: `Masked ${allPlaceholders.length} span(s), dropped ${allDropped.length}`,
    },
  };
}
