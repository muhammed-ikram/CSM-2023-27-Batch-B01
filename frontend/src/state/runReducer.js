import { PIPELINE_STAGES, STAGE_IDS } from '../config/stages';

/**
 * Create the initial pending stage entries for all 12 pipeline stages in order.
 */
export function createInitialStages() {
  return PIPELINE_STAGES.map((def) => ({
    stage: def.id,
    status: 'pending',
    input: null,
    output: null,
    decisions: null,
    durationMs: null,
  }));
}

/**
 * Create a fresh run object.
 * @param {{ id?: string, prompt?: string, demoMode?: boolean }} [params]
 */
export function createInitialRun({ id = null, prompt = '', demoMode = false } = {}) {
  return {
    id,
    prompt,
    demoMode: Boolean(demoMode),
    status: 'idle', // 'idle' | 'running' | 'ok' | 'error' | 'aborted'
    stages: createInitialStages(),
    result: null,
    error: null,
  };
}

function advanceNextRunning(stages, completedStageId) {
  const idx = STAGE_IDS.indexOf(completedStageId);
  if (idx === -1 || idx + 1 >= stages.length) return stages;
  const next = stages[idx + 1];
  if (!next || next.status !== 'pending') return stages;
  return stages.map((s, i) => (i === idx + 1 ? { ...s, status: 'running' } : s));
}

/**
 * Pure reducer turning pipeline lifecycle events into a Run object.
 * Actions:
 * - { type: 'start', id?, prompt?, demoMode? }
 * - { type: 'stage', payload: StageResult }
 * - { type: 'result', payload: { traceId, sessionId, answer, summary, traceSaved } }
 * - { type: 'error', payload: { code?, message? } }
 * - { type: 'abort' }
 *
 * @param {ReturnType<typeof createInitialRun>} state
 * @param {{ type: string, [key: string]: any }} action
 */
export function runReducer(state, action) {
  switch (action.type) {
    case 'start': {
      const stages = createInitialStages();
      if (stages.length > 0) {
        stages[0] = { ...stages[0], status: 'running' };
      }
      return {
        id: action.id ?? state.id,
        prompt: action.prompt ?? '',
        demoMode: Boolean(action.demoMode),
        status: 'running',
        stages,
        result: null,
        error: null,
      };
    }

    case 'stage': {
      const payload = action.payload;
      if (!payload || typeof payload.stage !== 'string') {
        return state;
      }
      const stageStatus =
        payload.status === 'ok' || payload.status === 'error' || payload.status === 'skipped'
          ? payload.status
          : 'ok';

      let updatedStages = state.stages.map((entry) => {
        if (entry.stage !== payload.stage) return entry;
        return {
          ...entry,
          status: stageStatus,
          input: payload.input ?? null,
          output: payload.output ?? null,
          decisions: payload.decisions ?? null,
          durationMs: typeof payload.durationMs === 'number' ? payload.durationMs : entry.durationMs,
        };
      });

      if (stageStatus === 'ok' || stageStatus === 'skipped') {
        updatedStages = advanceNextRunning(updatedStages, payload.stage);
      } else if (stageStatus === 'error') {
        // Any still-running stage should revert to pending on failure
        updatedStages = updatedStages.map((s) =>
          s.status === 'running' ? { ...s, status: 'pending' } : s
        );
      }

      return {
        ...state,
        stages: updatedStages,
      };
    }

    case 'result': {
      const cleanedStages = state.stages.map((s) =>
        s.status === 'running' ? { ...s, status: 'pending' } : s
      );
      return {
        ...state,
        status: 'ok',
        stages: cleanedStages,
        result: action.payload ?? null,
        error: null,
      };
    }

    case 'error': {
      const cleanedStages = state.stages.map((s) =>
        s.status === 'running' ? { ...s, status: 'error' } : s
      );
      const errObj = action.payload || {};
      return {
        ...state,
        status: 'error',
        stages: cleanedStages,
        error: {
          code: errObj.code || 'PIPELINE_ERROR',
          message: errObj.message || 'The request failed. Please try again.',
        },
      };
    }

    case 'abort': {
      const cleanedStages = state.stages.map((s) =>
        s.status === 'running' ? { ...s, status: 'pending' } : s
      );
      return {
        ...state,
        status: 'aborted',
        stages: cleanedStages,
        error: {
          code: 'ABORTED',
          message: 'Run stopped by user.',
        },
      };
    }

    default:
      return state;
  }
}
