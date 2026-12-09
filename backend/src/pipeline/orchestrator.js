import { randomUUID } from 'node:crypto';
import { getEnv } from '../config/env.js';
import { logger as defaultLogger } from '../config/logger.js';
import { createEmbeddingProvider } from '../adapters/embedding/index.js';
import { getAdapter as defaultGetAdapter } from '../adapters/llm/registry.js';
import { createDetectionService } from '../services/detection/detectionService.js';
import {
  createDemaskResolver as defaultCreateDemaskResolver,
  getActivePolicy as defaultGetActivePolicy,
} from '../services/policy/index.js';
import { createRetrievalService } from '../services/retrieval/retrievalService.js';
import { routePrompt as defaultRoutePrompt } from '../services/routing/router.js';
import { runWithEscalation as defaultRunWithEscalation } from '../services/routing/escalation.js';
import { createAuditEntry } from '../services/vault/audit.js';
import { initVault } from '../services/vault/index.js';
import { runAuthStage } from './stages/auth.js';
import { runBuildPromptStage } from './stages/buildPrompt.js';
import { runDemaskStage } from './stages/demask.js';
import { runDetectStage } from './stages/detect.js';
import { runGenerateStage } from './stages/generate.js';
import { runIntakeStage } from './stages/intake.js';
import { runMaskStage } from './stages/mask.js';
import { runMaskContextStage } from './stages/maskContext.js';
import { runOutputScanStage } from './stages/outputScan.js';
import { buildTraceSummary, runPersistStage } from './stages/persist.js';
import { runRetrieveStage } from './stages/retrieve.js';
import { runRouteStage } from './stages/route.js';

export const PIPELINE_STAGES = Object.freeze([
  'auth',
  'intake',
  'detect',
  'mask',
  'retrieve',
  'mask_context',
  'route',
  'build_prompt',
  'generate',
  'output_scan',
  'demask',
  'persist',
]);

const STAGE_RUNNERS = {
  auth: runAuthStage,
  intake: runIntakeStage,
  detect: runDetectStage,
  mask: runMaskStage,
  retrieve: runRetrieveStage,
  mask_context: runMaskContextStage,
  route: runRouteStage,
  build_prompt: runBuildPromptStage,
  generate: runGenerateStage,
  output_scan: runOutputScanStage,
  demask: runDemaskStage,
  persist: runPersistStage,
};

function isAbortError(err, signal) {
  return (
    Boolean(signal?.aborted) ||
    err?.name === 'AbortError' ||
    err?.code === 'ABORTED'
  );
}

/**
 * Produce a safe client-facing error object without leaking stack traces or sensitive values.
 * @param {unknown} err
 */
function toSafeError(err) {
  const code = typeof err?.code === 'string' && err.code ? err.code : 'PIPELINE_ERROR';
  const statusCode =
    Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 600
      ? err.statusCode
      : 500;
  const message =
    typeof err?.message === 'string' && err.message && statusCode < 500
      ? err.message
      : statusCode === 502 || statusCode === 504 || code.startsWith('SIDECAR_') || code === 'GENERATION_FAILED' || code === 'CHAT_TIMEOUT'
        ? err.message
        : 'Pipeline stage failed.';
  return { code, statusCode, message };
}

/**
 * Create a pipeline orchestrator with injectable dependencies (for tests and live verification).
 * @param {{
 *   env?: ReturnType<typeof getEnv>,
 *   logger?: import('pino').Logger,
 *   vaultStack?: ReturnType<typeof initVault>,
 *   detection?: ReturnType<typeof createDetectionService>,
 *   embeddingProvider?: import('../adapters/embedding/interface.js').EmbeddingProvider,
 *   retrieval?: ReturnType<typeof createRetrievalService>,
 *   getActivePolicy?: typeof defaultGetActivePolicy,
 *   createDemaskResolver?: typeof defaultCreateDemaskResolver,
 *   routePrompt?: typeof defaultRoutePrompt,
 *   runWithEscalation?: typeof defaultRunWithEscalation,
 *   getAdapter?: typeof defaultGetAdapter,
 *   audit?: typeof createAuditEntry,
 *   TraceModel?: typeof import('../models/trace.js').Trace,
 * }} [overrides]
 */
