import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const booleanString = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    const normalized = val.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
    return val;
  })
  .pipe(z.boolean());

const optionalEmpty = (schema) =>
  z.preprocess((v) => (v === '' || v === undefined ? undefined : v), schema);

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
    MONGODB_URI: z.string().optional().default(''),
    JWT_SECRET: z.string().optional().default(''),
    JWT_EXPIRES_IN: optionalEmpty(z.string().trim().min(1).default('8h')),
    BCRYPT_ROUNDS: optionalEmpty(z.coerce.number().int().min(4).max(15).default(12)),
    LOGIN_RATE_LIMIT_MAX: optionalEmpty(z.coerce.number().int().min(1).max(1000).default(10)),
    LOGIN_RATE_LIMIT_WINDOW_MINUTES: optionalEmpty(z.coerce.number().positive().max(1440).default(15)),
    POLICY_CACHE_TTL_SECONDS: optionalEmpty(z.coerce.number().positive().max(3600).default(30)),
    SEED_PASSWORD: z.string().optional().default(''),
    ALLOW_SEED: optionalEmpty(booleanString.default(false)),
    VAULT_MASTER_KEY: z.string().optional().default(''),
    VAULT_TTL_HOURS: optionalEmpty(z.coerce.number().positive().max(8760).default(24)),
    GEMINI_API_KEY: z.string().optional().default(''),
    QDRANT_URL: z.string().optional().default(''),
    QDRANT_API_KEY: z.string().optional().default(''),
    QDRANT_COLLECTION: optionalEmpty(z.string().trim().min(1).default('company_docs')),
    SIDECAR_URL: z.string().url().default('http://127.0.0.1:8000'),
    SIDECAR_API_KEY: z.string().optional().default(''),
    EMBEDDING_PROVIDER: optionalEmpty(z.enum(['mock', 'gemini']).default('mock')),
    EMBEDDING_MODEL: optionalEmpty(z.string().trim().min(1).default('gemini-embedding-001')),
    EMBEDDING_DIM: optionalEmpty(z.coerce.number().int().min(1).max(4096).default(768)),
    EMBED_BATCH_SIZE: optionalEmpty(z.coerce.number().int().min(1).max(250).default(50)),
    MAX_UPLOAD_MB: optionalEmpty(z.coerce.number().positive().max(100).default(15)),
    HF_SPACE_URL: z.string().optional().default(''),
    HF_SPACE_TOKEN: z.string().optional().default(''),
    HF_SPACE_TIMEOUT_MS: optionalEmpty(z.coerce.number().int().min(1000).max(600000).default(120000)),
    HF_TOKEN: z.string().optional().default(''),
    OPENAI_API_KEY: z.string().optional().default(''),
    LLM_MODE: z.enum(['mock', 'live']).default('mock'),
    SMALL_TIER_PROVIDER: optionalEmpty(z.enum(['hfspace', 'gemini', 'mock']).optional()),
    ADAPTER_TIMEOUT_MS: optionalEmpty(z.coerce.number().int().min(1000).max(300000).default(60000)),
    ADAPTER_MAX_RETRIES: optionalEmpty(z.coerce.number().int().min(0).max(5).default(2)),
    CHAT_MAX_MESSAGE_CHARS: optionalEmpty(z.coerce.number().int().min(100).max(100000).default(8000)),
    CHAT_MAX_OUTPUT_TOKENS: optionalEmpty(z.coerce.number().int().min(16).max(8192).default(800)),
    CHAT_TIMEOUT_MS: optionalEmpty(z.coerce.number().int().min(1000).max(600000).default(180000)),
    CHAT_RATE_LIMIT_MAX: optionalEmpty(z.coerce.number().int().min(1).max(1000).default(30)),
    CHAT_RATE_LIMIT_WINDOW_MINUTES: optionalEmpty(z.coerce.number().positive().max(1440).default(10)),
    CONTEXT_MAX_TOKENS: optionalEmpty(z.coerce.number().int().min(100).max(32000).default(3000)),
    ATTACHMENT_MAX_CHARS: optionalEmpty(z.coerce.number().int().min(100).max(200000).default(20000)),
    ATTACHMENT_MAX_PER_REQUEST: optionalEmpty(z.coerce.number().int().min(1).max(20).default(3)),
    ATTACHMENT_TTL_HOURS: optionalEmpty(z.coerce.number().positive().max(8760).default(24)),
    DETECT_SEGMENT_CHARS: optionalEmpty(z.coerce.number().int().min(500).max(49000).default(45000)),
    TRACE_RETENTION_DAYS: optionalEmpty(z.coerce.number().int().min(1).max(3650).default(30)),
    EXPORT_MAX_ROWS: optionalEmpty(z.coerce.number().int().min(1).max(100000).default(5000)),
    VAULT_ADMIN_REVEAL_ENABLED: optionalEmpty(booleanString.optional()),
    REDTEAM_DATA_DIR: optionalEmpty(z.string().trim().min(1).default('../data')),
    EMBED_QUERY_MASKED: booleanString.default(true),
    SHADOW_RETRIEVAL: booleanString.default(true),
    MODEL_SMALL: z.string().optional().default(''),
    MODEL_MEDIUM: z.string().optional().default(''),
    MODEL_LARGE: z.string().optional().default(''),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
  })
  .superRefine((data, ctx) => {
    const origins = data.CLIENT_ORIGIN.split(',')
      .map((o) => o.trim())
      .filter(Boolean);

    if (data.EMBEDDING_PROVIDER === 'gemini' && !data.GEMINI_API_KEY.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['GEMINI_API_KEY'],
        message: 'GEMINI_API_KEY is required when EMBEDDING_PROVIDER is set to "gemini".',
      });
    }

    if (data.NODE_ENV === 'production') {
      if (origins.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CLIENT_ORIGIN'],
          message: 'CLIENT_ORIGIN is required in production.',
        });
      }
      if (origins.some((o) => o === '*')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CLIENT_ORIGIN'],
          message: 'Wildcard (*) is not allowed in CLIENT_ORIGIN in production.',
        });
      }
      if (!data.MONGODB_URI) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['MONGODB_URI'],
          message: 'MONGODB_URI is required in production.',
        });
      }
      if (data.JWT_SECRET.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_SECRET'],
          message: 'JWT_SECRET must be at least 32 characters in production.',
        });
      }
      if (!data.VAULT_MASTER_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['VAULT_MASTER_KEY'],
          message: 'VAULT_MASTER_KEY is required in production.',
        });
      }
    }
  });

