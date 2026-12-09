/**
 * Strict per-stage allowlist sanitizer for trace persistence.
 *
 * SECURITY INVARIANT: Any field not explicitly allowlisted for a stage is dropped.
 * Raw fields that must NEVER be persisted: originalPrompt, beforeText, answer (de-masked),
 * raw chunk text, decrypted vault values, keys, or tokens.
 */

function pick(obj, keys) {
  if (!obj || typeof obj !== 'object') return null;
  const out = {};
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined) {
      out[k] = obj[k];
    }
  }
  return out;
}

function sanitizeArray(arr, mapFn) {
  if (!Array.isArray(arr)) return [];
  return arr.map(mapFn);
}

const STAGE_OUTPUT_SANITIZERS = {
  auth: (out) => pick(out, ['userId', 'name', 'role', 'department', 'clearance', 'scope']),

  intake: (out) => {
    const base = pick(out, ['messageChars', 'warnings']);
    if (!base) return null;
    base.attachments = sanitizeArray(out.attachments, (a) =>
      pick(a, ['attachmentId', 'filename', 'chars', 'truncated'])
    );
    return base;
  },

  // Explicitly drops `originalPrompt` and any entity `text`
  detect: (out) => {
    const base = pick(out, ['dictionaryTermsUsed', 'mode']);
    if (!base) return null;
    base.entities = sanitizeArray(out.entities, (e) =>
      pick(e, ['type', 'start', 'end', 'detector', 'confidence', 'source'])
    );
    return base;
  },

  mask: (out) => {
    const base = pick(out, ['maskedPrompt']);
    if (!base) return null;
    base.attachments = sanitizeArray(out.attachments, (a) =>
      pick(a, ['attachmentId', 'filename', 'maskedText'])
    );
    base.placeholders = sanitizeArray(out.placeholders, (p) =>
      pick(p, ['placeholder', 'type', 'origin'])
    );
    base.droppedEntities = sanitizeArray(out.droppedEntities, (d) =>
      pick(d, ['type', 'start', 'end', 'reason'])
    );
    return base;
  },

  // Explicitly drops any chunk `text`
  retrieve: (out) => {
    const base = {};
    if (out.embedding && typeof out.embedding === 'object') {
      base.embedding = pick(out.embedding, ['provider', 'model', 'dim', 'queryMasked']);
    }
    if (out.filter && typeof out.filter === 'object') {
      base.filter = pick(out.filter, ['maxClassification', 'departments']);
    }
    base.chunks = sanitizeArray(out.chunks, (c) =>
      pick(c, ['docId', 'title', 'page', 'heading', 'department', 'classification_level', 'score'])
    );
    if (Array.isArray(out.blockedChunks)) {
      base.blockedChunks = sanitizeArray(out.blockedChunks, (b) =>
        pick(b, ['docId', 'title', 'department', 'classification_level', 'score', 'reason'])
      );
    }
    return base;
  },

  // Explicitly drops `beforeText` (live-only for admin demo mode)
  mask_context: (out) => {
    const base = pick(out, ['contextTokens']);
    if (!base) return null;
    base.chunks = sanitizeArray(out.chunks, (c) =>
      pick(c, ['docId', 'title', 'maskedText', 'entityCount'])
    );
    base.trimmed = sanitizeArray(out.trimmed, (t) =>
      pick(t, ['docId', 'title', 'page', 'score', 'reason'])
    );
    return base;
  },

  route: (out) =>
    pick(out, [
      'tier',
      'taskType',
      'complexity',
      'sensitivity',
      'selfHosted',
      'classifierUsed',
      'reasons',
      'maxOutputTokens',
    ]),

  build_prompt: (out) => {
    const base = pick(out, ['contextTokens']);
    if (!base) return null;
    base.messages = sanitizeArray(out.messages, (m) => pick(m, ['role', 'content']));
    return base;
  },

  // Explicitly drops `maskedAnswer` (raw pre-output_scan text; safe post-scan text is saved in trace.maskedResponse)
  generate: (out) => {
    const base = pick(out, [
      'tier',
      'model',
      'provider',
      'selfHosted',
      'tokensIn',
      'tokensOut',
      'latencyMs',
      'cost',
      'baselineCost',
      'savings',
      'escalated',
    ]);
    if (!base) return null;
    base.attempts = sanitizeArray(out.attempts, (a) =>
      pick(a, ['tier', 'status', 'reason', 'tokensIn', 'tokensOut'])
    );
    return base;
  },

  output_scan: (out) => {
    const base = pick(out, ['counts']);
    if (!base) return null;
    base.findings = sanitizeArray(out.findings, (f) => pick(f, ['type', 'action']));
    return base;
  },

  // Explicitly drops `answer` (de-masked live-only text)
  demask: (out) => pick(out, ['role', 'revealed', 'masked', 'redacted', 'unknown']),

  persist: (out) => pick(out, ['traceId']),
};

const STAGE_INPUT_ALLOWLIST = {
  auth: ['userId'],
  intake: ['sessionId', 'attachmentCount'],
  detect: ['messageChars', 'attachmentCount'],
  mask: ['entityCount', 'sessionId'],
  retrieve: ['queryMasked', 'topK', 'shadowEnabled'],
  mask_context: ['chunkCount', 'contextMaxTokens'],
  route: ['attachmentCount', 'chunkCount', 'entityCount'],
  build_prompt: ['chunkCount', 'attachmentCount'],
  generate: ['tier', 'maxTokens', 'forced'],
  output_scan: ['answerChars'],
  demask: ['role', 'sessionId'],
  persist: ['traceId', 'status'],
};

const STAGE_DECISIONS_ALLOWLIST = [
  'tier',
  'forced',
  'escalated',
  'reason',
  'reasons',
  'trimmedCount',
  'blockedCount',
  'remaskedCount',
  'redactedCount',
  'unverifiedCount',
  'errorCode',
  'errorMessage',
];

/**
 * Sanitize a StageResult using a strict per-stage allowlist so raw sensitive text
 * can never be persisted to MongoDB by accident.
 *
 * @param {{ stage: string, status: 'ok' | 'error' | 'skipped', input?: any, output?: any, decisions?: any, durationMs: number }} stageResult
 */
export function toPersistable(stageResult) {
  if (!stageResult || typeof stageResult !== 'object') {
    return null;
  }

  const stage = String(stageResult.stage || '');
  const status = ['ok', 'error', 'skipped'].includes(stageResult.status)
    ? stageResult.status
    : 'error';
  const durationMs = Number.isFinite(stageResult.durationMs) ? stageResult.durationMs : 0;

  const inputKeys = STAGE_INPUT_ALLOWLIST[stage] || [];
  const input = stageResult.input ? pick(stageResult.input, inputKeys) : null;

  const outputSanitizer = STAGE_OUTPUT_SANITIZERS[stage];
  const output =
    stageResult.output && outputSanitizer ? outputSanitizer(stageResult.output) : null;

  let decisions = null;
  if (stageResult.decisions && typeof stageResult.decisions === 'object') {
    decisions = pick(stageResult.decisions, STAGE_DECISIONS_ALLOWLIST);
  }

  return {
    stage,
    status,
    input,
    output,
    decisions,
    durationMs,
  };
}
