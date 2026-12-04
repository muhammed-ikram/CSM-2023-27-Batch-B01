/**
 * @typedef {Object} EmbedOptions
 * @property {'document' | 'query'} kind
 */

/**
 * @typedef {Object} EmbeddingProvider
 * @property {string} id
 * @property {number} dim
 * @property {(texts: string[], options: EmbedOptions) => Promise<number[][]>} embed
 */

export {};
