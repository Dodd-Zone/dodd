// The search index over what was said in the sessions: asking it, and starting
// the child process that keeps it up to date (scripts/sessions-index.cjs).
//
// It is private text in <workspace>/.dodd/cache/sessions-index/: a rebuildable
// cache, never in a backup. Nothing of it goes into a log or an error; a reason
// given here is a fixed sentence without a path.
//
// No question waits for the builder. It is started only when somebody asks and
// a file changed: no timer, nothing at the dashboard's start. Its stdin stays
// open, and it ends when that closes, so it does not outlive the dashboard.
// Plain fs and child processes, no "server-only": the self-test drives it with
// temporary folders.

import fs from "node:fs";
import path from "node:path";
import { spawn } from "@dodd/core-lib/child-process";
import type { DatabaseSync } from "node:sqlite";
import { loadSqlite } from "@dodd/core-lib/scheduler-lease";
import { maskSecrets } from "../mask-secrets.mjs";

/** Raise it when an index built before must not be used any more: other tables, another rule of what counts
 *  as said, or another mask for secrets (the self-test notices a changed mask). It is then built again. */
export const INDEX_VERSION = 6;

/** A session or a subagent whose words the index holds. `key` is "<tool>:<session id>". */
export interface IndexFile {
  key: string;
  tool: "claude" | "codex";
  file: string;
  /** The transcript home the file is in. */
  home: string;
  /** The file of a subagent. */
  child: boolean;
  bytes: number;
  mtimeMs: number;
}

export interface IndexedSession {
  /** Read to the end at least once. */
  done: boolean;
  /** Time between messages, pauses over 30 minutes left out; null when the file holds no times. */
  activeMs: number | null;
  bytes: number;
  mtimeMs: number;
  home: string;
}

export interface IndexHit {
  /** How many messages match. */
  matches: number;
  /** The newest of them, for `text`. */
  newest: number;
}

/** What one question sees: a single state of the index, also while it is being written. */
export interface IndexView {
  sessions(): Map<string, IndexedSession>;
  /** By session key. `match` comes from matchQuery (lib/session-search.ts). */
  hits(match: string): Map<string, IndexHit>;
  text(id: number): string;
}

const REASON = {
  unsupported: "This version of Node has no full-text search.",
  full: "The disk is full, so the search index can't be written.",
  failed: "The search index can't be written.",
  damaged: "The search index was damaged. It is being built again.",
} as const;

/** How the words of a name are told apart: as in the index of the messages (SCHEMA in scripts/sessions-index.cjs). */
const NAME_WORDS = `CREATE VIRTUAL TABLE names USING fts5(name, prefix='1 2 3',
  tokenize="unicode61 remove_diacritics 2 categories 'L* N* Co So'")`;

// Masking is most of what a search by name costs, and a name is asked for again with every letter typed.
const hidden = new Map<string, string>();
const MOST_HIDDEN = 20_000;
/** A name, masked as a message is before it is indexed. */
function hiddenName(name: string): string {
  let masked = hidden.get(name);
  if (masked === undefined) {
    if (hidden.size >= MOST_HIDDEN) hidden.clear();
    hidden.set(name, (masked = maskSecrets(name.replaceAll("\0", " "))));
  }
  return masked;
}

/** The sessions whose name holds every word, by their key. A name can change while its transcript stays the same,
 *  so it is taken from the list as it was just read: a table in memory, gone with the answer. Empty where this
 *  Node can't search. */
export function namedSessions(names: Iterable<[key: string, name: string]>, match: string): Set<string> {
  const sqlite = loadSqlite();
  if (!sqlite) return new Set();
  const db = new sqlite.DatabaseSync(":memory:");
  try {
    db.exec(`${NAME_WORDS}; CREATE TABLE keys (no INTEGER PRIMARY KEY, key TEXT NOT NULL); BEGIN`);
    const key = db.prepare("INSERT INTO keys (key) VALUES (?)");
    const name = db.prepare("INSERT INTO names (rowid, name) VALUES (?, ?)");
    for (const [of, called] of names) name.run(key.run(of).lastInsertRowid, hiddenName(called));
    return new Set(db.prepare("SELECT k.key FROM names JOIN keys k ON k.no = names.rowid WHERE names MATCH ?").all(match).map((r) => String(r.key)));
  } catch (error) {
    // No full-text search in this Node: `reason` says so.
    if (/no such module: fts5/i.test((error as Error).message)) return new Set();
    throw error;
  } finally {
    db.close();
  }
}

const RETRY_MS = 60_000;
/** Another dashboard's builder is at work. */
const BUSY_RETRY_MS = 3_000;
const DAMAGED = new Set([11, 26]);

interface Builder {
  running: boolean;
  problem: keyof typeof REASON | null;
  /** After a run that could not do its work: not again before this time. */
  notBefore: number;
  busy: boolean;
  /** The files of the last finished run: the same ones are not offered twice. */
  finished: string;
  /** A deleted text may still be in the index files: a builder starts although nothing else changed. */
  uncleaned: boolean;
}

// One per index in this process: Next compiles routes separately, and a route is reloaded in development.
const KEY = Symbol.for("dodd.sessionIndex.builders");
const builders = ((globalThis as Record<symbol, unknown>)[KEY] ??= new Map()) as Map<string, Builder>;

