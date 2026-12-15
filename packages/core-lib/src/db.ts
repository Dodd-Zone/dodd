// Parameterized SQLite open helper (raw better-sqlite3).
//
// Lifted from an earlier tool's lib/db.ts; its baked-in paths are now
// parameters so any service can open its own DB. readonly=true for
// reporting/inspection; readonly=false applies the schema and enables WAL.
//
// NOTE: this is the raw better-sqlite3 opener for services that own a plain
// SQLite file (e.g. an org pack's own database). It is deliberately NOT unified with the
// platform run-state store, which uses Drizzle (architecture §7) — keep them
// separate until something actually shares them.

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import type { Database as BetterSqlite3Database } from "better-sqlite3";

export interface OpenDbOptions {
  /** Absolute path to the SQLite file. */
  dbPath: string;
  /** Absolute path to a schema.sql applied (idempotently) on write opens. Omit to skip. */
  schemaPath?: string;
  /** Open read-only (throws if the DB does not exist). Default false. */
  readonly?: boolean;
}

export function openDb({ dbPath, schemaPath, readonly = false }: OpenDbOptions): BetterSqlite3Database {
  if (!readonly) mkdirSync(dirname(dbPath), { recursive: true });
  if (readonly && !existsSync(dbPath)) {
    throw new Error(`DB not found at ${dbPath} — run a fetch/upsert first.`);
  }
  const db = new Database(dbPath, { readonly });
  if (!readonly) {
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    if (schemaPath) db.exec(readFileSync(schemaPath, "utf8"));
  }
  return db;
}
