import mongoose from 'mongoose';

export const VAULT_ORIGINS = Object.freeze(['user_input', 'attachment', 'retrieved']);

const encryptedSchema = new mongoose.Schema(
  {
    iv: { type: String, required: true },
    tag: { type: String, required: true },
    ciphertext: { type: String, required: true },
  },
  { _id: false }
);

const vaultEntrySchema = new mongoose.Schema(
  {
    sessionId: { type: String, required: true },
    placeholder: { type: String, required: true },
    type: { type: String, required: true },
    valueEncrypted: { type: encryptedSchema, required: true },
    valueHmac: { type: String, required: true },
    origins: {
      type: [{ type: String, enum: VAULT_ORIGINS }],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'origins must be a non-empty array of valid vault origins',
      },
    },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'vault_entries', versionKey: false, timestamps: false }
);

vaultEntrySchema.index({ sessionId: 1, placeholder: 1 }, { unique: true });
vaultEntrySchema.index({ sessionId: 1, type: 1, valueHmac: 1 }, { unique: true });
vaultEntrySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const VaultEntry =
  mongoose.models.VaultEntry || mongoose.model('VaultEntry', vaultEntrySchema);
