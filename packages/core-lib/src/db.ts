// Opens a plain SQLite file (raw better-sqlite3), such as a database an org pack owns.
// The platform's run-state store is separate and uses Drizzle.

import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import type { Database as BetterSqlite3Database } from "better-sqlite3";

export interface OpenDbOptions {
  /** Absolute path to the SQLite file. */
  dbPath: string;
  /** Open read-only (throws if the DB does not exist). Default false. */
  readonly?: boolean;
}

export function openDb({ dbPath, readonly = false }: OpenDbOptions): BetterSqlite3Database {
  if (!readonly) mkdirSync(dirname(dbPath), { recursive: true });
  if (readonly && !existsSync(dbPath)) {
    throw new Error(`DB not found at ${dbPath} — run a fetch/upsert first.`);
  }
  const db = new Database(dbPath, { readonly });
  if (!readonly) {
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
  }
  return db;
}
