// Where session folders live in a workspace's content/. A session is a folder holding
// summary.md (usually with learnings.md and interaction-log.md) under one of these roots:
//
//   missions/<mission>/sessions/<session>/              work, filed under its mission
//   meta/initiatives/<initiative>/sessions/<session>/   Dodd's own projects
//   meta/sessions/<session>/                            Dodd's own work with no initiative
//   meta/reviews/<session>/                             improvement reviews (report.md beside the log)
//
// Every walker (the lesson and proposal intakes, the Stop hook, session tracking, doctor,
// the dashboard) goes through this module, so they agree on what a session is. A name
// starting with "_" (a template) is never a session or a parent.

import fs from "node:fs";
import path from "node:path";

/**
 * The roots, in listing order. `parents` roots hold one folder per parent with the
 * sessions in its `sessions/`; the others hold the sessions directly.
 */
export const SESSION_ROOTS = [
  { kind: "mission", parents: "missions" },
  { kind: "initiative", parents: "meta/initiatives" },
  { kind: "meta", dir: "meta/sessions" },
  { kind: "review", dir: "meta/reviews" },
];

/** The top-level content folders that hold sessions. */
export const SESSION_TOPS = ["missions", "meta"];

function subdirs(dir, noAliases) {
  try {
    if (noAliases && path.relative(dir, fs.realpathSync.native(dir))) return [];
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
      .map((d) => d.name);
  } catch {
    return [];
  }
}

function parentOf(kind, slug) {
  if (kind === "mission") return { kind, slug, home: `missions/${slug}`, sessions: `missions/${slug}/sessions` };
  if (kind === "initiative") return { kind, slug, home: `meta/initiatives/${slug}`, sessions: `meta/initiatives/${slug}/sessions` };
  if (kind === "review") return { kind, slug: "meta", home: "meta", sessions: "meta/reviews" };
  return { kind: "meta", slug: "meta", home: "meta", sessions: "meta/sessions" };
}

/**
 * Every session folder under contentDir: { rel, abs, name, parent } where rel is
 * content-relative with forward slashes and parent is
 * { kind: mission|initiative|meta|review, slug, home, sessions }. For meta and review
 * sessions the slug is "meta" and home is "meta" (its README is the index).
 */
export function listSessionFolders(contentDir, { noAliases = false } = {}) {
  const out = [];
  const push = (parent, name) => {
    const rel = `${parent.sessions}/${name}`;
    out.push({ rel, abs: path.join(contentDir, ...rel.split("/")), name, parent });
  };
  for (const root of SESSION_ROOTS) {
    if (root.parents) {
      for (const slug of subdirs(path.join(contentDir, ...root.parents.split("/")), noAliases)) {
        const parent = parentOf(root.kind, slug);
        for (const name of subdirs(path.join(contentDir, ...parent.sessions.split("/")), noAliases)) push(parent, name);
      }
    } else {
      const parent = parentOf(root.kind);
      for (const name of subdirs(path.join(contentDir, ...root.dir.split("/")), noAliases)) push(parent, name);
    }
  }
  return out;
}

const PATTERNS = [
  { kind: "mission", re: /^missions\/([^/]+)\/sessions\/([^/]+)(?:\/(.*))?$/ },
  { kind: "initiative", re: /^meta\/initiatives\/([^/]+)\/sessions\/([^/]+)(?:\/(.*))?$/ },
  { kind: "meta", re: /^meta\/sessions\/()([^/]+)(?:\/(.*))?$/ },
  { kind: "review", re: /^meta\/reviews\/()([^/]+)(?:\/(.*))?$/ },
];

/**
 * The session a content-relative path is in (the folder itself or a file below it), or
 * null: { rel, name, parent, rest } where rest is the path inside the session ("" for
 * the folder). Accepts backslashes and a leading "content/".
 */
export function parseSessionPath(p) {
  const rel = String(p).replace(/\\/g, "/").replace(/^\.?\//, "").replace(/^content\//, "");
  for (const { kind, re } of PATTERNS) {
    const m = re.exec(rel);
    if (!m) continue;
    const [, slug, name, rest = ""] = m;
    if (name.startsWith("_") || (slug && slug.startsWith("_"))) return null;
    const parent = parentOf(kind, slug || undefined);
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
const KEY_LINE_RE = new RegExp(`^(?:${SESSION_ID_KEYS.join("|")}):\\s*(.*)$`);

/** The session ids in a markdown file's frontmatter (pass its head: the first 2000 characters
 *  are enough), under any SESSION_ID_KEYS key: `key: <id>`, `key: [a, b]`, or a block list. */
export function sessionIdsInHead(head) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(head ?? ""))?.[1];
  if (!fm) return [];
  const lines = fm.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = KEY_LINE_RE.exec(lines[i]);
    if (!m) continue;
    const inline = m[1].replace(/\s+#.*$/, "").trim(); // a trailing YAML comment is not part of the id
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

/** A short label for a session's parent: the mission or initiative slug, "meta", or "meta reviews". */
export function parentLabel(parent) {
  if (parent.kind === "review") return "meta reviews";
  return parent.slug;
}
