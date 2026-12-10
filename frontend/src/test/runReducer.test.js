import { describe, expect, it } from 'vitest';
import { STAGE_IDS } from '../config/stages';
import { createInitialRun, runReducer } from '../state/runReducer';
import { RECORDED_RESULT_EVENT, RECORDED_STAGE_EVENTS, SAMPLE_PROMPT } from './fixtures/streamEvents';

describe('runReducer', () => {
  it('initializes all 12 stages in exact contract order as pending', () => {
    const run = createInitialRun();
    expect(run.stages.map((s) => s.stage)).toEqual(STAGE_IDS);
    expect(run.stages.every((s) => s.status === 'pending')).toBe(true);
  });

  it('transitions stages in order from start through result', () => {
    let state = runReducer(createInitialRun(), {
      type: 'start',
      id: 'run-1',
      prompt: SAMPLE_PROMPT,
    });
    expect(state.status).toBe('running');
    expect(state.stages[0].status).toBe('running');
    expect(state.stages[1].status).toBe('pending');

    for (const ev of RECORDED_STAGE_EVENTS) {
      state = runReducer(state, { type: 'stage', payload: ev });
    }

    state = runReducer(state, { type: 'result', payload: RECORDED_RESULT_EVENT });
    expect(state.status).toBe('ok');
    expect(state.result).toEqual(RECORDED_RESULT_EVENT);
    expect(state.stages.map((s) => s.stage)).toEqual(STAGE_IDS);
    expect(state.stages.every((s) => s.status === 'ok')).toBe(true);
    expect(state.stages[2].durationMs).toBe(18);
  });

  it('marks running stage as error on pipeline error event', () => {
    let state = runReducer(createInitialRun(), { type: 'start', prompt: 'hi' });
    state = runReducer(state, { type: 'stage', payload: RECORDED_STAGE_EVENTS[0] });
    state = runReducer(state, { type: 'stage', payload: RECORDED_STAGE_EVENTS[1] });
    // Stage index 2 (detect) is now running
    expect(state.stages[2].status).toBe('running');

    state = runReducer(state, {
      type: 'error',
      payload: { code: 'SIDECAR_UNREACHABLE', message: 'Sidecar down' },
    });

    expect(state.status).toBe('error');
    expect(state.stages[2].status).toBe('error');
    expect(state.error).toEqual({ code: 'SIDECAR_UNREACHABLE', message: 'Sidecar down' });
  });

  it('handles abort cleanly without leaving stages stuck in running', () => {
    let state = runReducer(createInitialRun(), { type: 'start', prompt: 'hi' });
    state = runReducer(state, { type: 'stage', payload: RECORDED_STAGE_EVENTS[0] });
    expect(state.stages[1].status).toBe('running');

    state = runReducer(state, { type: 'abort' });
    expect(state.status).toBe('aborted');
    expect(state.stages.some((s) => s.status === 'running')).toBe(false);
    expect(state.error?.code).toBe('ABORTED');
  });
});
