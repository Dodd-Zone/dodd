// Where a session's log lives: its home (a mission, an initiative or the meta area) and
// its folder there. One resolver, shared by the session_log_write MCP tool and the
// checkpoint hook, so they never disagree on a folder (T-0118). Plain ESM, no heavy
// imports (the hooks load it); every function fails soft.
//
// The home, first match wins:
//   1. a session folder that already records this session (summary.md, handoff.md or
//      interaction-log.md with its id): that folder;
//   2. an explicit home from the caller (missions/<m>, meta/initiatives/<i>, meta);
//   3. the session's task: the presence record's `task`, else a task whose `sessions:`
//      lists the id. Its `links:` resolve to a mission or initiative (by folder name,
//      the date-less slug, or the README's aliases/slug); else project META -> meta;
//   4. the parent session's home (presence `parent`, set by the session that started it);
//   5. meta (content/meta/sessions/).
//
// The pre-compaction checkpoint is not in content/: it is local machine state,
// <workspace>/.dodd/sessions/<session>/checkpoint.md (checkpointFile), beside the
// session's facts, so it is never committed (owner decision Q9). The summary skill
// folds what matters from it into summary.md.

import fs from "node:fs";
import path from "node:path";
import { listSessionFolders, parseSessionPath, sessionIdsInHead } from "./session-roots.mjs";
import { stateDirOf } from "./names.mjs";

/** The files whose frontmatter can name the session a folder belongs to. */
export const SESSION_FILES_WITH_ID = ["summary.md", "handoff.md", "interaction-log.md"];

/** A session's local checkpoint: <workspace>/.dodd/sessions/<session>/checkpoint.md. */
export function checkpointFile(ws, sessionId) {
  return path.join(stateDirOf(ws), "sessions", String(sessionId).replace(/[^A-Za-z0-9_-]/g, "_"), "checkpoint.md");
}
const ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const TASK_RE = /^T-\d{4,}$/;

function head(file, n = 2000) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(n);
    return buf.toString("utf8", 0, fs.readSync(fd, buf, 0, n, 0));
  } catch {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** The session folder whose log files record this id, or null: { rel, abs, name, parent }. */
export function findSessionFolder(contentDir, sessionId) {
  if (!ID_RE.test(String(sessionId ?? ""))) return null;
  for (const s of listSessionFolders(contentDir)) {
    for (const f of SESSION_FILES_WITH_ID) {
      const h = head(path.join(s.abs, f));
      if (h && sessionIdsInHead(h).includes(sessionId)) return s;
    }
  }
  return null;
}

/** A home as the caller may name it: "missions/<m>", "meta/initiatives/<i>" or "meta". */
export function parseHome(home) {
  const h = String(home ?? "").replace(/\\/g, "/").replace(/^content\//, "").replace(/\/+$/, "");
  if (h === "meta") return { kind: "meta", home: "meta", sessions: "meta/sessions" };
  let m = /^missions\/([^/._][^/]*)$/.exec(h);
  if (m) return { kind: "mission", home: h, sessions: `${h}/sessions` };
  m = /^meta\/initiatives\/([^/._][^/]*)$/.exec(h);
  if (m) return { kind: "initiative", home: h, sessions: `${h}/sessions` };
  return null;
}

function frontmatterOf(text) {
  return /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text ?? ""))?.[1] ?? "";
}