export function createPipelineOrchestrator(overrides = {}) {
  function resolveDeps() {
    const env = overrides.env || getEnv();
    const logger = overrides.logger || defaultLogger;
    const vaultStack = overrides.vaultStack || initVault();
    const detection = overrides.detection || createDetectionService({ env });
    const embeddingProvider = overrides.embeddingProvider || createEmbeddingProvider(env);
    const retrieval = overrides.retrieval || createRetrievalService({ env, embeddingProvider });
    return {
      env,
      logger,
      vault: vaultStack.vault,
      crypto: vaultStack.crypto,
      maskText: vaultStack.maskText,
      demaskText: vaultStack.demaskText,
      detection,
      embeddingProvider,
      retrieval,
      getActivePolicy: overrides.getActivePolicy || defaultGetActivePolicy,
      createDemaskResolver: overrides.createDemaskResolver || defaultCreateDemaskResolver,
      routePrompt: overrides.routePrompt || defaultRoutePrompt,
      runWithEscalation: overrides.runWithEscalation || defaultRunWithEscalation,
      getAdapter: overrides.getAdapter || defaultGetAdapter,
      audit: overrides.audit || createAuditEntry,
      TraceModel: overrides.TraceModel,
    };
  }

  /**
   * Execute a single stage with timing, error wrapping, and immediate event emission.
   */
  async function executeStage(stageName, ctx, deps, emit) {
    const runner = STAGE_RUNNERS[stageName];
    const start = performance.now();
    try {
      const res = await runner(ctx, deps);
      const durationMs = Math.max(0, Math.round(performance.now() - start));
      const stageResult = {
        stage: stageName,
        status: 'ok',
        input: res?.input ?? null,
        output: res?.output ?? null,
        decisions: res?.decisions ?? null,
        durationMs,
      };
      ctx.stages.push(stageResult);
      if (typeof emit === 'function') {
        emit(stageResult);
      }
      return { ok: true, stageResult };
    } catch (err) {
      const durationMs = Math.max(0, Math.round(performance.now() - start));
      const safe = toSafeError(err);
      const stageResult = {
        stage: stageName,
        status: 'error',
        input: null,
        output: null,
        decisions: { errorCode: safe.code, errorMessage: safe.message },
        durationMs,
      };
      ctx.stages.push(stageResult);
      if (typeof emit === 'function') {
        emit(stageResult);
      }
      return { ok: false, stageResult, err, safe };
    }
  }

  /**
   * Persist trace at the end of a run (ok, error, or aborted).
   * If persist itself fails: log an error (no raw text), set traceSaved: false,
   * and still allow the caller to receive the answer if the run succeeded.
   */
  async function runPersistSafely(ctx, deps, emit) {
    const start = performance.now();
    try {
      const res = await runPersistStage(ctx, deps);
      const durationMs = Math.max(0, Math.round(performance.now() - start));
      const stageResult = {
        stage: 'persist',
        status: 'ok',
        input: res.input,
        output: res.output,
        decisions: res.decisions,
        durationMs,
      };
      ctx.stages.push(stageResult);
      if (typeof emit === 'function') {
        emit(stageResult);
      }
      return true;
    } catch (err) {
      const durationMs = Math.max(0, Math.round(performance.now() - start));
      deps.logger.error(
        {
          traceId: ctx.traceId,
          sessionId: ctx.sessionId,
          status: ctx.status,
          errorCode: err?.code || 'PERSIST_FAILED',
        },
        'Failed to persist trace or audit entry'
      );
      const stageResult = {
        stage: 'persist',
        status: 'error',
        input: { traceId: ctx.traceId, status: ctx.status },
        output: null,
        decisions: { errorCode: 'PERSIST_FAILED', errorMessage: 'Trace persistence failed.' },
        durationMs,
      };
      ctx.stages.push(stageResult);
      if (typeof emit === 'function') {
        emit(stageResult);
      }
      return false;
    }
  }

  /**
   * Run a sequence of stages (all before `persist`), checking AbortSignal before each stage.
   */
  async function executeStagesList(stageNames, ctx, deps, emit) {
    for (const stageName of stageNames) {
      if (ctx.signal?.aborted) {
        ctx.status = 'aborted';
        ctx.error = { code: 'ABORTED', statusCode: 499, message: 'Request aborted by client.' };
        return false;
      }

      const outcome = await executeStage(stageName, ctx, deps, emit);
      if (!outcome.ok) {
        if (isAbortError(outcome.err, ctx.signal)) {
          ctx.status = 'aborted';
          ctx.error = { code: 'ABORTED', statusCode: 499, message: 'Request aborted by client.' };
        } else {
          ctx.status = 'error';
          ctx.error = outcome.safe;
        }
        return false;
      }
    }
    return true;
  }

  /**
   * Run the full 12-stage pipeline.
   * @param {{
   *   user: Record<string, any>,
   *   message: string,
   *   sessionId?: string | null,
   *   attachmentIds?: string[],
   *   compareId?: string | null,
   *   isCompare?: boolean,
   *   options?: { demo?: boolean, stream?: boolean, topK?: number, minScore?: number },
   *   emit?: (stageResult: object) => void,
   *   signal?: AbortSignal,
   * }} params
   */
  async function runPipeline({
    user,
    message,
    sessionId = null,
    attachmentIds = [],
    compareId = null,
    isCompare = false,
    options = {},
    emit,
    signal,
  }) {
    const deps = resolveDeps();
    const policy = await deps.getActivePolicy();
    const ctx = {
      traceId: randomUUID(),
      startedAt: performance.now(),
      user,
      policy,
      env: deps.env,
      message,
      sessionId,
      attachmentIds,
      compareId,
      isCompare,
      options,
      signal,
      stages: [],
      status: 'ok',
      error: null,
    };

    const prePersistStages = PIPELINE_STAGES.slice(0, -1); // stages 1..11
    const succeeded = await executeStagesList(prePersistStages, ctx, deps, emit);

    const traceSaved = await runPersistSafely(ctx, deps, emit);
    const summary = ctx.summary || buildTraceSummary(ctx);

    deps.logger.info(
      {
        traceId: ctx.traceId,
        sessionId: ctx.sessionId,
        userId: String(ctx.user?.id || ''),
        role: ctx.user?.role,
        status: ctx.status,
        tier: summary.tier,
        model: summary.model,
        entityCount: summary.entityCount,
        blockedChunkCount: summary.blockedChunkCount,
        latencyMs: summary.latencyMs,
        traceSaved,
      },
      'Pipeline run completed'
    );

    if (!succeeded) {
      return {
        ok: false,
        status: ctx.status,
        error: ctx.error,
        traceId: ctx.traceId,
        sessionId: ctx.sessionId,
        stages: ctx.stages,
        summary,
        traceSaved,
      };
    }

    return {
      ok: true,
      status: 'ok',
      traceId: ctx.traceId,
      sessionId: ctx.sessionId,
      answer: ctx.finalAnswer,
      stages: ctx.stages,
      summary,
      traceSaved,
      // Useful metadata for compare / callers
      _shared: {
        message: ctx.message,
        sessionId: ctx.sessionId,
        attachments: ctx.attachments,
        detectResult: ctx.detectResult,
        maskedPrompt: ctx.maskedPrompt,
        maskedPromptBranded: ctx.maskedPromptBranded,
        maskedAttachments: ctx.maskedAttachments,
        sharedStages: ctx.stages.slice(0, 4),
      },
      blockedChunks: ctx.blockedChunks || [],
      retrievedChunks: (ctx.retrievedChunks || []).map((c) => ({
        docId: c.docId,
        title: c.title,
        department: c.department,
        classification_level: c.classification_level,
      })),
      demaskCounts: ctx.demaskCounts || { revealed: 0, masked: 0, redacted: 0, unknown: 0 },
    };
  }

  /**
   * Run stages 1 to 4 (auth, intake, detect, mask) once for compare mode, returning the
   * shared state needed to call `runFromRetrieve` per role.
   */
  async function runSharedPrefix({
    user,
    message,
    sessionId = null,
    attachmentIds = [],
    options = {},
    emit,
    signal,
  }) {
    const deps = resolveDeps();
    const policy = await deps.getActivePolicy();
    const ctx = {
      traceId: randomUUID(),
      startedAt: performance.now(),
      user,
      policy,
      env: deps.env,
      message,
      sessionId,
      attachmentIds,
      options,
      signal,
      stages: [],
      status: 'ok',
      error: null,
    };

    const prefixStages = PIPELINE_STAGES.slice(0, 4); // auth, intake, detect, mask
    const succeeded = await executeStagesList(prefixStages, ctx, deps, emit);
    if (!succeeded) {
      return {
        ok: false,
        status: ctx.status,
        error: ctx.error,
        sessionId: ctx.sessionId,
        stages: ctx.stages,
      };
    }

    return {
      ok: true,
      shared: {
        message: ctx.message,
        sessionId: ctx.sessionId,
        attachments: ctx.attachments,
        detectResult: ctx.detectResult,
        maskedPrompt: ctx.maskedPrompt,
        maskedPromptBranded: ctx.maskedPromptBranded,
        maskedAttachments: ctx.maskedAttachments,
        sharedStages: ctx.stages,
      },
    };
  }

  /**
   * Run stages 5 to 12 (`retrieve` through `persist`) for a given role/user using the shared
   * output of stages 1 to 4. Used by POST /api/chat/compare.
   *
   * @param {{
   *   user: { id: string, name?: string, role: string, department: string },
   *   shared: {
   *     message: string,
   *     sessionId: string,
   *     attachments: any[],
   *     detectResult: any,
   *     maskedPrompt: string,
   *     maskedPromptBranded: import('../services/masking/maskedText.js').MaskedText,
   *     maskedAttachments: any[],
   *     sharedStages?: any[],
   *   },
   *   compareId: string,
   *   options?: { demo?: boolean, topK?: number, minScore?: number },
   *   emit?: (stageResult: object) => void,
   *   signal?: AbortSignal,
   * }} params
   */
  async function runFromRetrieve({
    user,
    shared,
    compareId,
    options = {},
    emit,
    signal,
  }) {
    const deps = resolveDeps();
    const policy = await deps.getActivePolicy();
    const ctx = {
      traceId: randomUUID(),
      startedAt: performance.now(),
      user,
      policy,
      env: deps.env,
      message: shared.message,
      sessionId: shared.sessionId,
      attachments: shared.attachments || [],
      detectResult: shared.detectResult,
      maskedPrompt: shared.maskedPrompt,
      maskedPromptBranded: shared.maskedPromptBranded,
      maskedAttachments: shared.maskedAttachments || [],
      compareId,
      isCompare: true,
      options,
      signal,
      stages: Array.isArray(shared.sharedStages) ? [...shared.sharedStages] : [],
      status: 'ok',
      error: null,
    };

    // Populate clearance & scope on the role-specific user object
    await runAuthStage(ctx);

    const suffixStages = PIPELINE_STAGES.slice(4, -1); // retrieve .. demask (stages 5..11)
    const succeeded = await executeStagesList(suffixStages, ctx, deps, emit);

    const traceSaved = await runPersistSafely(ctx, deps, emit);
    const summary = ctx.summary || buildTraceSummary(ctx);

    if (!succeeded) {
      return {
        ok: false,
        status: ctx.status,
        error: ctx.error,
        role: ctx.user.role,
        department: ctx.user.department,
        traceId: ctx.traceId,
        sessionId: ctx.sessionId,
        stages: ctx.stages,
        summary,
        traceSaved,
      };
    }

    return {
      ok: true,
      status: 'ok',
      role: ctx.user.role,
      department: ctx.user.department,
      traceId: ctx.traceId,
      sessionId: ctx.sessionId,
      answer: ctx.finalAnswer,
      stages: ctx.stages,
      summary,
      traceSaved,
      blockedChunks: ctx.blockedChunks || [],
      retrieved: (ctx.retrievedChunks || []).map((c) => ({
        title: c.title,
        department: c.department,
        classification_level: c.classification_level,
      })),
      counts: {
        revealed: ctx.demaskCounts?.revealed ?? 0,
        masked: ctx.demaskCounts?.masked ?? 0,
        redacted: ctx.demaskCounts?.redacted ?? 0,
      },
    };
  }

  return {
    runPipeline,
    runSharedPrefix,
    runFromRetrieve,
  };
}

const defaultOrchestrator = createPipelineOrchestrator();

export const runPipeline = defaultOrchestrator.runPipeline;
export const runSharedPrefix = defaultOrchestrator.runSharedPrefix;
export const runFromRetrieve = defaultOrchestrator.runFromRetrieve;
