import mongoose from 'mongoose';

const encryptedPayloadSchema = new mongoose.Schema(
  {
    iv: { type: String, required: true },
    tag: { type: String, required: true },
    ciphertext: { type: String, required: true },
  },
  { _id: false }
);

const sessionAttachmentSchema = new mongoose.Schema(
  {
    attachmentId: { type: String, required: true },
    sessionId: { type: String, required: true },
    userId: { type: String, required: true },
    filename: { type: String, required: true },
    pageCount: { type: Number, required: true, default: 1 },
    chars: { type: Number, required: true, default: 0 },
    truncated: { type: Boolean, required: true, default: false },
    textEncrypted: { type: encryptedPayloadSchema, required: true },
    createdAt: { type: Date, required: true, default: () => new Date() },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'session_attachments', versionKey: false, timestamps: false }
);

sessionAttachmentSchema.index({ attachmentId: 1 }, { unique: true });
sessionAttachmentSchema.index({ sessionId: 1, userId: 1 });
sessionAttachmentSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const SessionAttachment =
  mongoose.models.SessionAttachment ||
  mongoose.model('SessionAttachment', sessionAttachmentSchema);
