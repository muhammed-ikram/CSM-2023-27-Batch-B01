import { PIPELINE_STAGES } from '../config/stages';

/**
 * Convert a stored trace returned by GET /api/traces/:id into the shared Run shape
 * consumed by PipelinePanel and its stage cards.
 *
 * Fields not persisted in MongoDB stages (e.g. detect.output.originalPrompt,
 * mask_context.output.chunks[].beforeText, generate.output.maskedAnswer, demask.output.answer)
 * are preserved as absent where unstored and bridged from top-level trace fields where available.
 *
 * @param {Record<string, any>} trace
 */
export function traceToRun(trace) {
  if (!trace || typeof trace !== 'object') {
    return null;
  }

  const storedByStage = new Map();
  if (Array.isArray(trace.stages)) {
    for (const s of trace.stages) {
      if (s && typeof s.stage === 'string') {
        storedByStage.set(s.stage, s);
      }
    }
  }

  const stages = PIPELINE_STAGES.map((def) => {
    const stored = storedByStage.get(def.id);
    if (!stored) {
      // Persist stage itself is saved in MongoDB, though in some traces it may be absent
      if (def.id === 'persist' && trace.traceId) {
        return {
          stage: 'persist',
          status: trace.traceSaved === false ? 'error' : 'ok',
          input: { traceId: trace.traceId, status: trace.status || 'ok' },
          output: { traceId: trace.traceId },
          decisions: null,
          durationMs: null,
        };
      }
      return {
        stage: def.id,
        status: 'pending',
        input: null,
        output: null,
        decisions: null,
        durationMs: null,
      };
    }

    return {
      stage: def.id,
      status: stored.status || 'ok',
      input: stored.input ?? null,
      output: stored.output ?? null,
      decisions: stored.decisions ?? null,
      durationMs: typeof stored.durationMs === 'number' ? stored.durationMs : null,
    };
  });

  return {
    id: trace.traceId || null,
    prompt: typeof trace.originalPrompt === 'string' ? trace.originalPrompt : '',
    maskedPromptPreview: trace.maskedPromptPreview || '',
    maskedResponse: typeof trace.maskedResponse === 'string' ? trace.maskedResponse : null,
    viewerDemask: trace.demask || null,
    vaultExpired: Boolean(trace.vaultExpired),
    demoMode: false,
    isReplay: true,
    createdAt: trace.createdAt || null,
    role: trace.role || null,
    department: trace.department || null,
    status: trace.status === 'error' ? 'error' : trace.status === 'aborted' ? 'aborted' : 'ok',
    stages,
    result: {
      traceId: trace.traceId,
      sessionId: trace.sessionId,
      answer: typeof trace.answer === 'string' ? trace.answer : null,
      summary: trace.summary || null,
      traceSaved: trace.traceSaved !== false,
    },
    error:
      trace.status === 'error'
        ? { code: 'TRACE_ERROR', message: 'This recorded run ended with an error.' }
        : null,
  };
}