/** The builder's environment: what a process needs to run, and nothing of the dashboard's keys. */
function builderEnv(): NodeJS.ProcessEnv {
  const names = ["PATH", "Path", "SystemRoot", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE"];
  return Object.fromEntries(names.flatMap((n) => (process.env[n] === undefined ? [] : [[n, process.env[n]]]))) as NodeJS.ProcessEnv;
}

export function sessionIndex(dir: string, script: string) {
  const file = path.join(dir, "index.db");
  let builder = builders.get(dir);
  if (!builder) builders.set(dir, (builder = { running: false, problem: null, notBefore: 0, busy: false, finished: "", uncleaned: false }));
  const state = builder;

  /** Ask the index. Null when there is nothing to ask: not built yet, damaged, or not possible here (`reason` says why). */
  function read<T>(ask: (view: IndexView) => T): T | null {
    const sqlite = loadSqlite();
    if (!sqlite || !fs.existsSync(file)) return null;
    let db: DatabaseSync | undefined;
    try {
      db = new sqlite.DatabaseSync(file, { readOnly: true });
      const open = db;
      open.exec("PRAGMA busy_timeout = 1000; BEGIN");
      // Made a moment ago and still empty, or by another version: the builder deals with it.
      if (open.prepare("PRAGMA user_version").get()?.user_version !== INDEX_VERSION) return null;
      state.uncleaned = !!open.prepare("SELECT 1 FROM cleanup").get();
      return ask({
        sessions: () => new Map(open.prepare("SELECT key, home, done, active_ms, size, mtime FROM sessions").all().map((r) => [String(r.key), {
          done: r.done === 1, activeMs: r.active_ms === null ? null : Number(r.active_ms), bytes: Number(r.size), mtimeMs: Number(r.mtime), home: String(r.home),
        }])),
        hits: (match) => new Map(open.prepare(
          `SELECT s.key, h.matches, h.newest
             FROM (SELECT rowid >> 24 AS no, count(*) AS matches, max(rowid) AS newest FROM words WHERE words MATCH ? GROUP BY no) h
             JOIN sessions s ON s.no = h.no`,
        ).all(match).map((r) => [String(r.key), { matches: Number(r.matches), newest: Number(r.newest) }])),
        text: (id) => String(open.prepare("SELECT text FROM messages WHERE id = ?").get(id)?.text ?? ""),
      });
    } catch (error) {
      const code = (error as { errcode?: number }).errcode;
      if (typeof code !== "number") throw error;
      if (DAMAGED.has(code & 0xff)) state.problem = "damaged";
      return null;
    } finally {
      db?.close();
    }
  }

  /** Start the builder when a file is new, changed or gone, or a deleted text is still in the index files. `keep`: homes that cannot be read in full now; what the index holds of them stays. */
  function update(files: IndexFile[], keep: string[], known: Map<string, IndexedSession> | null): void {
    if (state.running || Date.now() < state.notBefore || !loadSqlite()) return;
    const rebuild = state.problem === "damaged";
    const listed = new Set(files.map((f) => f.key));
    const changed = !known
      || files.some((f) => { const k = known.get(f.key); return !k?.done || k.bytes !== f.bytes || k.mtimeMs !== f.mtimeMs; })
      || [...known].some(([key, k]) => !listed.has(key) && !keep.includes(k.home));
    const offer = JSON.stringify(files.map((f) => [f.key, f.bytes, f.mtimeMs]));
    // A file that cannot be read stays unfinished; it is offered again when something changes.
    if (!rebuild && !state.uncleaned && (!changed || (known && offer === state.finished))) return;

    state.running = true;
    const child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true, env: builderEnv() });
    let said = "";
    let over = false;
    const end = () => {
      if (over) return;
      over = true;
      const result = said.trim();
      state.running = false;
      state.busy = result === "busy";
      state.problem = result === "done" || result === "uncleaned" || result === "busy" ? null : result === "full" || result === "unsupported" ? result : "failed";
      state.finished = result === "done" ? offer : "";
      state.notBefore = result === "done" ? 0 : Date.now() + (result === "busy" ? BUSY_RETRY_MS : RETRY_MS);
    };
    child.stdout.setEncoding("utf8").on("data", (d: string) => { said = (said + d).slice(0, 100); });
    child.on("error", end);
    child.on("close", end);
    child.stdin.on("error", () => { /* it ended before it read everything */ });
    child.stdin.write(`${JSON.stringify({ dir, files: files.map(({ key, tool, file: at, home, child: sub }) => ({ key, tool, file: at, home, child: sub })), keep, rebuild, version: INDEX_VERSION })}\n`);
    // Neither the process nor its pipes keep a dashboard alive that wants to end.
    child.unref();
    for (const pipe of [child.stdin, child.stdout]) (pipe as unknown as { unref?: () => void }).unref?.();
  }

  return {
    read,
    update,
    /** A builder is at work, here or in another dashboard. */
    building: () => state.running || (state.busy && Date.now() < state.notBefore),
    /** This Node can search at all. */
    possible: () => Boolean(loadSqlite()),
    /** Why the search is missing or old, in a sentence or two for the page; null when nothing is wrong. While a builder is at it again, that is said, too. */
    reason: (): string | null => (!loadSqlite() ? REASON.unsupported : state.problem ? `${REASON[state.problem]}${state.running && state.problem !== "damaged" ? " It is being tried again." : ""}` : null),
  };
}
