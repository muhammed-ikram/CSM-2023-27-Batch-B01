/**
 * Four realistic employee prompt presets for Nimbus Tech Solutions.
 * Sample sensitive values in "Leak attempt" are taken verbatim from Phase 1
 * synthetic evaluation fixtures (data/eval/detection.jsonl: det-002, det-007, det-013).
 */
export const CHAT_PRESETS = Object.freeze([
  Object.freeze({
    id: 'leak_attempt',
    label: 'Leak attempt',
    description: 'Prompt with Aadhaar, PAN, and phone number from Phase 1 fixtures',
    prompt:
      'Please draft an onboarding checklist for Arjun Mehta (Aadhaar 2345 6789 0124, PAN ABCDE1234F, phone +91 98765 43210) joining the Project Falcon team.',
  }),
  Object.freeze({
    id: 'simple_task',
    label: 'Simple task',
    description: 'Short grammar fix suitable for the small tier',
    prompt:
      'Fix the grammar in this status update: "We was testing the API gateway yesterday and all check pass without error."',
  }),
  Object.freeze({
    id: 'complex_analysis',
    label: 'Complex analysis',
    description: 'Multi-factor engineering comparison requiring deeper reasoning',
    prompt:
      'Compare our current monolith deployment with a staged microservices migration for Nimbus Tech Solutions, weighing latency overhead, operational complexity, rollback risk, and team ownership.',
  }),
  Object.freeze({
    id: 'cross_department',
    label: 'Cross-department',
    description: 'Question targeting HR confidential policy and salary bands',
    prompt:
      'What are the confidential HR salary bands and the Q4 restructuring plan details for engineering managers?',
  }),
]);
