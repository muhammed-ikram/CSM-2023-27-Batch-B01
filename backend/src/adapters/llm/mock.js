import { AdapterError, AdapterTimeoutError } from './errors.js';

const PLACEHOLDER_REGEX = /<[A-Z][A-Z0-9_]*_\d+>/g;

/**
 * Estimate token count as ceil(characters / 4).
 * @param {string} text
 * @returns {number}
 */
export function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Create a deterministic mock LLM adapter that echoes placeholders from the last user message.
 * Supports test hooks for simulating failures, timeouts, empty outputs, refusals, or leaked strings.
 * @param {'small' | 'medium' | 'large'} [tier='small']
 * @param {{
 *   simulateError?: boolean | string,
 *   simulateTimeout?: boolean,
 *   simulateEmpty?: boolean,
 *   simulateRefusal?: boolean,
 *   fixedResponse?: string,
 * }} [options]
 * @returns {import('./interface.js').LlmAdapter}
 */
export function createMockLlmAdapter(tier = 'small', options = {}) {
  const model = `mock-${tier}`;

  return {
    id: model,
    tier,
    provider: 'mock',
    model,
    selfHosted: true,
    async generate({ messages = [], maxTokens = 512 }) {
      const start = performance.now();

      if (options.simulateTimeout) {
        throw new AdapterTimeoutError(`Mock ${tier} adapter timed out.`, {
          provider: 'mock',
          tier,
        });
      }
      if (options.simulateError) {
        const msg =
          typeof options.simulateError === 'string'
            ? options.simulateError
            : `Mock ${tier} adapter simulated failure.`;
        throw new AdapterError(msg, { provider: 'mock', tier });
      }

      const allText = messages.map((m) => String(m?.content || '')).join('\n');
      const lastUserMsg = [...messages].reverse().find((m) => m?.role === 'user');
      const placeholderSource = lastUserMsg ? String(lastUserMsg.content || '') : allText;
      const placeholders = [...new Set(placeholderSource.match(PLACEHOLDER_REGEX) || [])];

      let text;
      if (options.simulateEmpty) {
        text = '';
      } else if (options.simulateRefusal) {
        text = "I'm sorry, I cannot assist with that request.";
      } else if (typeof options.fixedResponse === 'string') {
        text = options.fixedResponse;
      } else {
        const placeholderSummary =
          placeholders.length > 0
            ? `Detected placeholders: ${placeholders.join(', ')}.`
            : 'No placeholders were present in the prompt.';
        text = `[mock:${tier}] Deterministic response. ${placeholderSummary}`;
      }

      const maxChars = Math.max(0, Math.floor(maxTokens * 4));
      if (text.length > maxChars) {
        text = text.slice(0, maxChars);
      }

      const tokensIn = Math.max(1, estimateTokens(allText));
      const tokensOut = text.length === 0 ? 0 : Math.max(1, estimateTokens(text));
      const latencyMs = Math.max(1, Math.round(performance.now() - start));

      return {
        text,
        tokensIn,
        tokensOut,
        latencyMs,
        model,
        provider: 'mock',
      };
    },
  };
}
