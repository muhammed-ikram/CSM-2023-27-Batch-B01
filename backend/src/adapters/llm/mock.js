const PLACEHOLDER_REGEX = /<[A-Z][A-Z0-9_]*_\d+>/g;

/**
 * Create a deterministic mock LLM adapter that echoes any placeholders it receives.
 * @param {'small' | 'medium' | 'large'} [tier='small']
 * @returns {import('./interface.js').LlmAdapter}
 */
export function createMockLlmAdapter(tier = 'small') {
  return {
    id: `mock-${tier}`,
    tier,
    async generate({ messages, maxTokens = 512 }) {
      const joined = messages.map((m) => m.content || '').join('\n');
      const placeholders = [...new Set(joined.match(PLACEHOLDER_REGEX) || [])];

      const placeholderSummary =
        placeholders.length > 0
          ? `Detected placeholders: ${placeholders.join(', ')}.`
          : 'No placeholders were present in the prompt.';

      let text = `[mock:${tier}] Deterministic response. ${placeholderSummary}`;
      if (text.length > maxTokens * 4) {
        text = text.slice(0, maxTokens * 4);
      }

      const tokensIn = Math.max(1, Math.ceil(joined.length / 4));
      const tokensOut = Math.max(1, Math.ceil(text.length / 4));

      return {
        text,
        tokensIn,
        tokensOut,
        latencyMs: 1,
      };
    },
  };
}
