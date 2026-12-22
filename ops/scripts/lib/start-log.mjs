// The log of a background start (`dodd start --background`) and its reader (`dodd logs`).
//
//   <ws>/.dodd/logs/dodd-YYYY-MM-DD.log, then dodd-YYYY-MM-DD.2.log, .3.log on the same day.
//
// The newest file is the current one. A full file is never renamed: the writer goes on to the next
// name, so a reader that has it open is not disturbed. Only files with exactly this name pattern are
// ever deleted. The role logs beside them (web.log, scheduler.log, ...) are the supervisor's.
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const LOG_CAP_BYTES = 5 * 1024 * 1024;
export const LOG_KEEP = 10;
const NAME = /^dodd-(\d{4}-\d{2}-\d{2})(?:\.([1-9]\d{0,5}))?\.log$/;
export const logDirOf = (ws) => path.join(ws, '.dodd', 'logs');

/** This writer's files, oldest first: [{ file, date, n }]. */
export function startLogs(dir) {
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name); } catch { /* no folder yet */ }
  return names.map((name) => ({ name, m: NAME.exec(name) })).filter((x) => x.m)
    .map(({ name, m }) => ({ file: path.join(dir, name), date: m[1], n: Number(m[2] ?? 1) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.n - b.n));
}

const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Append lines to the current file; a full file or a new day opens the next one and drops the oldest. */
export class StartLog {
  constructor(dir, { capBytes = LOG_CAP_BYTES, keep = LOG_KEEP, now = () => new Date() } = {}) {
    Object.assign(this, { dir, capBytes, keep, now });
    fs.mkdirSync(dir, { recursive: true });
    this.current = startLogs(dir).at(-1) ?? null;
    this.size = this.current ? fs.statSync(this.current.file).size : 0;
  }
  write(line) {
    const at = this.now();
    const text = `${at.toISOString()} ${line}\n`;
    const bytes = Buffer.byteLength(text);
    try {
      const day = localDay(at);
      // A clock set back never writes behind the newest file: the reader takes the newest as current.
      if (!this.current || day > this.current.date) this.open(day, 1);
      else if (this.size > 0 && this.size + bytes > this.capBytes) this.open(this.current.date, this.current.n + 1);
      fs.appendFileSync(this.current.file, text, { mode: 0o600 });
      this.size += bytes;
    } catch { /* a full disk or a locked file must never take the dashboard down */ }
  }
  open(date, n) {
    this.current = { file: path.join(this.dir, `dodd-${date}${n > 1 ? `.${n}` : ''}.log`), date, n };
    this.size = 0;
    for (const old of startLogs(this.dir).filter((f) => f.file !== this.current.file).slice(0, -(this.keep - 1))) fs.rmSync(old.file, { force: true });
  }
}

/** The last `count` lines over `files` (oldest first), as one string. */
export function tailLines(files, count) {
  const out = [];
  for (const file of [...files].reverse()) {
    if (out.length >= count) break;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; } // dropped meanwhile
    const lines = text.split('\n');
    if (lines.at(-1) === '') lines.pop();
    out.unshift(...lines.slice(-(count - out.length)));
  }
  return out;
}

const idOf = (st) => `${st.dev}:${st.ino}`;
const stat = (file) => { try { return fs.statSync(file, { bigint: true }); } catch { return null; } };

/**
 * Print the last lines of a log and, with `follow`, what is added to it, across rotations. `list()` returns
 * the log's files, oldest first and the current one last; a file is followed by its identity, so both
 * schemes work: the next name (this module) and a rename to `.1` (the supervisor's role logs). No file is
 * held open between two polls, so a rotation is never refused because someone reads.
 */
export async function printLog({ list, lines, follow = false, write, pollMs = 500, signal = null }) {
  let files = list();
  const st = files.length ? stat(files.at(-1)) : null;
  let current = st ? { id: idOf(st), pos: Number(st.size) } : null;
  const tail = lines > 0 ? tailLines(files, lines) : [];
  if (tail.length) write(tail.join('\n') + '\n');
  const drain = (file) => {
    let fd;
    try { fd = fs.openSync(file, 'r'); } catch { return; }
    try {
      const now = fs.fstatSync(fd, { bigint: true });
      if (idOf(now) !== current.id) return; // rotated between the listing and here: the next poll finds it
      if (Number(now.size) < current.pos) current.pos = 0;
      const chunk = Buffer.alloc(64 * 1024);
      for (let n; (n = fs.readSync(fd, chunk, 0, chunk.length, current.pos)) > 0; current.pos += n) write(Buffer.from(chunk.subarray(0, n)));
    } finally { fs.closeSync(fd); }
  };
  while (follow && !signal?.aborted) {
    await delay(pollMs, undefined, { signal }).catch(() => {});
    files = list().map((file) => ({ file, st: stat(file) })).filter((f) => f.st);
    let at = files.findIndex((f) => idOf(f.st) === current?.id);
    if (at >= 0) drain(files[at].file);
    // Every file after the one just finished, in order (all of them when it is gone).
    for (at++; at < files.length; at++) {
      current = { id: idOf(files[at].st), pos: 0 };
      drain(files[at].file);
    }
  }
}
