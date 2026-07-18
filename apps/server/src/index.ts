import { serve } from '@hono/node-server';
import { loadConfig } from './config';
import { closeDb, openDb } from './db/index';
import { createLogger } from './lib/logger';
import { createApp } from './app';

const config = loadConfig();
const logger = createLogger(config.logLevel);

// openDb creates data directories, applies WAL/foreign_keys/busy_timeout,
// and runs checked-in migrations before we accept any traffic.
const db = openDb({ dbPath: config.dbPath, assetsDir: config.assetsDir });
logger.info({ dbPath: config.dbPath }, 'database ready');

const app = createApp(db, config, logger);

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  logger.info({ port: info.port }, 'dogear server listening');
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  server.close(() => {
    try {
      closeDb(db);
      logger.info('sqlite closed cleanly');
    } catch (err) {
      logger.error({ err: (err as Error).message }, 'error closing sqlite');
    }
    process.exit(0);
  });
  // Force-exit if connections refuse to drain.
  setTimeout(() => {
    try {
      closeDb(db);
    } catch {
      // already closed
    }
    process.exit(0);
  }, 8000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
