// Task context for the model advisor (model-advisor.mjs): what the prompt points
// at beyond its own words. Local files only, read when an advisor check is due.
//
//   task      a Dodd task named in the prompt (T-0123) or linked to the session in
//             its presence record: <workspace>/content/tasks/T-0123-*.md
//             frontmatter (priority, project, labels, estimate, status) and brief size.
//   risk      paths named in the prompt against the review tiers of docs/worktrees.md:
//             T4 for a built-in risky path or a profile `review.high-risk` glob
//             (<workspace>/profiles/*.yaml), T0 when every path is docs or content.
//   author    for a review: who wrote the work under review, from the prompt
//             ("written by Codex") or a presence record whose branch the prompt names.
//
// Never throws: every reader returns null on a missing or odd file.

import fs from "node:fs";
import path from "node:path";
import { authorPattern, authorVendor, defaultCatalog } from "../../../packages/core-lib/src/models.mjs";

const TASK_RE = /\bT-(\d{4,5})\b/;
const WORK_VERB_RE = /\b(work on|pick up|start( on)?|do|implement|tackle|continue( with| on)?|finish|handle|take on|resume|ship|build|fix)\b/i;

function readText(file, max = 64 * 1024) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    const fd = fs.openSync(file, "r");
    try {
      const n = Math.min(st.size, max);
      const buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, 0);
      return buf.toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/** The YAML-ish frontmatter fields the advisor needs: scalars and simple `- item` lists. */
