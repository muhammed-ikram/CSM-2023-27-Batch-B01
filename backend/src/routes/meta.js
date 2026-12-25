import express from 'express';
import { getEnv } from '../config/env.js';
import {
  resolveSmallTierProvider,
  resolveTierModel,
} from '../adapters/llm/registry.js';

const TIERS = Object.freeze(['small', 'medium', 'large']);

/**
 * Supported upload extensions matching sidecar/app/parsers/parse.py SUPPORTED_EXTENSIONS.
 */
export const ALLOWED_UPLOAD_EXTENSIONS = Object.freeze([
  'pdf',
  'docx',
  'pptx',
  'xlsx',
  'csv',
  'txt',
  'md',
  'json',
  'html',
  'htm',
]);

/**
 * Resolve safe, non-secret metadata for a single tier.
 * @param {'small' | 'medium' | 'large'} tier
 * @param {ReturnType<typeof getEnv>} env
 */
function describeTier(tier, env) {
  if (env.LLM_MODE === 'mock') {
    return {
      tier,
      provider: 'mock',
      model: `mock-${tier}`,
      selfHosted: tier === 'small',
    };
  }

  const model = resolveTierModel(tier, env);
  if (tier === 'small') {
    const provider = resolveSmallTierProvider(env);
    return {
      tier,
      provider,
      model: provider === 'mock' ? 'mock-small' : model,
      selfHosted: provider === 'hfspace' || provider === 'mock',
    };
  }

  return {
    tier,
    provider: 'gemini',
    model,
    selfHosted: false,
  };
}

/**
 * Create GET /api/meta router (authenticated, any role).
 * Returns non-secret runtime metadata for the UI.
 * @param {{ authenticate: import('express').RequestHandler, env?: ReturnType<typeof getEnv> }} options
 */
export function createMetaRouter(options) {
  const env = options.env || getEnv();
  const { authenticate } = options;
  const router = express.Router();

  router.get('/', authenticate, (_req, res) => {
    const embeddingProvider = env.EMBEDDING_PROVIDER;
    const embeddingModel =
      embeddingProvider === 'gemini' ? env.EMBEDDING_MODEL : 'mock';

    return res.status(200).json({
      llmMode: env.LLM_MODE,
      embedding: {
        provider: embeddingProvider,
        model: embeddingModel,
        dim: env.EMBEDDING_DIM,
      },
      tiers: TIERS.map((tier) => describeTier(tier, env)),
      limits: {
        maxMessageChars: env.CHAT_MAX_MESSAGE_CHARS,
        maxAttachments: env.ATTACHMENT_MAX_PER_REQUEST,
        maxAttachmentChars: env.ATTACHMENT_MAX_CHARS,
        maxUploadMb: env.MAX_UPLOAD_MB,
        allowedExtensions: [...ALLOWED_UPLOAD_EXTENSIONS],
        exportMaxRows: env.EXPORT_MAX_ROWS,
      },
      features: {
        vaultAdminRevealEnabled: Boolean(env.VAULT_ADMIN_REVEAL_ENABLED),
      },
    });
  });

  return router;
}
