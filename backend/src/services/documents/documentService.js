import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { logger as defaultLogger } from '../../config/logger.js';
import { DEPARTMENTS } from '../../config/policyDefaults.js';
import { Document } from '../../models/document.js';
import { createEmbeddingProvider } from '../../adapters/embedding/index.js';
import {
  deleteByDocId as defaultDeleteByDocId,
  scrollByDocId as defaultScrollByDocId,
  setPayloadByDocId as defaultSetPayloadByDocId,
  upsertChunks as defaultUpsertChunks,
} from '../qdrant.js';
import { createSidecarClient } from '../sidecar.js';
import { createAuditEntry as defaultAudit } from '../vault/audit.js';

export class DocumentServiceError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} code
   * @param {string} message
   */
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'DocumentServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const CLASSIFICATION_MAP = Object.freeze({
  0: 0,
  1: 1,
  2: 2,
  public: 0,
  internal: 1,
  confidential: 2,
});

const classificationSchema = z
  .union([z.number(), z.string()])
  .transform((val) => {
    const key = String(val).trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(CLASSIFICATION_MAP, key)
      ? CLASSIFICATION_MAP[key]
      : Number.NaN;
  })
  .refine((val) => val === 0 || val === 1 || val === 2, {
    message: 'classification must be 0, 1, 2, public, internal, or confidential.',
  });

const departmentSchema = z.enum(DEPARTMENTS);

const uploadFieldsSchema = z.object({
  department: departmentSchema,
  classification: classificationSchema,
  title: z.string().trim().min(1).max(200).optional(),
});

const patchDocumentSchema = z
  .object({
    department: departmentSchema.optional(),
    classification: classificationSchema.optional(),
  })
  .refine((data) => data.department !== undefined || data.classification !== undefined, {
    message: 'At least one of department or classification is required.',
  });

const chunksQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/**
 * Strip directory traversal segments (Windows and POSIX) and return only the base filename.
 * @param {string | undefined} rawName
 * @returns {string}
 */
export function sanitizeFilename(rawName) {
  if (!rawName || typeof rawName !== 'string') return 'upload';
  const cleaned = rawName.replace(/\0/g, '').trim();
  const base = path.posix.basename(cleaned.replace(/\\/g, '/')).trim();
  return base || 'upload';
}

/**
 * Strip MongoDB _id from a lean document object.
 * @param {Record<string, unknown> | null} doc
 */
function sanitizeDoc(doc) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  void _id;
  return rest;
}

/**
 * Produce a safe error message for storage/response (never leaks raw document text or secrets).
 * @param {unknown} err
 */
function toSafeError(err) {
  const statusCode =
    Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 600
      ? err.statusCode
      : 500;
  const code = typeof err?.code === 'string' && err.code ? err.code : 'DOCUMENT_PROCESSING_FAILED';
  const message =
    typeof err?.message === 'string' && err.message && statusCode < 500
      ? err.message
      : code === 'EMBEDDING_PROVIDER_ERROR'
        ? err.message
        : 'Document processing failed.';
  return { statusCode, code, message };
}

/**
 * Create the admin document ingestion and management service.
 * @param {{
 *   env?: ReturnType<typeof getEnv>,
 *   sidecar?: ReturnType<typeof createSidecarClient>,
 *   embeddingProvider?: import('../../adapters/embedding/interface.js').EmbeddingProvider,
 *   qdrant?: import('@qdrant/js-client-rest').QdrantClient,
 *   qdrantOps?: {
 *     upsertChunks?: typeof defaultUpsertChunks,
 *     deleteByDocId?: typeof defaultDeleteByDocId,
 *     setPayloadByDocId?: typeof defaultSetPayloadByDocId,
 *     scrollByDocId?: typeof defaultScrollByDocId,
 *   },
 *   audit?: typeof defaultAudit,
 *   logger?: import('pino').Logger,
 * }} [options]
 */
