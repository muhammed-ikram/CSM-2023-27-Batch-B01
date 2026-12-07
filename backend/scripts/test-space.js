import { getEnv } from '../src/config/env.js';
import { createHfSpaceLlmAdapter, resolveTierModel } from '../src/adapters/llm/index.js';

async function main() {
  const env = getEnv();

  if (!env.HF_SPACE_URL?.trim() || !env.HF_SPACE_TOKEN?.trim()) {
    process.stdout.write(
      'HF Space is not configured. Set HF_SPACE_URL and HF_SPACE_TOKEN in backend/.env ' +
        'after deploying space/ to Hugging Face (see space/README.md).\n'
    );
    process.exit(0);
  }

  const adapter = createHfSpaceLlmAdapter({
    tier: 'small',
    model: resolveTierModel('small', env),
    url: env.HF_SPACE_URL,
    token: env.HF_SPACE_TOKEN,
    timeoutMs: env.HF_SPACE_TIMEOUT_MS,
  });

  process.stdout.write(`Testing HF Space small-tier adapter (${env.HF_SPACE_URL})...\n`);
  try {
    const res = await adapter.generate({
      messages: [
        { role: 'system', content: 'Answer in one short sentence.' },
        { role: 'user', content: 'Say hello from the Sentinel self-hosted small tier.' },
      ],
      maxTokens: 60,
      temperature: 0.2,
    });
    process.stdout.write(`Reply: ${res.text}\n`);
    process.stdout.write(
      `Model: ${res.model} | Tokens: in=${res.tokensIn}, out=${res.tokensOut} | Latency: ${res.latencyMs}ms\n`
    );
  } catch (err) {
    process.stderr.write(
      `HF Space test failed (${err.code || 'ERROR'}): ${err.message}\n` +
        'If this is a free-tier Hugging Face Space, it may be asleep or still building. ' +
        'Open the Space URL in your browser to wake it, then re-run npm run test:space.\n'
    );
    process.exit(1);
  }
}

main();
