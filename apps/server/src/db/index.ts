import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';
import { SCHEMA_SQL } from './schema.js';

let db: DatabaseSync | undefined;
let dbFilePath: string | undefined;

export function getDb(): DatabaseSync {
  if (!db) {
    throw new Error('Database not initialized. Call initDb() first.');
  }
  return db;
}

/** Path of the open DB file, once initDb() has run. */
export function getDbPath(): string | undefined {
  return dbFilePath;
}

export function initDb(dbPath = config.dbPath): DatabaseSync {
  if (db) return db;

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new DatabaseSync(dbPath);
  dbFilePath = dbPath;
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA_SQL);
  // Idempotent column add for DBs created before bots.model existed.
  const botCols = db.prepare('PRAGMA table_info(bots)').all() as Array<{ name: string }>;
  if (!botCols.some((c) => c.name === 'model')) {
    db.exec('ALTER TABLE bots ADD COLUMN model TEXT');
  }
  return db;
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = undefined;
    dbFilePath = undefined;
  }
}
