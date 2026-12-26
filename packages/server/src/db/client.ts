import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { schema } from './schema';

export type AppDatabase = BetterSQLite3Database<typeof schema>;
export type AppTransaction = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];
export type DbExecutor = AppDatabase | AppTransaction;

export interface DatabaseClientOptions {
  databasePath: string;
  migrationsFolder?: string;
  runMigrations?: boolean;
}

export interface DatabaseClient {
  sqlite: Database.Database;
  db: AppDatabase;
  databasePath: string;
  migrationsFolder: string;
  transactionImmediate: <TResult>(callback: (tx: AppTransaction) => TResult) => TResult;
  close: () => void;
}

export function resolveMigrationsFolder(explicitFolder?: string): string {
  if (explicitFolder) {
    return path.resolve(explicitFolder);
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, '../drizzle'),
    path.resolve(currentDir, '../../drizzle'),
    path.resolve(currentDir, './drizzle'),
    path.resolve(process.cwd(), 'drizzle'),
    path.resolve(process.cwd(), 'packages/server/drizzle'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'meta', '_journal.json'))) {
      return candidate;
    }
  }
  throw new Error(
    `Unable to locate Drizzle migrations folder (checked: ${candidates.join(', ')})`,
  );
}

export function createDatabase(options: DatabaseClientOptions): DatabaseClient {
  const { databasePath, runMigrations = true } = options;
  const isMemory = databasePath === ':memory:' || databasePath.startsWith('file::memory:');

  if (!isMemory && !databasePath.startsWith('file:')) {
    const resolvedPath = path.resolve(databasePath);
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const sqlite = new Database(databasePath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('synchronous = NORMAL');

  const db = drizzle(sqlite, { schema });
  const migrationsFolder = resolveMigrationsFolder(options.migrationsFolder);

  if (runMigrations) {
    migrate(db, { migrationsFolder });
  }

  let closed = false;

  const transactionImmediate = <TResult>(callback: (tx: AppTransaction) => TResult): TResult => {
    return db.transaction((tx) => callback(tx), { behavior: 'immediate' });
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    sqlite.close();
  };

  return {
    sqlite,
    db,
    databasePath,
    migrationsFolder,
    transactionImmediate,
    close,
  };
}
