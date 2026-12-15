import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from './migrate';

export function openDatabase(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');
  runMigrations(db);
  return db;
}

export class DatabaseManager {
  public db: DatabaseSync;
  public readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    this.db = openDatabase(dbPath);
  }

  public reopen(): void {
    try {
      this.db.close();
    } catch {
      // Ignore already-closed handle
    }
    this.db = openDatabase(this.dbPath);
  }

  public close(): void {
    this.db.close();
  }
}

export function withImmediateTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback error if transaction already aborted
    }
    throw err;
  }
}