/** A frontmatter scalar or flow/block list as strings (no YAML library: hooks load this). */
function fmList(fm, key) {
  const lines = fm.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = new RegExp(`^${key}:\\s*(.*)$`).exec(lines[i]);
    if (!m) continue;
    const inline = m[1].replace(/\s+#.*$/, "").trim();
    const clean = (v) => v.trim().replace(/^["']|["']$/g, "");
    if (inline) return inline.replace(/^\[|\]$/g, "").split(",").map(clean).filter(Boolean);
    const out = [];
    for (let j = i + 1; j < lines.length && /^\s+-\s+/.test(lines[j]); j++) out.push(clean(lines[j].replace(/^\s+-\s+/, "")));
    return out;
  }
  return [];
}

/** The task file for an id (content/tasks/T-NNNN-*.md), or null. */
function taskFile(contentDir, taskId) {
  try {
    const name = fs.readdirSync(path.join(contentDir, "tasks")).find((f) => f.startsWith(`${taskId}-`) && f.endsWith(".md"));
    return name ? path.join(contentDir, "tasks", name) : null;
  } catch {
    return null;
  }
}

/** The task that lists this session in `sessions:`, or null (its id). */
function taskListing(contentDir, sessionId) {
  let names = [];
  try {
    names = fs.readdirSync(path.join(contentDir, "tasks")).filter((f) => /^T-\d{4,}.*\.md$/.test(f));
  } catch {
    return null;
  }
  for (const f of names.sort().reverse()) {
    const fm = frontmatterOf(head(path.join(contentDir, "tasks", f), 6000));
    if (fmList(fm, "sessions").includes(sessionId)) return f.replace(/^(T-\d{4,}).*$/, "$1");
  }
  return null;
}

/** A [[link]] (or a bare slug) to a mission or initiative folder: { kind, home, sessions } or null. */
export function resolveParentLink(contentDir, link) {
  const slug = String(link ?? "").replace(/^\[\[|\]\]$/g, "").split("|")[0].trim().toLowerCase();
  if (!slug) return null;
  const roots = [
    { kind: "mission", dir: "missions" },
    { kind: "initiative", dir: "meta/initiatives" },
  ];
  for (const r of roots) {
    let names = [];
    try {
      names = fs.readdirSync(path.join(contentDir, ...r.dir.split("/")), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("_")).map((d) => d.name);
    } catch {
      continue;
    }
    for (const name of names) {
      const lower = name.toLowerCase();
      const bare = lower.replace(/^\d{4}-\d{2}-\d{2}-/, "");
      let hit = lower === slug || bare === slug;
      if (!hit) {
        const fm = frontmatterOf(head(path.join(contentDir, ...r.dir.split("/"), name, "README.md")));
        hit = [...fmList(fm, "aliases"), ...fmList(fm, "slug")].some((a) => a.toLowerCase() === slug);
      }
      if (hit) return { kind: r.kind, home: `${r.dir}/${name}`, sessions: `${r.dir}/${name}/sessions` };
    }
  }
  return null;
}

/** The home a task points to: its first link that resolves, else meta for project META, else null. */
function homeOfTask(contentDir, taskId) {
  const file = taskFile(contentDir, taskId);
  if (!file) return null;
  const fm = frontmatterOf(head(file, 6000));
  for (const link of fmList(fm, "links")) {
    const h = resolveParentLink(contentDir, link);
    if (h) return { ...h, why: `task ${taskId} links ${link}` };
  }
  const project = fmList(fm, "project")[0];
  if (project && project.toUpperCase() === "META") return { ...parseHome("meta"), why: `task ${taskId} is in project META` };
  return null;
}

/**
 * Resolve where this session's log goes. Returns
 * { kind, home, sessions, folder?: { rel, abs, name }, why }: `folder` when a folder
 * already records the session (reuse it), else the caller creates one under `sessions`.
 */
export function resolveSessionHome(ws, { sessionId, home = null, task = null, depth = 0 } = {}) {
  const contentDir = path.join(ws, "content");
  const existing = findSessionFolder(contentDir, sessionId);
  if (existing) return { kind: existing.parent.kind, home: existing.parent.home, sessions: existing.parent.sessions, folder: existing, why: "a folder already records this session" };
  if (home) {
    const h = parseHome(home);
    if (h) return { ...h, why: "named by the caller" };
  }
  const presence = ID_RE.test(String(sessionId ?? "")) ? readJson(path.join(stateDirOf(ws), "presence", `${sessionId}.json`)) : null;
  const taskId = [task, presence?.task, taskListing(contentDir, sessionId)].find((t) => TASK_RE.test(String(t ?? "")));
  if (taskId) {
    const h = homeOfTask(contentDir, taskId);
    if (h) return h;
  }
  if (depth < 3 && presence?.parent && ID_RE.test(presence.parent) && presence.parent !== sessionId) {
    const p = resolveSessionHome(ws, { sessionId: presence.parent, depth: depth + 1 });
    if (p.kind !== "meta" || p.folder) return { kind: p.kind, home: p.home, sessions: p.sessions, why: `the parent session ${presence.parent.slice(0, 8)}'s home` };
  }
  return { ...parseHome("meta"), why: "no task or parent: the meta area" };
}

/** A new session folder's name: <date>-<slug> (or <date>-s-<id8>), with -2, -3 when taken. */
export function newSessionFolderName(contentDir, sessionsRel, { date, slug = null, sessionId }) {
  const base = `${date}-${slug ? String(slug).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) : `s-${String(sessionId).slice(0, 8)}`}`;
  for (let n = 1; n < 100; n++) {
    const name = n === 1 ? base : `${base}-${n}`;
    if (!fs.existsSync(path.join(contentDir, ...sessionsRel.split("/"), name))) return name;
  }
  return `${base}-${Date.now()}`;
}

/** Is `rel` (content-relative) a session folder path a tool may write into? */
export function isWritableSessionFolder(rel) {
  const p = parseSessionPath(rel);
  return !!p && p.rest === "" && !p.name.startsWith("_");
}
