/**
 * @typedef {Object} LlmMessage
 * @property {'system' | 'user' | 'assistant'} role
 * @property {string} content
 */

/**
 * @typedef {Object} LlmGenerateInput
 * @property {LlmMessage[]} messages
 * @property {number} [maxTokens]
 */

/**
 * @typedef {Object} LlmGenerateOutput
 * @property {string} text
 * @property {number} tokensIn
 * @property {number} tokensOut
 * @property {number} latencyMs
 */

/**
 * @typedef {Object} LlmAdapter
 * @property {string} id
 * @property {'small' | 'medium' | 'large'} tier
 * @property {(input: LlmGenerateInput) => Promise<LlmGenerateOutput>} generate
 */

export {};
