import { SessionAttachment } from '../../models/sessionAttachment.js';

/**
 * Stage 2: intake
 * Validates the user message, resolves/validates session ownership, and loads + decrypts
 * session attachments (capping at ATTACHMENT_MAX_CHARS each).
 */
export async function runIntakeStage(ctx, deps) {
  const env = ctx.env;
  const maxMessageChars = env.CHAT_MAX_MESSAGE_CHARS;
  const maxAttachments = env.ATTACHMENT_MAX_PER_REQUEST;
  const maxAttachmentChars = env.ATTACHMENT_MAX_CHARS;

  if (typeof ctx.message !== 'string' || ctx.message.trim().length === 0) {
    const err = new Error('Message must be a non-empty string.');
    err.code = 'VALIDATION_ERROR';
    err.statusCode = 400;
    throw err;
  }

  const messageCodePoints = Array.from(ctx.message);
  if (messageCodePoints.length > maxMessageChars) {
    const err = new Error(
      `Message exceeds maximum length of ${maxMessageChars} characters.`
    );
    err.code = 'MESSAGE_TOO_LONG';
    err.statusCode = 400;
    throw err;
  }

  const sessionRes = await deps.vault.resolveOrCreateSession({
    sessionId: ctx.sessionId,
    userId: String(ctx.user.id),
  });
  ctx.sessionId = sessionRes.sessionId;

  const requestedIds = Array.isArray(ctx.attachmentIds)
    ? [...new Set(ctx.attachmentIds.filter((id) => typeof id === 'string' && id.trim()))]
    : [];

  if (requestedIds.length > maxAttachments) {
    const err = new Error(
      `At most ${maxAttachments} attachments are allowed per request.`
    );
    err.code = 'TOO_MANY_ATTACHMENTS';
    err.statusCode = 400;
    throw err;
  }

  const loadedAttachments = [];
  const attachmentMeta = [];
  const warnings = [];

  if (requestedIds.length > 0) {
    const docs = await SessionAttachment.find({
      attachmentId: { $in: requestedIds },
      sessionId: ctx.sessionId,
      userId: String(ctx.user.id),
      expiresAt: { $gt: new Date() },
    }).lean();

    const byId = new Map(docs.map((d) => [d.attachmentId, d]));
    for (const attId of requestedIds) {
      const doc = byId.get(attId);
      if (!doc) {
        const err = new Error(`Attachment "${attId}" not found for this session.`);
        err.code = 'ATTACHMENT_NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }

      let plainText = deps.crypto.decryptOwned({
        ownerId: String(ctx.user.id),
        purpose: 'attachment',
        encrypted: doc.textEncrypted,
      });

      const cps = Array.from(plainText);
      let truncated = Boolean(doc.truncated);
      if (cps.length > maxAttachmentChars) {
        plainText = cps.slice(0, maxAttachmentChars).join('');
        truncated = true;
        warnings.push(
          `Attachment "${doc.filename}" was truncated to ${maxAttachmentChars} characters.`
        );
      } else if (truncated) {
        warnings.push(
          `Attachment "${doc.filename}" was truncated at upload time.`
        );
      }

      const finalChars = Array.from(plainText).length;
      loadedAttachments.push({
        attachmentId: doc.attachmentId,
        filename: doc.filename,
        text: plainText,
        chars: finalChars,
        truncated,
      });
      attachmentMeta.push({
        attachmentId: doc.attachmentId,
        filename: doc.filename,
        chars: finalChars,
        truncated,
      });
    }
  }

  ctx.attachments = loadedAttachments;

  return {
    input: {
      sessionId: ctx.sessionId,
      attachmentCount: requestedIds.length,
    },
    output: {
      messageChars: messageCodePoints.length,
      attachments: attachmentMeta,
      ...(warnings.length > 0 ? { warnings } : {}),
    },
    decisions: {
      reason: `Validated message (${messageCodePoints.length} chars) and ${loadedAttachments.length} attachment(s)`,
    },
  };
}
