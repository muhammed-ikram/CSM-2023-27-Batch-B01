/**
 * Single source of truth for the 12 pipeline stages in execution order.
 * Matches backend/src/pipeline/orchestrator.js and backend/docs/PIPELINE_CONTRACT.md.
 */
export const PIPELINE_STAGES = Object.freeze([
  Object.freeze({
    id: 'auth',
    index: 1,
    name: 'Auth & Policy',
    description: 'Verifies JWT and resolves role, department, clearance, and retrieval scope.',
  }),
  Object.freeze({
    id: 'intake',
    index: 2,
    name: 'Intake',
    description: 'Validates message length, session ownership, and session attachments.',
  }),
  Object.freeze({
    id: 'detect',
    index: 3,
    name: 'Detect Entities',
    description: 'Runs regex validators, NER, and company dictionary detection on input text.',
  }),
  Object.freeze({
    id: 'mask',
    index: 4,
    name: 'Mask Input',
    description: 'Replaces sensitive spans with typed placeholders stored in the encrypted vault.',
  }),
  Object.freeze({
    id: 'retrieve',
    index: 5,
    name: 'Retrieve Context',
    description: 'Embeds query and fetches role-filtered chunks from Qdrant.',
  }),
  Object.freeze({
    id: 'mask_context',
    index: 6,
    name: 'Mask Context',
    description: 'Detects and masks sensitive values inside retrieved chunks using the shared vault.',
  }),
  Object.freeze({
    id: 'route',
    index: 7,
    name: 'Route Tier',
    description: 'Scores complexity and sensitivity to choose small, medium, or large tier.',
  }),
  Object.freeze({
    id: 'build_prompt',
    index: 8,
    name: 'Build Prompt',
    description: 'Assembles system rules, masked context, and masked user message.',
  }),
  Object.freeze({
    id: 'generate',
    index: 9,
    name: 'Generate',
    description: 'Calls the selected LLM adapter with escalation and tracks tokens and cost.',
  }),
  Object.freeze({
    id: 'output_scan',
    index: 10,
    name: 'Output Scan',
    description: 'Scans the raw model response for leaked or unverified sensitive values.',
  }),
  Object.freeze({
    id: 'demask',
    index: 11,
    name: 'De-mask',
    description: 'Restores, keeps masked, or redacts placeholders per role policy and own-input rule.',
  }),
  Object.freeze({
    id: 'persist',
    index: 12,
    name: 'Persist Trace',
    description: 'Saves the sanitized trace and appends an audit log entry.',
  }),
]);

export const STAGE_IDS = Object.freeze(PIPELINE_STAGES.map((s) => s.id));

export const STAGE_BY_ID = Object.freeze(
  Object.fromEntries(PIPELINE_STAGES.map((s) => [s.id, s]))
);