export function createDocumentService(options = {}) {
  const getConfig = () => options.env || getEnv();
  const sidecar = options.sidecar || createSidecarClient();
  const getEmbeddingProvider = () =>
    options.embeddingProvider || createEmbeddingProvider(getConfig());
  const qdrantOps = {
    upsertChunks: options.qdrantOps?.upsertChunks || defaultUpsertChunks,
    deleteByDocId: options.qdrantOps?.deleteByDocId || defaultDeleteByDocId,
    setPayloadByDocId: options.qdrantOps?.setPayloadByDocId || defaultSetPayloadByDocId,
    scrollByDocId: options.qdrantOps?.scrollByDocId || defaultScrollByDocId,
  };
  const audit = options.audit || defaultAudit;
  const log = options.logger || defaultLogger;

  /**
   * Synchronously validate, parse, chunk, embed, upsert, and persist a document.
   * @param {{ file: { buffer: Buffer, originalname: string, mimetype?: string, size: number }, fields: Record<string, unknown>, actorId: string }} params
   */
  async function uploadDocument({ file, fields, actorId }) {
    if (!file || !Buffer.isBuffer(file.buffer)) {
      throw new DocumentServiceError(400, 'FILE_REQUIRED', 'A file upload is required.');
    }

    const parsedFields = uploadFieldsSchema.safeParse({
      department: fields?.department,
      classification: fields?.classification,
      title: fields?.title === '' ? undefined : fields?.title,
    });
    if (!parsedFields.success) {
      const msg = parsedFields.error.issues
        .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
        .join('; ');
      throw new DocumentServiceError(400, 'VALIDATION_ERROR', msg);
    }

    const { department, classification: classification_level } = parsedFields.data;
    const filename = sanitizeFilename(file.originalname);
    const ext = path.extname(filename).replace(/^\./, '').toLowerCase() || 'unknown';
    const title = parsedFields.data.title || filename.replace(/\.[^.]+$/, '') || filename;
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');

    // Duplicate sha256 check: 409 if ready/processing; replace if failed.
    const existing = await Document.findOne({ sha256 }).lean();
    if (existing) {
      if (existing.status === 'ready') {
        throw new DocumentServiceError(
          409,
          'DUPLICATE_DOCUMENT',
          `A ready document with the same content already exists (docId: ${existing.docId}).`
        );
      }
      if (existing.status === 'processing') {
        throw new DocumentServiceError(
          409,
          'DOCUMENT_PROCESSING',
          'This document is currently being processed.'
        );
      }
      // Replace previous failed attempt
      await Document.deleteOne({ docId: existing.docId });
    }

    const docId = randomUUID();
    const docRecord = await Document.create({
      docId,
      title,
      filename,
      extension: ext,
      sizeBytes: file.size ?? file.buffer.length,
      sha256,
      department,
      classification_level,
      pageCount: 0,
      chunkCount: 0,
      status: 'processing',
      errorMessage: null,
      uploadedBy: actorId,
    });

    try {
      const parsed = await sidecar.parseFile({
        buffer: file.buffer,
        filename,
        mimeType: file.mimetype || 'application/octet-stream',
      });

      const chunked = await sidecar.chunkPages({
        pages: parsed.pages || [],
      });
      const chunks = chunked.chunks || [];

      if (chunks.length > 0) {
        const provider = getEmbeddingProvider();
        const vectors = await provider.embed(
          chunks.map((c) => c.text),
          { kind: 'document' }
        );
        await qdrantOps.upsertChunks({
          qdrant: options.qdrant,
          collection: getConfig().QDRANT_COLLECTION,
          docId,
          title,
          department,
          classification_level,
          chunks,
          vectors,
        });
      }

      const updated = await Document.findOneAndUpdate(
        { docId },
        {
          $set: {
            filename: sanitizeFilename(parsed.filename || filename),
            extension: String(parsed.extension || ext).toLowerCase(),
            pageCount: parsed.metadata?.pageCount ?? (parsed.pages?.length || 0),
            chunkCount: chunks.length,
            status: 'ready',
            errorMessage: null,
          },
        },
        { returnDocument: 'after', lean: true }
      );

      await audit({
        actorId,
        action: 'document.upload',
        meta: {
          docId,
          title,
          department,
          classification_level,
          chunkCount: chunks.length,
        },
      });

      log.info(
        { docId, department, classification_level, chunkCount: chunks.length },
        'Document ingested'
      );

      return sanitizeDoc(updated);
    } catch (err) {
      const safe = toSafeError(err);
      await Document.findOneAndUpdate(
        { docId: docRecord.docId },
        {
          $set: {
            status: 'failed',
            errorMessage: safe.message,
          },
        }
      );
      log.warn(
        { docId, code: safe.code, statusCode: safe.statusCode },
        'Document ingestion failed'
      );
      throw new DocumentServiceError(safe.statusCode, safe.code, safe.message);
    }
  }

  /**
   * List all documents sorted newest first.
   */
  async function listDocuments() {
    const docs = await Document.find({}).sort({ createdAt: -1 }).lean();
    return docs.map(sanitizeDoc);
  }

  /**
   * Fetch a single document by docId.
   * @param {string} docId
   */
  async function getDocument(docId) {
    const doc = await Document.findOne({ docId }).lean();
    if (!doc) {
      throw new DocumentServiceError(404, 'DOCUMENT_NOT_FOUND', `Document "${docId}" not found.`);
    }
    return sanitizeDoc(doc);
  }

  /**
   * Preview chunks for a document via Qdrant scroll.
   * @param {string} docId
   * @param {Record<string, unknown>} query
   */
  async function getDocumentChunks(docId, query = {}) {
    const parsedQuery = chunksQuerySchema.safeParse(query);
    if (!parsedQuery.success) {
      throw new DocumentServiceError(400, 'VALIDATION_ERROR', 'Invalid page or limit parameter.');
    }
    const doc = await Document.findOne({ docId }).lean();
    if (!doc) {
      throw new DocumentServiceError(404, 'DOCUMENT_NOT_FOUND', `Document "${docId}" not found.`);
    }
    return qdrantOps.scrollByDocId({
      qdrant: options.qdrant,
      collection: getConfig().QDRANT_COLLECTION,
      docId,
      page: parsedQuery.data.page,
      limit: parsedQuery.data.limit,
    });
  }

  /**
   * Update department and/or classification: update Qdrant payload FIRST, then Mongo.
   * Never calls the embedding provider; if Qdrant fails, Mongo is left untouched.
   * @param {string} docId
   * @param {Record<string, unknown>} body
   * @param {{ actorId: string }} context
   */
  async function updateDocument(docId, body, { actorId }) {
    const parsed = patchDocumentSchema.safeParse(body);
    if (!parsed.success) {
      const msg = parsed.error.issues
        .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
        .join('; ');
      throw new DocumentServiceError(400, 'VALIDATION_ERROR', msg);
    }

    const existing = await Document.findOne({ docId }).lean();
    if (!existing) {
      throw new DocumentServiceError(404, 'DOCUMENT_NOT_FOUND', `Document "${docId}" not found.`);
    }

    const payloadUpdate = {};
    if (parsed.data.department !== undefined) {
      payloadUpdate.department = parsed.data.department;
    }
    if (parsed.data.classification !== undefined) {
      payloadUpdate.classification_level = parsed.data.classification;
    }

    // Update Qdrant payload FIRST; if this throws, Mongo remains unchanged.
    await qdrantOps.setPayloadByDocId({
      qdrant: options.qdrant,
      collection: getConfig().QDRANT_COLLECTION,
      docId,
      payload: payloadUpdate,
    });

    const updated = await Document.findOneAndUpdate(
      { docId },
      { $set: payloadUpdate },
      { returnDocument: 'after', lean: true }
    );

    await audit({
      actorId,
      action: 'document.update',
      meta: {
        docId,
        title: updated.title,
        department: updated.department,
        classification_level: updated.classification_level,
      },
    });

    log.info(
      {
        docId,
        department: updated.department,
        classification_level: updated.classification_level,
      },
      'Document metadata updated'
    );

    return sanitizeDoc(updated);
  }

  /**
   * Delete a document: remove Qdrant points FIRST, then Mongo record.
   * @param {string} docId
   * @param {{ actorId: string }} context
   */
  async function deleteDocument(docId, { actorId }) {
    const existing = await Document.findOne({ docId }).lean();
    if (!existing) {
      throw new DocumentServiceError(404, 'DOCUMENT_NOT_FOUND', `Document "${docId}" not found.`);
    }

    // Delete Qdrant points FIRST, then Mongo document.
    await qdrantOps.deleteByDocId({
      qdrant: options.qdrant,
      collection: getConfig().QDRANT_COLLECTION,
      docId,
    });

    await Document.deleteOne({ docId });

    await audit({
      actorId,
      action: 'document.delete',
      meta: {
        docId,
        title: existing.title,
        department: existing.department,
        classification_level: existing.classification_level,
      },
    });

    log.info({ docId }, 'Document deleted');

    return { deleted: true, docId };
  }

  return {
    uploadDocument,
    listDocuments,
    getDocument,
    getDocumentChunks,
    updateDocument,
    deleteDocument,
  };
}
