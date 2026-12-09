import { SYSTEM_PROMPT_RULES } from '../../config/systemPrompt.js';
import { unwrapMaskedText } from '../../services/masking/maskedText.js';

/**
 * Build LLM chat messages strictly from MaskedText instances.
 * STRUCTURAL FAIL-CLOSED GUARANTEE: `unwrapMaskedText` throws a TypeError if any
 * prompt, attachment, or chunk text is a raw string instead of a MaskedText wrapper
 * produced by the masking service.
 *
 * @param {{
 *   maskedPrompt: import('../../services/masking/maskedText.js').MaskedText,
 *   maskedAttachments?: Array<{ filename: string, brandedText: import('../../services/masking/maskedText.js').MaskedText }>,
 *   maskedChunks?: Array<{ title: string, page?: number, brandedText: import('../../services/masking/maskedText.js').MaskedText }>,
 * }} params
 * @returns {Array<{ role: 'system' | 'user', content: string }>}
 */
export function buildMessagesFromMasked({
  maskedPrompt,
  maskedAttachments = [],
  maskedChunks = [],
}) {
  const promptStr = unwrapMaskedText(maskedPrompt);

  const contextBlocks = maskedChunks.map((chunk) => {
    const chunkText = unwrapMaskedText(chunk.brandedText);
    const pageLabel = Number.isInteger(chunk.page) ? chunk.page : 1;
    return `[Source: ${chunk.title}, page ${pageLabel}]\n${chunkText}`;
  });

  const contextSection =
    contextBlocks.length > 0
      ? contextBlocks.join('\n\n')
      : '(No company documents retrieved.)';

  const systemContent = `${SYSTEM_PROMPT_RULES}\n\nCONTEXT:\n${contextSection}`;

  let userContent = promptStr;
  if (maskedAttachments.length > 0) {
    const attBlocks = maskedAttachments.map((att) => {
      const attText = unwrapMaskedText(att.brandedText);
      return `--- ATTACHMENT: ${att.filename} ---\n${attText}\n--- END ATTACHMENT ---`;
    });
    userContent = `${promptStr}\n\n${attBlocks.join('\n\n')}`;
  }

  return [
    { role: 'system', content: systemContent },
    { role: 'user', content: userContent },
  ];
}

/**
 * Stage 8: build_prompt
 * Builds the final system + user messages exclusively from MaskedText instances.
 */
export async function runBuildPromptStage(ctx) {
  const messages = buildMessagesFromMasked({
    maskedPrompt: ctx.maskedPromptBranded,
    maskedAttachments: ctx.maskedAttachments || [],
    maskedChunks: ctx.maskedChunks || [],
  });

  ctx.messages = messages;

  return {
    input: {
      chunkCount: (ctx.maskedChunks || []).length,
      attachmentCount: (ctx.maskedAttachments || []).length,
    },
    output: {
      messages,
      contextTokens: ctx.contextTokens || 0,
    },
    decisions: {
      reason: `Built prompt with ${(ctx.maskedChunks || []).length} chunk(s) and ${(ctx.maskedAttachments || []).length} attachment(s)`,
    },
  };
}
