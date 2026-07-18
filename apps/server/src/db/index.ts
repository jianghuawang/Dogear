import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Locate the checked-in drizzle migrations folder in dev, dist, and Docker layouts. */
export function findMigrationsDir(): string {
  const candidates = [
    path.resolve(HERE, '../../drizzle'),
    path.resolve(HERE, '../drizzle'),
    path.resolve(HERE, 'drizzle'),
    path.resolve(process.cwd(), 'drizzle'),
    path.resolve(process.cwd(), 'apps/server/drizzle'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'meta', '_journal.json'))) return c;
  }
  throw new Error('Drizzle migrations folder not found');
}

export interface OpenDbOptions {
  dbPath: string;
  assetsDir: string;
}

/**
 * Open the database, apply pragmas, and run migrations. Creates parent
 * directories as needed — a fresh /data volume needs no manual steps.
 */
export function openDb({ dbPath, assetsDir }: OpenDbOptions): Db {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });

  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');

  const db = drizzle(sqlite, { schema }) as Db;
  migrate(db, { migrationsFolder: findMigrationsDir() });
  ensureFts(sqlite);
  return db;
}

/**
 * FTS5 external index keyed by rowid = items.id. Populated by application
 * code inside the same transaction as item mutations (see lib/fts.ts).
 * User isolation is enforced by joining items on rowid.
 */
function ensureFts(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(
      title, author, source, content, notes,
      tokenize = 'unicode61 remove_diacritics 2'
    );
  `);
}

export function closeDb(db: Db): void {
  db.$client.pragma('wal_checkpoint(TRUNCATE)');
  db.$client.close();
}

export { schema };
