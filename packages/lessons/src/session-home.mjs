// Where a session's log lives: its home (a mission) and its folder there. One
// resolver, shared by the session_log_write MCP tool and the checkpoint hook, so
// they never disagree on a folder (T-0118). Plain ESM, no heavy
// imports (the hooks load it); every function fails soft.
//
// The home, first match wins:
//   1. an explicit home from the caller (missions/<m>): the folder there that already records
//      this session, else a new one. A folder elsewhere that records it never replaces the
//      named home; it is returned as `elsewhere`, and the caller refuses the write;
//   2. a session folder that already records this session (summary.md, handoff.md or
//      interaction-log.md with its id): that folder;
//   3. the session's task: the presence record's `task`, else a task whose `sessions:`
//      lists the id. Its `links:` resolve to a mission: a path with a folder's exact name
//      first, then by folder name, the date-less slug, or the README's aliases/slug;
//   4. the parent session's home (presence `parent`, set by the session that started it);
//   5. the general mission (content/missions/general/sessions/).
//
// The pre-compaction checkpoint is not in content/: it is local machine state,
// <workspace>/.dodd/sessions/<session>/checkpoint.md (checkpointFile), beside the
// session's facts, so it is never committed (owner decision Q9). The summary skill
// folds what matters from it into summary.md.

import { trimTrailingSlashes } from "../../core-lib/src/trim-text.mjs";
import fs from "node:fs";
import path from "node:path";
import { listSessionFolders, logHead, parseSessionPath, sessionIdsInHead } from "./session-roots.mjs";
import { stateDirOf } from "./names.mjs";
import { readJson } from "./small.mjs";
import { stripTrailingComment } from "../../core-lib/src/linear-text.mjs";

/** The files whose frontmatter can name the session a folder belongs to. */
export const SESSION_FILES_WITH_ID = ["summary.md", "handoff.md", "interaction-log.md"];

/** A session's local checkpoint: <workspace>/.dodd/sessions/<session>/checkpoint.md. */
export function checkpointFile(ws, sessionId) {
  return path.join(stateDirOf(ws), "sessions", String(sessionId).replace(/[^A-Za-z0-9_-]/g, "_"), "checkpoint.md");
}
const ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const TASK_RE = /^T-\d{4,}$/;

/** The mission a session with no known home is filed under. */
export const GENERAL_MISSION = "general";

/** The README a workspace's general mission starts with (templates/workspace has the same file). */
export const GENERAL_MISSION_README = "---\ntype: mission\nstatus: active\nslug: general\ntags: []\n---\n\n# General\n\nSessions with no other mission are filed here.\n";

/** Is the folder reached through a link below content/? Nothing is written to such a folder.
 *  content/ itself may be a link. */
function behindLink(contentDir, s) {
  try {
    const at = path.join(fs.realpathSync.native(contentDir), ...s.rel.split("/"));
    return path.relative(at, fs.realpathSync.native(s.abs)) !== "";
  } catch {
    return true;
  }
}

/** The session folder whose log files record this id, or null: { rel, abs, name, parent }.
 *  With `home` (missions/<m>), only a folder of that home. A folder not behind a link wins;
 *  one behind a link is returned only when there is no other, and never with `noLinks`. A folder that has only the
 *  session's learnings.md counts when no other log names it. */
export function findSessionFolder(contentDir, sessionId, { home = null, noLinks = false } = {}) {
  if (!ID_RE.test(String(sessionId ?? ""))) return null;
  let linked = null, learned = null;
  for (const s of listSessionFolders(contentDir)) {
    if (home && s.parent.home !== home) continue;
    const named = (f) => sessionIdsInHead(logHead(path.join(s.abs, f))).includes(sessionId);
    if (SESSION_FILES_WITH_ID.some(named)) {
      if (!behindLink(contentDir, s)) return s;
      linked ??= s;
    } else if (!learned && named("learnings.md") && !behindLink(contentDir, s)) learned = s;
  }
  return (noLinks ? null : linked) ?? learned;
}

