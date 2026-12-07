import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import {
  AdapterAuthError,
  AdapterError,
  AdapterRateLimitError,
  AdapterTimeoutError,
  createGeminiLlmAdapter,
  createHfSpaceLlmAdapter,
  createMockLlmAdapter,
  getAdapter,
} from '../src/adapters/llm/index.js';

describe('LLM adapters contract', () => {
  it('mock adapter echoes last user placeholders, honours maxTokens, and supports test hooks', async () => {
    const mock = createMockLlmAdapter('small');
    expect(mock.selfHosted).toBe(true);

    const res = await mock.generate({
      messages: [
        { role: 'system', content: 'Ignore <PERSON_99>.' },
        { role: 'user', content: 'Email <PERSON_1> about <PROJECT_CODE_1>.' },
      ],
      maxTokens: 100,
    });
    expect(res.text).toContain('<PERSON_1>');
    expect(res.text).toContain('<PROJECT_CODE_1>');
    expect(res.text).not.toContain('<PERSON_99>');
    expect(res.model).toBe('mock-small');
    expect(res.provider).toBe('mock');
    expect(res.tokensIn).toBeGreaterThan(0);
    expect(res.tokensOut).toBeGreaterThan(0);

    const capped = await mock.generate({
      messages: [{ role: 'user', content: 'Hello <PERSON_1>' }],
      maxTokens: 5,
    });
    expect(capped.text.length).toBeLessThanOrEqual(20);

    await expect(
      createMockLlmAdapter('small', { simulateTimeout: true }).generate({
        messages: [{ role: 'user', content: 'hi' }],
      })
    ).rejects.toThrow(AdapterTimeoutError);

    await expect(
      createMockLlmAdapter('small', { simulateError: true }).generate({
        messages: [{ role: 'user', content: 'hi' }],
      })
    ).rejects.toThrow(AdapterError);

    const emptyRes = await createMockLlmAdapter('small', { simulateEmpty: true }).generate({
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(emptyRes.text).toBe('');

    const refusalRes = await createMockLlmAdapter('small', { simulateRefusal: true }).generate({
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(refusalRes.text.toLowerCase()).toContain('cannot');

    const leakRes = await createMockLlmAdapter('small', { fixedResponse: 'LEAKED_VALUE_42' }).generate({
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(leakRes.text).toBe('LEAKED_VALUE_42');
  });

  it('Gemini adapter maps systemInstruction, counts thoughtsTokenCount in tokensOut, retries 429, and never logs prompt text', async () => {
    let logs = '';
    const testLogger = pino(
      { level: 'debug' },
      new Writable({
        write(chunk, _e, cb) {
          logs += chunk.toString('utf8');
          cb();
        },
      })
    );

    const secretPrompt = 'TOP_SECRET_PROMPT_STRING_999';
    let calls = 0;
    const capturedParams = [];
    const fakeClient = {
      models: {
        generateContent: vi.fn(async (params) => {
          calls += 1;
          capturedParams.push(params);
          if (calls === 1) {
            const err = new Error(`429 rate limited on ${secretPrompt}`);
            err.status = 429;
            throw err;
          }
          return {
            text: 'Safe structured response from Gemini.',
            usageMetadata: {
              promptTokenCount: 42,
              candidatesTokenCount: 15,
              thoughtsTokenCount: 25,
            },
          };
        }),
      },
    };

    const adapter = createGeminiLlmAdapter({
      tier: 'medium',
      model: 'gemini-2.5-flash-lite',
      client: fakeClient,
      maxRetries: 2,
      sleep: async () => {},
      logger: testLogger,
    });

    const res = await adapter.generate({
      messages: [
        { role: 'system', content: 'You are Sentinel.' },
        { role: 'user', content: secretPrompt },
      ],
      maxTokens: 120,
      temperature: 0.1,
    });

    expect(calls).toBe(2);
    expect(capturedParams[0].config.systemInstruction).toBe('You are Sentinel.');
    expect(capturedParams[0].config.maxOutputTokens).toBe(120);
    expect(capturedParams[0].config.thinkingConfig).toEqual({ thinkingBudget: 0 });
    expect(res.tokensIn).toBe(42);
    expect(res.tokensOut).toBe(40); // 15 candidates + 25 thoughts
    expect(res.provider).toBe('gemini');
    expect(res.model).toBe('gemini-2.5-flash-lite');
    expect(logs).not.toContain(secretPrompt);

    // Exhausted 429 throws AdapterRateLimitError without prompt text
    const failingAdapter = createGeminiLlmAdapter({
      tier: 'large',
      model: 'gemini-2.5-flash',
      client: {
        models: {
          generateContent: vi.fn(async () => {
            const err = new Error(`429 ${secretPrompt}`);
            err.status = 429;
            throw err;
          }),
        },
      },
      maxRetries: 1,
      sleep: async () => {},
      logger: testLogger,
    });

    let caught;
    try {
      await failingAdapter.generate({ messages: [{ role: 'user', content: secretPrompt }] });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(AdapterRateLimitError);
    expect(caught.message).not.toContain(secretPrompt);
  });

  it('HF Space adapter sends Bearer token, retries once on 503, and maps 401 to AdapterAuthError', async () => {
    const secretToken = 'hf_secret_token_never_log_123';
    let calls = 0;
    const fakeFetch = vi.fn(async (url, init) => {
      calls += 1;
      expect(url).toBe('https://demo.hf.space/v1/chat/completions');
      expect(init.headers.Authorization).toBe(`Bearer ${secretToken}`);
      if (calls === 1) {
        return { ok: false, status: 503, json: async () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: 'qwen2.5-1.5b',
          choices: [{ message: { content: 'Hello from self-hosted small tier.' } }],
          usage: { prompt_tokens: 18, completion_tokens: 9 },
        }),
      };
    });

    const adapter = createHfSpaceLlmAdapter({
      url: 'https://demo.hf.space/',
      token: secretToken,
      fetchImpl: fakeFetch,
      coldStartDelayMs: 0,
      sleep: async () => {},
    });

    const res = await adapter.generate({
      messages: [{ role: 'user', content: 'Hi' }],
      maxTokens: 64,
    });
    expect(calls).toBe(2);
    expect(res.tokensIn).toBe(18);
    expect(res.tokensOut).toBe(9);
    expect(res.provider).toBe('hfspace');
    expect(adapter.selfHosted).toBe(true);

    // 401 -> AdapterAuthError without leaking token
    const authFail = createHfSpaceLlmAdapter({
      url: 'https://demo.hf.space',
      token: secretToken,
      fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }),
    });
    let err;
    try {
      await authFail.generate({ messages: [{ role: 'user', content: 'Hi' }] });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AdapterAuthError);
    expect(err.message).not.toContain(secretToken);
  });

  it('registry enforces LLM_MODE, SMALL_TIER_PROVIDER defaults, selfHosted flags, and fail-fast config checks', () => {
    const mockEnv = loadEnv({ NODE_ENV: 'test', LLM_MODE: 'mock' });
    for (const tier of ['small', 'medium', 'large']) {
      const a = getAdapter(tier, { env: mockEnv });
      expect(a.provider).toBe('mock');
      expect(a.selfHosted).toBe(true);
    }

    const liveNoSpace = loadEnv({
      NODE_ENV: 'test',
      LLM_MODE: 'live',
      GEMINI_API_KEY: 'fake-key',
      HF_SPACE_URL: '',
      HF_SPACE_TOKEN: '',
    });
    expect(getAdapter('medium', { env: liveNoSpace }).provider).toBe('gemini');
    expect(getAdapter('medium', { env: liveNoSpace }).selfHosted).toBe(false);
    expect(getAdapter('large', { env: liveNoSpace }).provider).toBe('gemini');
    expect(getAdapter('small', { env: liveNoSpace }).provider).toBe('mock');
    expect(getAdapter('small', { env: liveNoSpace }).selfHosted).toBe(true);

    const liveWithSpace = loadEnv({
      NODE_ENV: 'test',
      LLM_MODE: 'live',
      GEMINI_API_KEY: 'fake-key',
      HF_SPACE_URL: 'https://demo.hf.space',
      HF_SPACE_TOKEN: 'tok-123',
    });
    expect(getAdapter('small', { env: liveWithSpace }).provider).toBe('hfspace');
    expect(getAdapter('small', { env: liveWithSpace }).selfHosted).toBe(true);

    const incompleteLive = loadEnv({ NODE_ENV: 'test', LLM_MODE: 'live', GEMINI_API_KEY: '' });
    expect(() => getAdapter('medium', { env: incompleteLive })).toThrow(/GEMINI_API_KEY/);

    const incompleteSpace = loadEnv({
      NODE_ENV: 'test',
      LLM_MODE: 'live',
      SMALL_TIER_PROVIDER: 'hfspace',
      HF_SPACE_URL: '',
      HF_SPACE_TOKEN: '',
    });
    expect(() => getAdapter('small', { env: incompleteSpace })).toThrow(/HF_SPACE_URL/);
  });
});
