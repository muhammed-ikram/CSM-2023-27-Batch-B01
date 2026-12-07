/**
 * @typedef {Object} LlmMessage
 * @property {'system' | 'user' | 'assistant'} role
 * @property {string} content
 */

/**
 * @typedef {Object} LlmGenerateInput
 * @property {LlmMessage[]} messages
 * @property {number} [maxTokens]
 * @property {number} [temperature]
 */

/**
 * @typedef {Object} LlmGenerateOutput
 * @property {string} text
 * @property {number} tokensIn
 * @property {number} tokensOut
 * @property {number} latencyMs
 * @property {string} model
 * @property {string} provider
 */

/**
 * @typedef {Object} LlmAdapter
 * @property {string} id
 * @property {'small' | 'medium' | 'large'} tier
 * @property {string} provider
 * @property {string} model
 * @property {boolean} selfHosted
 * @property {(input: LlmGenerateInput) => Promise<LlmGenerateOutput>} generate
 */

export {};
