// What a home of an agent tool holds: its session files, and for the Providers page its state, their number, the newest change and
// on which days sessions were made.
// The dashboard counts with it for the tabs of Sessions (through lib/data/session-homes.ts), and read-home.cjs runs it on its own for
// Providers. Plain CommonJS, because that child process has no build step. Types: home-files.d.cts. It only reads.
"use strict";

const fs = require("node:fs");
const path = require("node:path");

/** The session folder of each harness, inside its home. */
const TRANSCRIPT_DIR = { claude: "projects", codex: "sessions", antigravity: path.join("antigravity", "brain") };

const codeOf = (err) => err?.code ?? "unknown";
const isGone = (err) => codeOf(err) === "ENOENT" || codeOf(err) === "ENOTDIR";

/** The session files of a home, by listing folders only: Claude Code's projects/<project>/<id>.jsonl, Codex's
 *  sessions/YYYY/MM/DD/rollout-*.jsonl, Antigravity's brain/<id>/.system_generated/logs/transcript.jsonl. */
function sessionFiles(agent, home) {
  const out = { files: [], unread: 0, links: 0 };
  const root = path.join(home, TRANSCRIPT_DIR[agent]);
  const list = (dir) => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      if (dir === root) out.fault = codeOf(err);
      else if (!isGone(err)) out.unread++;
      return [];
    }
  };
  const walkCodex = (dir, depth) => {
    for (const e of list(dir)) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) out.links++; // no reader of sessions follows one
      else if (e.isDirectory() && depth < 4) walkCodex(p, depth + 1);
      else if (e.isFile() && e.name.startsWith("rollout-") && e.name.endsWith(".jsonl")) out.files.push(p);
    }
  };
  if (agent === "codex") {
    walkCodex(root, 0);
    return out;
  }
  for (const d of list(root)) {
    if (agent === "claude" && d.isSymbolicLink()) out.links++;
    if (!d.isDirectory()) continue;
    const dir = path.join(root, d.name);
    if (agent === "claude") {
      for (const f of list(dir)) {
        if (!f.name.endsWith(".jsonl")) continue;
        if (f.isSymbolicLink()) out.links++;
        else out.files.push(path.join(dir, f.name));
      }
      continue;
    }
    const file = path.join(dir, ".system_generated", "logs", "transcript.jsonl");
    try {
      fs.statSync(file);
      out.files.push(file);
    } catch (err) {
      if (!isGone(err)) out.unread++;
    }
  }
  return out;
}

/** The home holds the harness's session folder, so the Sessions page reads it. */
const holdsSessions = (agent, home) => fs.existsSync(path.join(home, TRANSCRIPT_DIR[agent]));

const nothing = (state, used = false) => ({ state, used, sessions: null, last: null, first: null, unread: 0, links: 0, untimed: 0, made: [], undated: 0 });

/** So many days with new sessions are told of; the page shows fewer rows than that over all homes together. */
const DAYS_TOLD = 8;

/** What a home is and holds. Each folder is listed once and no file is opened. A session can be taken up again in an old file, and
 *  neither its name nor its folder's time says so: every file is asked for its time, once. */
function readHome(agent, home) {
  try {
    if (!fs.statSync(home).isDirectory()) return nothing("unreadable");
  } catch (err) {
    return nothing(isGone(err) ? "missing" : "unreadable");
  }
  const used = holdsSessions(agent, home);
  const { files, fault, unread, links } = sessionFiles(agent, home);
  if (fault) return nothing(fault === "ENOENT" ? "noSessionFolder" : "unreadable", used);
  if (!files.length && unread) return nothing("unreadable", used);
  let last = null;
  let first = null;
  let untimed = 0;
  let undated = 0;
  const days = new Map(); // a day of this computer, to how many sessions were made then and when the last of them
  for (const file of files) {
    try {
      const { mtimeMs, birthtimeMs } = fs.statSync(file);
      last = Math.max(last ?? 0, mtimeMs);
      // A copied file keeps the time of its last change and is made anew: the earlier of the two is the older word on it.
      const began = birthtimeMs > 0 ? Math.min(birthtimeMs, mtimeMs) : mtimeMs;
      first = Math.min(first ?? began, began);
      // When the file was made in this home. A file system that doesn't keep it says 0.
      if (!(birthtimeMs > 0)) { undated++; continue; }
      const key = new Date(birthtimeMs).toDateString();
      const day = days.get(key) ?? days.set(key, { at: 0, count: 0 }).get(key);
      day.at = Math.max(day.at, birthtimeMs);
      day.count++;
    } catch (err) {
      if (!isGone(err)) untimed++; // else it went away since it was listed
    }
  }
  const made = [...days.values()].sort((a, b) => b.at - a.at).slice(0, DAYS_TOLD);
  return { state: "readable", used, sessions: files.length, last, first, unread, links, untimed, made, undated };
}

module.exports = { TRANSCRIPT_DIR, holdsSessions, sessionFiles, readHome, nothing };
