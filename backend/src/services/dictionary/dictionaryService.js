import mongoose from 'mongoose';
import { z } from 'zod';
import { ENTITY_TYPE_PATTERN } from '../../config/entityTypes.js';
import { DictionaryTerm } from '../../models/dictionaryTerm.js';

export class DictionaryError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {number} statusCode
   */
  constructor(code, message, statusCode) {
    super(message);
    this.name = 'DictionaryError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export const createDictionaryTermSchema = z
  .object({
    term: z.string().trim().min(2).max(100),
    type: z.string().trim().regex(ENTITY_TYPE_PATTERN, 'type must match /^[A-Z][A-Z_]*$/'),
  })
  .strict();

function toPublicTerm(doc) {
  return {
    id: String(doc._id),
    term: doc.term,
    type: doc.type,
    active: doc.active,
    createdAt: doc.createdAt,
  };
}

/**
 * List all dictionary terms ordered by creation time.
 */
export async function listDictionaryTerms() {
  const docs = await DictionaryTerm.find({}).sort({ createdAt: 1, _id: 1 }).lean();
  return docs.map(toPublicTerm);
}

/**
 * Create a new dictionary term. Rejects invalid input (400) and case-insensitive duplicates (409).
 * @param {unknown} payload
 */
export async function createDictionaryTerm(payload) {
  const parsed = createDictionaryTermSchema.safeParse(payload);
  if (!parsed.success) {
    const summary = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
      .join('; ');
    throw new DictionaryError('VALIDATION_ERROR', `Invalid dictionary term: ${summary}`, 400);
  }

  try {
    const created = await DictionaryTerm.create({
      term: parsed.data.term,
      termLower: parsed.data.term.toLowerCase(),
      type: parsed.data.type,
      active: true,
    });
    return toPublicTerm(created.toObject());
  } catch (err) {
    if (err && typeof err === 'object' && err.code === 11000) {
      throw new DictionaryError(
        'DUPLICATE_DICTIONARY_TERM',
        `Dictionary term "${parsed.data.term}" with type "${parsed.data.type}" already exists`,
        409
      );
    }
    throw err;
  }
}

/**
 * Delete a dictionary term by ID.
 * @param {string} id
 */
export async function deleteDictionaryTerm(id) {
  if (!mongoose.isValidObjectId(id)) {
    throw new DictionaryError('INVALID_ID', 'Invalid dictionary term id', 400);
  }
  const deleted = await DictionaryTerm.findByIdAndDelete(id).lean();
  if (!deleted) {
    throw new DictionaryError('NOT_FOUND', 'Dictionary term not found', 404);
  }
  return { deleted: true, id: String(deleted._id) };
}

/**
 * Return active dictionary terms in the exact shape the sidecar POST /detect endpoint expects.
 * @returns {Promise<Array<{ term: string, type: string }>>}
 */
export async function getActiveDictionaryTerms() {
  const docs = await DictionaryTerm.find({ active: true })
    .select({ term: 1, type: 1, _id: 0 })
    .sort({ termLower: 1 })
    .lean();
  return docs.map(({ term, type }) => ({ term, type }));
}
