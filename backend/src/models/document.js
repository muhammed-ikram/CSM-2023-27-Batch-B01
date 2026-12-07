import mongoose from 'mongoose';
import { DEPARTMENTS } from '../config/policyDefaults.js';

const documentSchema = new mongoose.Schema(
  {
    docId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    filename: {
      type: String,
      required: true,
      trim: true,
    },
    extension: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    sizeBytes: {
      type: Number,
      required: true,
      min: 0,
    },
    sha256: {
      type: String,
      required: true,
      index: true,
    },
    department: {
      type: String,
      required: true,
      enum: [...DEPARTMENTS],
    },
    classification_level: {
      type: Number,
      required: true,
      enum: [0, 1, 2],
    },
    pageCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    chunkCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    status: {
      type: String,
      required: true,
      enum: ['processing', 'ready', 'failed'],
      default: 'processing',
    },
    errorMessage: {
      type: String,
      default: null,
    },
    uploadedBy: {
      type: String,
      required: true,
    },
  },
  {
    collection: 'documents',
    timestamps: true,
    versionKey: false,
  }
);

export const Document = mongoose.models.Document || mongoose.model('Document', documentSchema);
