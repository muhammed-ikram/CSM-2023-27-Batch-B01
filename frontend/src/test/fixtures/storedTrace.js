import { RECORDED_RESULT_EVENT, RECORDED_STAGE_EVENTS, SAMPLE_PROMPT } from './streamEvents';

/**
 * Realistic stored trace fixture matching GET /api/traces/:id response shape.
 * Live-only fields (detect.output.originalPrompt, generate.output.maskedAnswer, demask.output.answer)
 * are stripped from stages, matching backend/src/services/trace/sanitizer.js.
 */
export const STORED_TRACE_FIXTURE = {
  traceId: RECORDED_RESULT_EVENT.traceId,
  userId: 'u-emp-eng',
  role: 'employee',
  department: 'Engineering',
  sessionId: RECORDED_RESULT_EVENT.sessionId,
  compareId: null,
  createdAt: '2026-12-10T10:00:00.000Z',
  status: 'ok',
  originalPrompt: SAMPLE_PROMPT,
  maskedPromptPreview: 'Please verify Aadhaar <AADHAAR_1> for <PERSON_1> on <PROJECT_CODE_1>.',
  stages: RECORDED_STAGE_EVENTS.map((s) => {
    const out = { ...(s.output || {}) };
    if (s.stage === 'detect') delete out.originalPrompt;
    if (s.stage === 'generate') delete out.maskedAnswer;
    if (s.stage === 'demask') delete out.answer;
    return { ...s, output: out };
  }),
  maskedResponse: 'Verified request for <PERSON_1> (<AADHAAR_1>) on <PROJECT_CODE_1>.',
  answer: RECORDED_RESULT_EVENT.answer,
  demask: {
    role: 'employee',
    revealed: ['<PERSON_1>', '<AADHAAR_1>', '<PROJECT_CODE_1>'],
    masked: [],
    redacted: [],
    unknown: [],
  },
  vaultExpired: false,
  summary: RECORDED_RESULT_EVENT.summary,
  traceSaved: true,
};
