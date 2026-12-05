import mongoose from 'mongoose';

const classificationLevelSchema = new mongoose.Schema(
  {
    level: { type: Number, required: true },
    name: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const policySchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: 'active' },
    version: { type: Number, required: true, default: 1 },
    updatedAt: { type: Date, required: true, default: () => new Date() },
    updatedBy: { type: String, required: true, default: 'system' },
    classificationLevels: {
      type: [classificationLevelSchema],
      required: true,
    },
    departments: {
      type: [String],
      required: true,
    },
    roles: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    entityGroups: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    entityVisibility: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    defaultAction: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    routing: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    sensitivity: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    tiers: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
  },
  {
    collection: 'policies',
    versionKey: false,
    timestamps: false,
  }
);

export const Policy = mongoose.models.Policy || mongoose.model('Policy', policySchema);
