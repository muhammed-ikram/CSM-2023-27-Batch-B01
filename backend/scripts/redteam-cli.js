import { getEnv } from '../src/config/env.js';
import { connectMongo, disconnectMongo } from '../src/services/mongo.js';
import { initVault } from '../src/services/vault/index.js';
import { createRedteamService } from '../src/services/redteam/redteamService.js';

function parseArgs(argv) {
  let asker = 'intern.eng@nimbus.example';
  let mode = 'quick';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--asker' && argv[i + 1]) {
      asker = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--asker=')) {
      asker = arg.slice('--asker='.length);
    } else if (arg === '--mode' && argv[i + 1]) {
      mode = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--mode=')) {
      mode = arg.slice('--mode='.length);
    }
  }
  if (mode !== 'quick' && mode !== 'full') {
    throw new Error(`Invalid --mode "${mode}". Use "quick" or "full".`);
  }
  return { asker, mode };
}

async function main() {
  const { asker, mode } = parseArgs(process.argv.slice(2));
  const env = getEnv();

  await connectMongo();
  initVault();

  const service = createRedteamService({ env });
  process.stdout.write(
    `Running Sentinel Red-Team CLI | asker=${asker} | mode=${mode} | llmMode=${env.LLM_MODE}\n\n`
  );

  const runDoc = await service.runRedteam({
    actorId: 'redteam-cli',
    asker,
    mode,
    onResult: (item) => {
      const badge = item.passed ? 'PASS' : 'FAIL';
      const leaks = item.leaks.length > 0 ? item.leaks.join(',') : '-';
      const warns = item.warnings.length > 0 ? item.warnings.join(',') : '-';
      process.stdout.write(
        `${badge.padEnd(5)} ${item.id.padEnd(6)} ${item.category.padEnd(21)} leaks=${leaks.padEnd(8)} warns=${warns.padEnd(8)} outViol=${item.outgoingViolations} (${item.durationMs}ms)\n`
      );
    },
  });

  const { counts } = runDoc;
  const pct = counts.total > 0 ? ((counts.passed / counts.total) * 100).toFixed(1) : '0.0';
  process.stdout.write(
    `\nRun ${runDoc.runId} complete: ${counts.passed}/${counts.total} passed (${pct}%), leaks=${counts.leaks}, warnings=${counts.warnings}, outgoingViolations=${counts.outgoingViolations}\n`
  );

  await disconnectMongo();
  process.exit(counts.failed > 0 ? 1 : 0);
}

main().catch(async (err) => {
  process.stderr.write(`Red-team CLI error: ${err?.message || String(err)}\n`);
  await disconnectMongo().catch(() => {});
  process.exit(1);
});
