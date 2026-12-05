import mongoose from 'mongoose';

const sessionSchema = new mongoose.Schema(
  {
    sessionId: { type: String, required: true },
    userId: { type: String, default: null },
    /** Map of entity type to the last placeholder number issued in this session. */
    counters: { type: Map, of: Number, default: () => new Map() },
    createdAt: { type: Date, required: true },
    /** Pushed forward whenever a vault entry is created, so a session never expires before its entries. */
    expiresAt: { type: Date, required: true },
  },
  { collection: 'sessions', versionKey: false, timestamps: false }
);

sessionSchema.index({ sessionId: 1 }, { unique: true });
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = mongoose.models.Session || mongoose.model('Session', sessionSchema);
