import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';

const encryptedPayloadSchema = new mongoose.Schema(
  {
    iv: { type: String, required: true },
    tag: { type: String, required: true },
    ciphertext: { type: String, required: true },
  },
  { _id: false }
);

const stageSchema = new mongoose.Schema(
  {
    stage: { type: String, required: true },
    status: { type: String, enum: ['ok', 'error', 'skipped'], required: true },
    input: { type: mongoose.Schema.Types.Mixed, default: null },
    output: { type: mongoose.Schema.Types.Mixed, default: null },
    decisions: { type: mongoose.Schema.Types.Mixed, default: null },
    durationMs: { type: Number, required: true, default: 0 },
  },
  { _id: false }
);

const summarySchema = new mongoose.Schema(
  {
    tier: { type: String, default: null },
    model: { type: String, default: null },
    provider: { type: String, default: null },
    selfHosted: { type: Boolean, default: null },
    tokensIn: { type: Number, default: 0 },
    tokensOut: { type: Number, default: 0 },
    cost: { type: Number, default: 0 },
    baselineCost: { type: Number, default: 0 },
    savings: { type: Number, default: 0 },
    entityCount: { type: Number, default: 0 },
    blockedChunkCount: { type: Number, default: 0 },
    escalated: { type: Boolean, default: false },
    attemptCount: { type: Number, default: 0 },
    latencyMs: { type: Number, default: 0 },
  },
  { _id: false }
);

const retentionSeconds = (getEnv().TRACE_RETENTION_DAYS || 30) * 86400;

const traceSchema = new mongoose.Schema(
  {
    traceId: { type: String, required: true },
    userId: { type: String, required: true },
    role: { type: String, required: true },
    department: { type: String, required: true },
    sessionId: { type: String, required: true },
    compareId: { type: String, default: null },
    source: { type: String, enum: ['chat', 'compare', 'redteam'], required: true, default: 'chat' },
    createdAt: { type: Date, required: true, default: () => new Date() },
    status: { type: String, enum: ['ok', 'error', 'aborted'], required: true },
    originalPromptEncrypted: { type: encryptedPayloadSchema, default: null },
    maskedPromptPreview: { type: String, default: '' },
    stages: { type: [stageSchema], default: [] },
    maskedResponse: { type: String, default: null },
    summary: { type: summarySchema, default: () => ({}) },
    traceSaved: { type: Boolean, required: true, default: true },
  },
  { collection: 'traces', versionKey: false, timestamps: false }
);

traceSchema.index({ traceId: 1 }, { unique: true });
traceSchema.index({ userId: 1, createdAt: -1 });
traceSchema.index({ compareId: 1 });
traceSchema.index({ 'summary.model': 1, createdAt: -1 });
traceSchema.index({ source: 1, createdAt: -1 });
traceSchema.index({ createdAt: 1 }, { expireAfterSeconds: retentionSeconds });

export const Trace = mongoose.models.Trace || mongoose.model('Trace', traceSchema);
