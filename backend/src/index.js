import { getEnv } from './config/env.js';
import { logger } from './config/logger.js';
import { connectMongo, disconnectMongo } from './services/db.js';
import { initVault } from './services/vault/index.js';
import { createApp } from './app.js';

const env = getEnv();
initVault(); // fail fast on an invalid VAULT_MASTER_KEY (the error never contains the key)
const app = createApp({ env });

let server;
let shuttingDown = false;

async function start() {
  try {
    await connectMongo();
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      'Initial MongoDB connection failed; server will still start and report degraded readiness'
    );
  }

  server = app.listen(env.PORT, '0.0.0.0', () => {
    logger.info(
      { port: env.PORT, host: '0.0.0.0', llmMode: env.LLM_MODE },
      'Sentinel backend listening'
    );
  });
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Graceful shutdown initiated');

  const forceExitTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();

  try {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
    await disconnectMongo();
    logger.info('Graceful shutdown complete');
    process.exit(0);
  } catch (err) {
    logger.error({ err: err instanceof Error ? err.message : String(err) }, 'Shutdown error');
    process.exit(1);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

start();