export function parseTaskFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(String(text ?? ""));
  if (!m) return null;
  const fm = {};
  let listKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && listKey) {
      fm[listKey].push(item[1].trim().replace(/^["']|["']$/g, ""));
      continue;
    }
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) {
      listKey = null;
      continue;
    }
    const v = kv[2].trim();
    if (v === "") {
      fm[kv[1]] = [];
      listKey = kv[1];
    } else {
      fm[kv[1]] = v.replace(/^["']|["']$/g, "");
      listKey = null;
    }
  }
  return { fm, body: m[2] ?? "" };
}

function linkedTask(home, sessionId) {
  if (!sessionId || !/^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$/.test(sessionId)) return null;
  try {
    const rec = JSON.parse(fs.readFileSync(path.join(home, ".dodd", "presence", `${sessionId}.json`), "utf8"));
    return typeof rec?.task === "string" && TASK_RE.test(rec.task) ? TASK_RE.exec(rec.task)[0] : null;
  } catch {
    return null;
  }
}

/**
 * { id, title, priority, project, labels, estimate, status, briefChars, named, workVerb } for
 * the task the prompt names (else the session's linked task), or null.
 */
export function taskContext(home, prompt, sessionId = null) {
  if (!home) return null;
  const named = TASK_RE.exec(String(prompt ?? ""));
  const id = named ? named[0] : linkedTask(home, sessionId);
  if (!id) return null;
  const dir = path.join(home, "content", "tasks");
  let file = null;
  try {
    file = fs.readdirSync(dir).find((n) => (n === `${id}.md` || n.startsWith(`${id}-`)) && n.endsWith(".md")) ?? null;
  } catch {
    return null;
  }
  if (!file) return null;
  const parsed = parseTaskFrontmatter(readText(path.join(dir, file)));
  if (!parsed) return null;
  const { fm, body } = parsed;
  const labels = [fm.labels ?? []].flat().map((l) => String(l).toLowerCase()); // "labels: urgent" is a list of one, as in the dashboard
  return {
    id,
    title: typeof fm.title === "string" ? fm.title.slice(0, 120) : null,
    priority: typeof fm.priority === "string" ? fm.priority.toLowerCase() : null,
    project: typeof fm.project === "string" ? fm.project : null,
    labels,
    estimate: typeof fm.estimate === "string" ? fm.estimate : null,
    status: typeof fm.status === "string" ? fm.status : null,
    briefChars: body.trim().length,
    named: !!named,
    workVerb: WORK_VERB_RE.test(String(prompt ?? "")),
  };
}

/** "1-2 days" -> "long", "30 min" -> "short", "2h" -> "medium"; else null. */
export function estimateWeight(estimate) {
  const s = String(estimate ?? "").toLowerCase();
  if (!s) return null;
  if (/\b(day|days|week|weeks|d)\b/.test(s) || /\d\s*d\b/.test(s)) return "long";
  if (/\b(hours?|hrs?|h)\b/.test(s) || /\d\s*h\b/.test(s)) {
    const n = parseFloat(s);
    return Number.isFinite(n) && n >= 2 ? "long" : "medium";
  }
  if (/\b(min|mins|minutes?|m)\b/.test(s)) return "short";
  return null;
}

// ---------------------------------------------------------------------------
// Risk tier of the paths a prompt names

const PATH_TOKEN_RE = /(?:^|[\s`'"(\[])((?:\.{0,2}\/)?[\w.@-]+(?:\/[\w.@*-]+)+\/?|[\w.-]+\.(?:mjs|cjs|js|jsx|ts|tsx|yml|yaml|json|md|toml|sh|ps1|py|go|rs|sql))(?=$|[\s`'"),:;\]])/g;

/** Built-in T4 paths (docs/worktrees.md, "Review tiers"). */
export const BUILTIN_HIGH_RISK = [
  { re: /(^|\/)\.github\//, why: "CI config (.github/)" },
  { re: /(^|\/)(\.gitlab-ci\.yml|\.circleci\/|azure-pipelines\.yml|Jenkinsfile)/, why: "CI config" },
  { re: /(^|\/)migrations\//, why: "workspace migrations" },
  { re: /(^|[/_.-])(auth|oauth|sso|saml|jwt|login|credentials|secrets)([/_.-]|$)/i, why: "an auth or secrets path" },
  { re: /(^|\/)\.env(?!\.example)(\.|$)/, why: "an env file" },
  { re: /(^|\/)git-guard[^/]*$/, why: "the git guard" },
];
const DOCS_RE = /(^|\/)(docs|content)\/|\.(md|txt|rst)$/i;

/** Paths named in the prompt's prose, normalised to forward slashes, at most 20. */
export function promptPaths(prose) {
  const out = new Set();
  for (const m of String(prose ?? "").matchAll(PATH_TOKEN_RE)) {
    const p = m[1].replace(/\\/g, "/").replace(/^\.\//, "");
    if (/^https?:/i.test(p) || /^\d+(\.\d+)+$/.test(p) || p.length > 200) continue;
    out.add(p);
    if (out.size >= 20) break;
  }
  return [...out];
}

/** A glob (`**`, `*`, `?`) as a regex anchored at a path-segment boundary. */
export function globToRegExp(glob) {
  let re = "";
  const g = String(glob).replace(/\\/g, "/");
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*" && g[i + 1] === "*") {
      re += ".*";
      i++;
      if (g[i + 1] === "/") i++;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`(^|/)${re}$`);
}

/** Every `review.high-risk` glob in <workspace>/profiles/*.yaml (line-based: `high-risk:` then `- "glob"` items). */
export function profileHighRiskGlobs(home) {
  const dir = path.join(home ?? "", "profiles");
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((n) => /\.ya?ml$/.test(n)).map((n) => path.join(dir, n));
  } catch {
    // New workspaces may have no legacy profiles folder.
  }
  const projects = path.join(home ?? "", "content", "projects");
  try {
    files.push(...fs.readdirSync(projects, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith("_") && !entry.name.startsWith(".")).map((entry) => path.join(projects, entry.name, "project.yaml")));
  } catch {
    // No project folder yet.
  }
  files.push(path.join(home ?? "", ".dodd", "machine.yaml"));
  const globs = [];
  for (const file of files.slice(0, 41)) {
    const text = readText(file, 128 * 1024);
    if (!text) continue;
    let indent = null;
    for (const line of text.split(/\r?\n/)) {
      const head = /^(\s*)high-risk:\s*(\[(.*)\])?\s*$/.exec(line);
      if (head) {
        if (head[2]) for (const g of head[3].split(",")) g.trim() && globs.push(g.trim().replace(/^["']|["']$/g, ""));
        else indent = head[1].length;
        continue;
      }
      if (indent === null) continue;
      const item = /^(\s*)-\s*(.+?)\s*(#.*)?$/.exec(line);
      if (item && item[1].length > indent) globs.push(item[2].replace(/^["']|["']$/g, ""));
      else if (line.trim()) indent = null;
    }
  }
  return [...new Set(globs)].slice(0, 200);
}

/** { tier: "T4" | "T0" | null, paths, reasons } for the paths the prompt names. */
export function riskContext(home, prose) {
  const paths = promptPaths(prose);
  if (!paths.length) return null;
  const reasons = [];
  const globs = home ? profileHighRiskGlobs(home).map((g) => ({ g, re: globToRegExp(g) })) : [];
  for (const p of paths) {
    const hit = BUILTIN_HIGH_RISK.find((r) => r.re.test(p));
    if (hit) reasons.push(`${p}: ${hit.why}`);
    else {
      const g = globs.find((x) => x.re.test(p) || x.re.test(`${p.replace(/\/$/, "")}/x`));
      if (g) reasons.push(`${p}: high-risk glob ${g.g}`);
    }
  }
  if (reasons.length) return { tier: "T4", paths, reasons: reasons.slice(0, 3) };
  if (paths.every((p) => DOCS_RE.test(p))) return { tier: "T0", paths, reasons: ["docs or content only"] };
  return { tier: null, paths, reasons: [] };
}

// ---------------------------------------------------------------------------
// Who wrote the work under review (aliases loaded from models.json)

export function familyOfAuthor(s, catalog = defaultCatalog()) {
  return authorVendor(s, catalog);
}

/** { family: "claude" | "gpt" | "gemini", source } for the work under review, or null. */
export function reviewAuthor(home, prose, sessionId = null, catalog = defaultCatalog()) {
  const re = authorPattern(catalog);
  const m = re ? re.exec(String(prose ?? "")) : null;
  if (m) return { family: familyOfAuthor(m[1], catalog), source: "prompt" };
  if (!home) return null;
  const dir = path.join(home, ".dodd", "presence");
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".json")).slice(0, 80);
  } catch {
    return null;
  }
  const text = String(prose ?? "");
  for (const n of names) {
    if (sessionId && n === `${sessionId}.json`) continue;
    let rec;
    try {
      rec = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8"));
    } catch {
      continue;
    }
    const branch = typeof rec?.branch === "string" ? rec.branch : "";
    const wt = typeof rec?.worktree === "string" ? path.basename(rec.worktree) : "";
    const named = (branch.length >= 4 && !/^(main|master|stage)$/.test(branch) && text.includes(branch)) || (wt.length >= 4 && text.includes(wt));
    if (!named) continue;
    const fam = rec.harness === "codex" ? "gpt" : rec.harness === "claude-code" || rec.harness === "claude" ? "claude" : null;
    if (fam) return { family: fam, source: "presence" };
  }
  return null;
}

/** Everything above for one prompt. */
export function enrich(home, prompt, prose, sessionId = null) {
  const safe = (fn) => {
    try {
      return fn();
    } catch {
      return null;
    }
  };
  return {
    task: safe(() => taskContext(home, prompt, sessionId)),
    risk: safe(() => riskContext(home, prose)),
    author: safe(() => reviewAuthor(home, prose, sessionId)),
  };
}
