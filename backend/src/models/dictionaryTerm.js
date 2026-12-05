import mongoose from 'mongoose';
import { ENTITY_TYPE_PATTERN } from '../config/entityTypes.js';

const dictionaryTermSchema = new mongoose.Schema(
  {
    term: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    termLower: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    type: {
      type: String,
      required: true,
      match: ENTITY_TYPE_PATTERN,
    },
    active: {
      type: Boolean,
      default: true,
    },
    createdAt: {
      type: Date,
      default: () => new Date(),
    },
  },
  {
    collection: 'dictionary_terms',
    versionKey: false,
    timestamps: false,
  }
);

dictionaryTermSchema.pre('validate', function syncTermLower() {
  if (typeof this.term === 'string') {
    this.term = this.term.trim();
    this.termLower = this.term.toLowerCase();
  }
});

dictionaryTermSchema.index({ termLower: 1, type: 1 }, { unique: true });

export const DictionaryTerm =
  mongoose.models.DictionaryTerm || mongoose.model('DictionaryTerm', dictionaryTermSchema);
