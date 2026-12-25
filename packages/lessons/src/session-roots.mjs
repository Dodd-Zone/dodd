// Where session folders live in a workspace's content/. A session is a folder holding
// summary.md (usually with learnings.md and interaction-log.md) under its mission:
//
//   missions/<mission>/sessions/<session>/
//
// Work with no known mission goes to the "general" mission (missions/general/).
//
// Every walker (the lesson and proposal intakes, the Stop hook, session tracking, doctor,
// the dashboard) goes through this module, so they agree on what a session is. A name
// starting with "_" (a template) is never a session or a parent.

import fs from "node:fs";
import path from "node:path";

/** The roots: one folder per parent, with the sessions in its `sessions/`. */
export const SESSION_ROOTS = [{ kind: "mission", parents: "missions" }];

/** The top-level content folders that hold sessions. */
export const SESSION_TOPS = ["missions"];

function subdirs(dir, noAliases, onError) {
  try {
    if (noAliases && path.relative(dir, fs.realpathSync.native(dir))) return [];
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
      .map((d) => d.name);
  } catch (e) {
    // Only "nothing there" is missing: a file in the place of a folder is damage.
    if (e.code !== "ENOENT") onError?.(e);
    return [];
  }
}

function parentOf(slug) {
  return { kind: "mission", slug, home: `missions/${slug}`, sessions: `missions/${slug}/sessions` };
}

/**
 * Every session folder under contentDir: { rel, abs, name, parent } where rel is
 * content-relative with forward slashes and parent is { kind: "mission", slug, home, sessions }.
 * A folder that is there and can't be listed is left out; `onError` hears of it.
 */
export function listSessionFolders(contentDir, { noAliases = false, onError } = {}) {
  const out = [];
  const push = (parent, name) => {
    const rel = `${parent.sessions}/${name}`;
    out.push({ rel, abs: path.join(contentDir, ...rel.split("/")), name, parent });
  };
  for (const root of SESSION_ROOTS) {
    for (const slug of subdirs(path.join(contentDir, ...root.parents.split("/")), noAliases, onError)) {
      const parent = parentOf(slug);
      for (const name of subdirs(path.join(contentDir, ...parent.sessions.split("/")), noAliases, onError)) push(parent, name);
    }
  }
  return out;
}

const PATTERNS = [{ kind: "mission", re: /^missions\/([^/]+)\/sessions\/([^/]+)(?:\/(.*))?$/ }];

/**
 * The session a content-relative path is in (the folder itself or a file below it), or
 * null: { rel, name, parent, rest } where rest is the path inside the session ("" for
 * the folder). Accepts backslashes and a leading "content/".
 */
export function parseSessionPath(p) {
  const rel = String(p).replace(/\\/g, "/").replace(/^\.?\//, "").replace(/^content\//, "");
  for (const { re } of PATTERNS) {
    const m = re.exec(rel);
    if (!m) continue;
    const [, slug, name, rest = ""] = m;
    if (name.startsWith("_") || slug.startsWith("_")) return null;
    const parent = parentOf(slug);
    return { rel: `${parent.sessions}/${name}`, name, parent, rest };
  }
  return null;
}

/**
 * The frontmatter keys a session log records its session id under. `session_id` (or the list
 * `session_ids`) is the one key logs write; the harness-named keys are what the SessionStart
 * hook told sessions to write before, and stay readable: old logs are never migrated.
 */
export const SESSION_ID_KEYS = ["session_id", "session_ids", "claude_session", "codex_session", "antigravity_session"];

const SESSION_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
/** The line terminators `.` does not match: a row holding one after its key has no inline value. */
const LINE_END_RE = /[\r\n\u2028\u2029]/;

/** The text after `<id key>:` on a row, without its leading whitespace, or null when the row
 *  is not an id row or that text holds a line terminator. Plain string steps, so the cost is
 *  linear in the row's length. */
function idRowValue(row) {
  for (const key of SESSION_ID_KEYS) {
    if (!row.startsWith(key) || row.charCodeAt(key.length) !== 58) continue; // ":"
    const rest = row.slice(key.length + 1).trimStart();
    return LINE_END_RE.test(rest) ? null : rest;
  }
  return null;
}

/** A value without its trailing YAML comment: everything from the whitespace before the first
 *  `#` that follows whitespace is dropped (the caller trims that whitespace). Linear. */
function withoutComment(value) {
  for (let at = value.indexOf("#", 1); at !== -1; at = value.indexOf("#", at + 1)) {
    if (/\s/.test(value[at - 1])) return value.slice(0, at);
  }
  return value;
}

/** How much of a log is read for its frontmatter, and how much when that isn't closed by then (many tags or sessions). */
const HEAD_BYTES = 8192, LONG_HEAD_BYTES = 131_072;

/** The beginning of a log, with its whole frontmatter, or "" when it can't be read. Every reader that looks for a log by its
 *  session uses this one: a log that one of them misses is saved a second time. */
export function logHead(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const read = (n) => {
      const buf = Buffer.alloc(n);
      return buf.toString("utf8", 0, fs.readSync(fd, buf, 0, n, 0));
    };
    const head = read(HEAD_BYTES);
    return /^\uFEFF?---\r?\n/.test(head) && !head.includes("\n---") ? read(LONG_HEAD_BYTES) : head;
  } catch {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** The session ids in a markdown file's frontmatter (pass its text or its logHead), under any SESSION_ID_KEYS key:
 *  `key: <id>`, `key: [a, b]`, or a block list. Some editors put a byte-order mark first. */
export function sessionIdsInHead(head) {
  const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(String(head ?? ""))?.[1];
  if (!fm) return [];
  const lines = fm.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const value = idRowValue(lines[i]);
    if (value === null) continue;
    const inline = withoutComment(value).trim(); // a trailing YAML comment is not part of the id
    if (inline) {
      out.push(...inline.replace(/^\[|\]$/g, "").split(",").map((v) => v.trim().replace(/^["']|["']$/g, "")));
    } else {
      for (let j = i + 1; j < lines.length && /^\s+-\s+/.test(lines[j]); j++) {
        out.push(lines[j].replace(/^\s+-\s+/, "").trim().replace(/^["']|["']$/g, ""));
      }
    }
  }
  return [...new Set(out.filter((id) => SESSION_ID_RE.test(id)))];
}

/** A short label for a session's parent: the mission slug. */
export function parentLabel(parent) {
  return parent.slug;
}
