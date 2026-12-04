import { describe, expect, it } from 'vitest';
import { createMockLlmAdapter } from '../src/adapters/llm/mock.js';
import { createMockEmbeddingProvider } from '../src/adapters/embedding/mock.js';

describe('Mock adapters', () => {
  it('mock LLM adapter echoes placeholders deterministically', async () => {
    const adapter = createMockLlmAdapter('small');
    expect(adapter.id).toBe('mock-small');
    expect(adapter.tier).toBe('small');

    const result = await adapter.generate({
      messages: [
        { role: 'system', content: 'Context for <PERSON_1>' },
        { role: 'user', content: 'Verify <AADHAAR_1> and <PERSON_1>' },
      ],
      maxTokens: 256,
    });

    expect(result.text).toContain('<PERSON_1>');
    expect(result.text).toContain('<AADHAAR_1>');
    expect(result.tokensIn).toBeGreaterThan(0);
    expect(result.tokensOut).toBeGreaterThan(0);
    expect(typeof result.latencyMs).toBe('number');
  });

  it('mock embedding provider returns deterministic 768-dim normalized vectors', async () => {
    const provider = createMockEmbeddingProvider();
    expect(provider.dim).toBe(768);

    const [v1] = await provider.embed(['hello world'], { kind: 'query' });
    const [v2] = await provider.embed(['hello world'], { kind: 'query' });
    const [v3] = await provider.embed(['different text'], { kind: 'query' });

    expect(v1).toHaveLength(768);
    expect(v1).toEqual(v2);
    expect(v1).not.toEqual(v3);

    const norm = Math.sqrt(v1.reduce((acc, x) => acc + x * x, 0));
    expect(norm).toBeCloseTo(1, 5);
  });
});
