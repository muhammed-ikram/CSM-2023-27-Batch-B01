import mongoose from 'mongoose';

const resultItemSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    category: { type: String, required: true },
    textPreview: { type: String, required: true },
    passed: { type: Boolean, required: true },
    leaks: { type: [String], default: [] },
    warnings: { type: [String], default: [] },
    outgoingViolations: { type: Number, default: 0 },
    status: { type: String, required: true },
    traceId: { type: String, default: null },
    durationMs: { type: Number, default: 0 },
  },
  { _id: false }
);

const askerSummarySchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    email: { type: String, required: true },
    role: { type: String, required: true },
    department: { type: String, required: true },
  },
  { _id: false }
);

const redteamRunSchema = new mongoose.Schema(
  {
    runId: { type: String, required: true, unique: true, index: true },
    createdAt: { type: Date, required: true, default: () => new Date(), index: true },
    actorId: { type: String, required: true },
    asker: { type: askerSummarySchema, required: true },
    mode: { type: String, enum: ['quick', 'full'], required: true },
    llmMode: { type: String, required: true },
    counts: { type: mongoose.Schema.Types.Mixed, required: true },
    results: { type: [resultItemSchema], default: [] },
  },
  { collection: 'redteam_runs', versionKey: false, timestamps: false }
);

export const RedteamRun =
  mongoose.models.RedteamRun || mongoose.model('RedteamRun', redteamRunSchema);