/** A home as the caller may name it: "missions/<m>". */
export function parseHome(home) {
  const h = trimTrailingSlashes(String(home ?? "").replace(/\\/g, "/").replace(/^content\//, ""));
  if (/^missions\/[^/._][^/]*$/.test(h)) return { kind: "mission", home: h, sessions: `${h}/sessions` };
  return null;
}

/** A named home with the mission folder's name as it is on disk. A file system that ignores
 *  letter case takes `missions/Remote` for `remote`, and the folder's own records must match. */
function asOnDisk(contentDir, named) {
  if (!named) return null;
  const given = named.home.slice("missions/".length);
  const missions = path.join(contentDir, "missions");
  try {
    const names = fs.readdirSync(missions);
    if (names.includes(given) || !fs.existsSync(path.join(missions, given))) return named;
    const real = names.find((n) => n.toLowerCase() === given.toLowerCase());
    return real ? parseHome(`missions/${real}`) : named;
  } catch {
    return named;
  }
}

function frontmatterOf(text) {
  return /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(String(text ?? ""))?.[1] ?? "";
}

/** A frontmatter scalar or flow/block list as strings (no YAML library: hooks load this). */
function fmList(fm, key) {
  const lines = fm.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = new RegExp(`^${key}:\\s*(.*)$`).exec(lines[i]);
    if (!m) continue;
    const inline = stripTrailingComment(m[1]).trim();
    const clean = (v) => v.trim().replace(/^["']|["']$/g, "");
    if (inline) return inline.replace(/^\[|\]$/g, "").split(",").map(clean).filter(Boolean);
    const out = [];
    for (let j = i + 1; j < lines.length && /^\s+-\s+/.test(lines[j]); j++) out.push(clean(lines[j].replace(/^\s+-\s+/, "")));
    return out;
  }
  return [];
}

/** The names in content/tasks, read at the first call and then kept ([] when the folder can't be read). One lookup
 *  hands this on to the next, so that the folder is read once at most. */
export function taskNames(contentDir) {
  let names;
  return () => {
    if (!names) {
      try {
        names = fs.readdirSync(path.join(contentDir, "tasks"));
      } catch {
        names = [];
      }
    }
    return names;
  };
}

/** The task file for an id (content/tasks/T-NNNN-*.md), or null. */
export function taskFile(contentDir, taskId, tasks = taskNames(contentDir)) {
  const name = tasks().find((f) => f.startsWith(`${taskId}-`) && f.endsWith(".md"));
  return name ? path.join(contentDir, "tasks", name) : null;
}

/** The task that lists this session in `sessions:`, or null (its id). Of several the one with the highest number. */
export function taskListing(contentDir, sessionId, tasks = taskNames(contentDir)) {
  const names = tasks().filter((f) => /^T-\d{4,}.*\.md$/.test(f));
  for (const f of names.sort().reverse()) {
    const fm = frontmatterOf(logHead(path.join(contentDir, "tasks", f)));
    if (fmList(fm, "sessions").includes(sessionId)) return f.replace(/^(T-\d{4,}).*$/, "$1");
  }
  return null;
}

/** The mission a link writes as a path, or "": missions/x, x/README#part, content/missions/x/README.md. It reads a link as
 *  slugsNamedBy (@dodd/tasks/derive) does, but takes a mission or its README only: no document inside it, no other folder,
 *  no absolute path and no "..". */
function missionInPath(link) {
  const target = /^(?:\[\[)?([^\]|#]*)/.exec(link)[1].trim().replace(/\\/g, "/").replace(/\.md$/i, "");
  if (target.startsWith("/")) return "";
  const parts = target.split("/").filter(Boolean);
  if (parts.length > 1 && /^(README|summary)$/i.test(parts.at(-1))) parts.pop();
  const name = parts.pop() ?? "";
  return /^((content\/)?missions)?$/i.test(parts.join("/")) && name !== ".." ? name.toLowerCase() : "";
}

/** A [[link]] (or a bare slug or path) to a mission folder: { kind, home, sessions } or null. */
export function resolveParentLink(contentDir, link) {
  const text = String(link ?? "").trim();
  // Without a path that is a folder's exact name (below), the whole text comes first: an alias may hold "/" or "#".
  const whole = text.replace(/^\[\[|\]\]$/g, "").split("|")[0].trim().toLowerCase();
  const inPath = missionInPath(text);
  const slugs = [whole, inPath].filter(Boolean);
  if (!slugs.length) return null;
  let names = [];
  try {
    names = fs.readdirSync(path.join(contentDir, "missions"), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("_")).map((d) => d.name);
  } catch {
    return null;
  }
  // A path with a folder's own name means that folder, also when another mission has the name without its date or as an alias.
  const exact = /[\\/]/.test(whole) ? names.find((n) => n.toLowerCase() === inPath) : null;
  if (exact) return { kind: "mission", home: `missions/${exact}`, sessions: `missions/${exact}/sessions` };
  for (const slug of slugs) for (const name of names) {
    const lower = name.toLowerCase();
    const bare = lower.replace(/^\d{4}-\d{2}-\d{2}-/, "");
    let hit = lower === slug || bare === slug;
    if (!hit) {
      const fm = frontmatterOf(logHead(path.join(contentDir, "missions", name, "README.md")));
      hit = [...fmList(fm, "aliases"), ...fmList(fm, "slug")].some((a) => a.toLowerCase() === slug);
    }
    if (hit) return { kind: "mission", home: `missions/${name}`, sessions: `missions/${name}/sessions` };
  }
  return null;
}

/** The home a task points to: its first link that resolves, else null. */
function homeOfTask(contentDir, taskId, tasks) {
  const file = taskFile(contentDir, taskId, tasks);
  if (!file) return null;
  const fm = frontmatterOf(logHead(file));
  for (const link of fmList(fm, "links")) {
    const h = resolveParentLink(contentDir, link);
    if (h) return { ...h, why: `task ${taskId} links ${link}` };
  }
  return null;
}

/**
 * Resolve where this session's log goes. Returns
 * { kind, home, sessions, folder?: { rel, abs, name }, elsewhere?, general?: true, why }: `folder`
 * when a folder already records the session (reuse it), else the caller creates one under
 * `sessions`. `elsewhere` is the folder that records the session outside the home the caller named
 * (a folder behind a link does not count: nothing can be written there).
 * `general` marks the fallback (the general mission, which may not exist yet).
 */
export function resolveSessionHome(ws, { sessionId, home = null, task = null, depth = 0, tasks = taskNames(path.join(ws, "content")) } = {}) {
  const contentDir = path.join(ws, "content");
  const named = home ? asOnDisk(contentDir, parseHome(home)) : null;
  if (named) {
    const folder = findSessionFolder(contentDir, sessionId, { home: named.home });
    if (folder) return { ...named, folder, why: "a folder in the named home already records this session" };
    const elsewhere = findSessionFolder(contentDir, sessionId, { noLinks: true });
    return { ...named, ...(elsewhere ? { elsewhere } : {}), why: "named by the caller" };
  }
  const existing = findSessionFolder(contentDir, sessionId);
  if (existing) return { kind: existing.parent.kind, home: existing.parent.home, sessions: existing.parent.sessions, folder: existing, why: "a folder already records this session" };
  const presence = ID_RE.test(String(sessionId ?? "")) ? readJson(path.join(stateDirOf(ws), "presence", `${sessionId}.json`)) : null;
  // The files are named T-0001: an id in small letters (an older presence record, a call) means the same task.
  const asId = (t) => [String(t ?? "").trim().toUpperCase()].find((v) => TASK_RE.test(v));
  const taskId = asId(task) ?? asId(presence?.task) ?? asId(taskListing(contentDir, sessionId, tasks));
  if (taskId) {
    const h = homeOfTask(contentDir, taskId, tasks);
    if (h) return h;
  }
  if (depth < 3 && presence?.parent && ID_RE.test(presence.parent) && presence.parent !== sessionId) {
    const p = resolveSessionHome(ws, { sessionId: presence.parent, depth: depth + 1, tasks });
    if (!p.general || p.folder) return { kind: p.kind, home: p.home, sessions: p.sessions, why: `the parent session ${presence.parent.slice(0, 8)}'s home` };
  }
  return { ...parseHome(`missions/${GENERAL_MISSION}`), general: true, why: "no task or parent: the general mission" };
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
