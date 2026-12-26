import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const BACKUP_FILE_PATTERN = /^family-finance-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-\d+)?\.db$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface BackupOptions {
  databasePath?: string;
  backupDir?: string;
  retentionDays?: number;
  now?: Date;
}

export interface BackupResult {
  sourcePath: string;
  backupPath: string;
  backupDir: string;
  removedFiles: string[];
  integrityOk: boolean;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatBackupTimestamp(now: Date): string {
  return [
    now.getUTCFullYear(),
    pad2(now.getUTCMonth() + 1),
    pad2(now.getUTCDate()),
    '-',
    pad2(now.getUTCHours()),
    pad2(now.getUTCMinutes()),
    pad2(now.getUTCSeconds()),
  ].join('');
}

function escapeSqlStringLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

function resolveUniqueBackupPath(backupDir: string, now: Date): string {
  const baseStamp = formatBackupTimestamp(now);
  let candidate = path.join(backupDir, `family-finance-${baseStamp}.db`);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(backupDir, `family-finance-${baseStamp}-${counter}.db`);
    counter += 1;
  }
  return candidate;
}

function parseBackupTimestampMs(filename: string, fullPath: string): number {
  const match = BACKUP_FILE_PATTERN.exec(filename);
  if (match) {
    const [, y, m, d, hh, mm, ss] = match;
    return Date.UTC(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      Number(ss),
    );
  }
  return fs.statSync(fullPath).mtimeMs;
}

export function runOnlineBackup(options: BackupOptions = {}): BackupResult {
  const rawDbPath = options.databasePath ?? process.env.DATABASE_PATH ?? './data/family-finance.db';
  if (rawDbPath === ':memory:' || rawDbPath.startsWith('file::memory:')) {
    throw new Error('Cannot run file backup against an in-memory SQLite database');
  }

  const sourcePath = path.resolve(rawDbPath);
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Source SQLite database does not exist: ${sourcePath}`);
  }

  const backupDir = path.resolve(
    options.backupDir ?? process.env.BACKUP_DIR ?? path.join(path.dirname(sourcePath), 'backups'),
  );
  const rawRetention = options.retentionDays ?? Number(process.env.BACKUP_RETENTION_DAYS ?? 30);
  const retentionDays =
    Number.isFinite(rawRetention) && rawRetention > 0 ? Math.floor(rawRetention) : 30;
  const now = options.now ?? new Date();

  fs.mkdirSync(backupDir, { recursive: true });
  const backupPath = resolveUniqueBackupPath(backupDir, now);

  const sourceDb = new Database(sourcePath);
  try {
    sourceDb.pragma('busy_timeout = 5000');
    sourceDb.exec(`VACUUM INTO '${escapeSqlStringLiteral(backupPath)}'`);
  } finally {
    sourceDb.close();
  }

  let integrityOk = false;
  const verifyDb = new Database(backupPath, { readonly: true });
  try {
    const checkRow = verifyDb.pragma('integrity_check', { simple: true });
    integrityOk = checkRow === 'ok';
    if (!integrityOk) {
      throw new Error(`Backup integrity check failed: ${String(checkRow)}`);
    }
  } finally {
    verifyDb.close();
  }

  const cutoffMs = now.getTime() - retentionDays * MS_PER_DAY;
  const removedFiles: string[] = [];
  for (const entry of fs.readdirSync(backupDir)) {
    if (!BACKUP_FILE_PATTERN.test(entry)) continue;
    const fullPath = path.join(backupDir, entry);
    if (fullPath === backupPath) continue;
    const timestampMs = parseBackupTimestampMs(entry, fullPath);
    if (timestampMs < cutoffMs) {
      fs.unlinkSync(fullPath);
      removedFiles.push(fullPath);
    }
  }

  return {
    sourcePath,
    backupPath,
    backupDir,
    removedFiles,
    integrityOk,
  };
}

function isDirectEntrypoint(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  try {
    return (
      fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(entryArg))
    );
  } catch {
    return path.resolve(entryArg) === fileURLToPath(import.meta.url);
  }
}

if (isDirectEntrypoint()) {
  const result = runOnlineBackup();
  process.stdout.write(
    `${JSON.stringify({
      ok: result.integrityOk,
      backupPath: result.backupPath,
      removedCount: result.removedFiles.length,
    })}\n`,
  );
}