/**
 * Load backend/.env in development only, then validate and parse environment variables.
 * @param {NodeJS.ProcessEnv} [rawEnv]
 */
export function loadEnv(rawEnv = process.env) {
  const isVitest = Boolean(rawEnv.VITEST);
  const nodeEnv = rawEnv.NODE_ENV || (isVitest ? 'test' : 'development');
  if (nodeEnv === 'development' && rawEnv === process.env) {
    const envPath = fileURLToPath(new URL('../../.env', import.meta.url));
    dotenv.config({ path: envPath });
  }

  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  const data = parsed.data;
  const defaultLogLevel =
    data.NODE_ENV === 'production' ? 'info' : data.NODE_ENV === 'test' ? 'silent' : 'debug';

  return {
    ...data,
    VAULT_ADMIN_REVEAL_ENABLED:
      data.VAULT_ADMIN_REVEAL_ENABLED ?? (data.NODE_ENV !== 'production'),
    LOG_LEVEL: data.LOG_LEVEL ?? defaultLogLevel,
    ALLOWED_ORIGINS: data.CLIENT_ORIGIN.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    isProduction: data.NODE_ENV === 'production',
    isDevelopment: data.NODE_ENV === 'development',
    isTest: data.NODE_ENV === 'test',
  };
}

let cachedEnv;

/**
 * Get the validated environment configuration (cached after first load).
 */
export function getEnv() {
  if (!cachedEnv) {
    cachedEnv = loadEnv();
  }
  return cachedEnv;
}
