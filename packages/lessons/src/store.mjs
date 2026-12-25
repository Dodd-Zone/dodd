// Dodd lessons: one file per lesson under <workspace>/content/vault/lessons/<id>/README.md,
// matched against the session (start, prompt, tool call) and injected by the plugin hooks.
//
// Plain ESM with no build step: hooks run on every prompt and tool call, so startup
// cost matters, and tsx would add a few hundred milliseconds each time. The dashboard
// compiles this package like the TS ones (transpilePackages); types are in index.d.ts.
// The only dependency is `yaml`, loaded lazily so a hook that hits the index cache
// never pays for it. Everything here fails open: a missing workspace, store or parser
// means "no lessons", never an error in the user's session.
//
// Machine state (rebuildable, safe to delete) lives in <workspace>/.dodd/lessons/:
//   index.json        parsed lessons, keyed by each file's mtime and size
//   fired.jsonl       one line per injection (the success measure reads this)
//   sessions/<k>.json lesson ids already injected for one session + agent

import { HEADER_TOO_LARGE, isHeaderTooLarge, readData, splitFrontmatter } from "../../core-lib/src/frontmatter.mjs";
import { trimTrailingSlashes } from "../../core-lib/src/trim-text.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hasWorkspaceConfig, stateDirOf } from "./names.mjs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { APPROVAL_TEXT_MAX, activationRecord, entryProblem, readActivationState, recordDigest, servedFrontmatter } from "./activation.mjs";
import { writeFileAtomic } from "../../core-lib/src/fs-atomic.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** The core checkout: packages/lessons/src -> <core>. */
export const CORE_ROOT = path.resolve(HERE, "..", "..", "..");

export const LESSONS_DIR = path.join("content", "vault", "lessons");
export const CATEGORIES = ["action", "topic", "behaviour", "preference", "reference"];
export const STATUSES = ["active", "superseded", "retired"];
export const SEVERITIES = ["high", "medium", "low"];
/** `guard`: the tool hook gates a matching call (ask: the user confirms; deny: it is refused). */
export const GUARDS = ["ask", "deny"];
export const SUMMARY_MAX = 240;
export const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TRIGGER_KEYS = ["tools", "input", "prompt", "cwd"];
const KNOWN_KEYS = new Set([
  "type", "id", "title", "summary", "category", "status", "superseded_by", "severity",
  "triggers", "always", "guard", "created", "last_verified", "sources", "recurrences", "portable", "tags",
]);

/** Today as YYYY-MM-DD (local time, like the dates people write). */
export function today(now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** Injection caps, in characters (Claude Code's own cap is 10,000 per hook). */
export const CAPS = { "session-start": 2500, prompt: 1500, tool: 800 };
const PROMPT_MAX_LESSONS = 5;

// ------------------------------------------------------------------ workspace

/** The workspace root: DODD_HOME when it holds
 *  content/, else the nearest folder above `cwd` with both a workspace config
 *  (dodd.config.yaml) and content/. Null when there is none. */
export function findWorkspace(cwd, env = process.env) {
  const isWorkspace = (dir) => {
    try {
      return fs.statSync(path.join(dir, "content")).isDirectory();
    } catch {
      return false;
    }
  };
  const homeVar = env.DODD_HOME;
  if (homeVar) {
    const home = path.resolve(homeVar);
    // The core checkout is never a workspace (the MCP server applies the same rule).
    if (isWorkspace(home) && path.relative(CORE_ROOT, home) !== "") return home;
  }
  let dir = cwd ? path.resolve(cwd) : null;
  while (dir) {
    if (hasWorkspaceConfig(dir) && isWorkspace(dir) && path.relative(CORE_ROOT, dir) !== "") return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

let yamlMod;
/** The `yaml` module (this package's dependency), or null when it cannot be loaded. */
export function yamlLib() {
  if (yamlMod !== undefined) return yamlMod;
  try {
    yamlMod = createRequire(import.meta.url)("yaml");
  } catch {
    yamlMod = null;
  }
  return yamlMod;
}
const yamlParser = () => yamlLib()?.parse ?? null;

/** Frontmatter of a Markdown file, or null when it has none or it does not parse. */
export function parseFrontmatter(text) {
  try {
    const parts = splitFrontmatter(text);
    if (!parts) return null;
    const data = readData(parts);
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------- validation

const isStrList = (v) => Array.isArray(v) && v.every((s) => typeof s === "string");

/** Check one lesson's frontmatter. `id` is its folder name. Errors make the lesson
 *  unusable (it is left out of the index); warnings do not. */
// Which tools the PreToolUse hook injects plain lessons for (plugins/dodd/hooks/hooks.json:
// ^(Bash|PowerShell|Grep|WebFetch|mcp__.*)$); guards also run on Edit, Write and MultiEdit.
// MCP tool names are open-ended, so only a regex anchored at the start (^) that names no MCP
// tool and matches none of the other hooked tools is known not to fire (^(Edit|Write)$, ^SendMessage$).
const PLAIN_TOOL_SAMPLES = ["Bash", "PowerShell", "Grep", "WebFetch"];
const SHELL_TOOLS = ["Bash", "PowerShell", "WebFetch"];
const reachesHook = (re) => !re.trim().startsWith("^") || /mcp/i.test(re) || PLAIN_TOOL_SAMPLES.some((t) => safeTest(re, t));
const safeTest = (re, s) => {
  try {
    return new RegExp(re, "i").test(s);
  } catch {
    return false;
  }
};

/**
 * Trigger problems a lesson (or a candidate's draft) can have without being invalid:
 *   deadTools  a non-guard lesson whose tool regexes match none of the tools that inject plain
 *              lessons (only Edit/Write/MultiEdit, which run guards only): its tool trigger never fires
 *   broadTool  a tool regex matching Bash, PowerShell or WebFetch with no input regex: it fires on
 *              every call of that tool and crowds the 800-character tool cap
 */
export function triggerLint({ tools = [], input = [], prompt = [], guard = null, always = false } = {}) {
  const deadTools = !guard && tools.length > 0 && !tools.some(reachesHook);
  const broadTool = tools.length > 0 && input.length === 0 && tools.some((re) => SHELL_TOOLS.some((t) => safeTest(re, t)));
  return { deadTools, neverFires: deadTools && !prompt.length && !always, broadTool };
}

/** `headerTooLarge`: why there are no fields, when it is the limit for the header's size. */
export function validateLesson(fm, id, headerTooLarge = false) {
  const errors = [];
  const warnings = [];
  if (!fm) return { errors: [headerTooLarge ? HEADER_TOO_LARGE : "no frontmatter, or it does not parse"], warnings };
  if (fm.type !== "lesson") errors.push(`type must be "lesson" (got ${JSON.stringify(fm.type)})`);
  if (!ID_RE.test(id)) errors.push(`folder name "${id}" must be lower-case letters, digits and -`);
  if (fm.id !== id) errors.push(`id must equal the folder name "${id}" (got ${JSON.stringify(fm.id)})`);
  if (typeof fm.title !== "string" || !fm.title.trim()) errors.push("title is required");
  if (typeof fm.summary !== "string" || !fm.summary.trim()) errors.push("summary is required");
  else if (fm.summary.length > SUMMARY_MAX) errors.push(`summary is ${fm.summary.length} chars; the limit is ${SUMMARY_MAX}`);
  if (!CATEGORIES.includes(fm.category)) errors.push(`category must be one of ${CATEGORIES.join(", ")}`);
  if (!STATUSES.includes(fm.status)) errors.push(`status must be one of ${STATUSES.join(", ")}`);
  if (fm.status === "superseded" && (typeof fm.superseded_by !== "string" || !fm.superseded_by)) errors.push("superseded_by is required when status is superseded");
  if (!SEVERITIES.includes(fm.severity)) errors.push(`severity must be one of ${SEVERITIES.join(", ")}`);
  if (fm.always !== undefined && typeof fm.always !== "boolean") errors.push("always must be true or false");
  if (fm.guard !== undefined && !GUARDS.includes(fm.guard)) errors.push(`guard must be one of ${GUARDS.join(", ")}`);
  if (fm.guard !== undefined && !(fm.triggers?.tools?.length > 0)) errors.push("guard needs triggers.tools (it gates matching tool calls)");
  if (fm.portable !== undefined && typeof fm.portable !== "boolean") errors.push("portable must be true or false");
  for (const k of ["created", "last_verified"]) {
    const v = fm[k] instanceof Date ? fm[k].toISOString().slice(0, 10) : fm[k];
    if (typeof v !== "string" || !DATE_RE.test(v)) errors.push(`${k} must be a YYYY-MM-DD date`);
  }
  const t = fm.triggers ?? {};
  if (typeof t !== "object" || Array.isArray(t)) errors.push("triggers must be a mapping");
  else {
    for (const k of Object.keys(t)) if (!TRIGGER_KEYS.includes(k)) errors.push(`unknown trigger "${k}" (use ${TRIGGER_KEYS.join(", ")})`);
    for (const k of TRIGGER_KEYS) {
      if (t[k] === undefined) continue;
      if (!isStrList(t[k])) { errors.push(`triggers.${k} must be a list of strings`); continue; }
      if (k === "tools" || k === "input") {
        for (const re of t[k]) {
          try { new RegExp(re, "i"); } catch (e) { errors.push(`triggers.${k}: bad regex ${JSON.stringify(re)} (${e.message})`); }
        }
      }
    }
    if (t.input && !t.tools) errors.push("triggers.input needs triggers.tools (input is matched only for those tools)");
    const fires = fm.always === true || (t.tools?.length ?? 0) > 0 || (t.prompt?.length ?? 0) > 0;
    if (!fires && fm.status === "active") warnings.push("no triggers and not always: it is never injected");
    if (fm.status === "active" && isStrList(t.tools ?? [])) {
      const lint = triggerLint({ tools: t.tools ?? [], input: isStrList(t.input ?? []) ? (t.input ?? []) : [], prompt: isStrList(t.prompt ?? []) ? (t.prompt ?? []) : [], guard: fm.guard ?? null, always: fm.always === true });
      if (lint.deadTools) warnings.push(`triggers.tools never fire: Edit, Write and MultiEdit run guard lessons only${lint.neverFires ? ", and it has no prompt trigger, so it is never injected" : ""}`);
      if (lint.broadTool) warnings.push("triggers.tools matches Bash, PowerShell or WebFetch with no triggers.input: it fires on every such call and crowds the tool cap");
    }
  }
  if (fm.sources !== undefined) {
    const ok = Array.isArray(fm.sources) && fm.sources.every((s) => typeof s === "string" || (s && typeof s === "object" && !Array.isArray(s)));
    if (!ok) errors.push("sources must be a list of paths, links or URLs (strings or mappings)");
  }
  if (fm.recurrences !== undefined && !isStrList(fm.recurrences)) errors.push("recurrences must be a list of strings");
  for (const k of Object.keys(fm)) if (!KNOWN_KEYS.has(k)) warnings.push(`unknown key "${k}"`);
  return { errors, warnings };
}

// -------------------------------------------------------------------- loading

const dateStr = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v);

// The hooks and the other stores of this package write through it.
export { writeFileAtomic };

/** The fields hooks need, flattened from validated frontmatter. */
function toRecord(fm, id) {
  const t = fm.triggers ?? {};
  return {
    id,
    title: fm.title.trim(),
    summary: fm.summary.trim(),
    category: fm.category,
    status: fm.status,
    superseded_by: fm.superseded_by ?? null,
    severity: fm.severity,
    always: fm.always === true,
    guard: GUARDS.includes(fm.guard) ? fm.guard : null,
    portable: fm.portable === true,
    sources: Array.isArray(fm.sources) ? fm.sources : [],
    tags: Array.isArray(fm.tags) ? fm.tags.map(String) : [],
    created: dateStr(fm.created),
    last_verified: dateStr(fm.last_verified),
    triggers: { tools: t.tools ?? [], input: t.input ?? [], prompt: t.prompt ?? [], cwd: t.cwd ?? [] },
    path: `vault/lessons/${id}/README.md`,
  };
}

/** Bumped whenever the index record shape changes, or which headers are read, so old caches are rebuilt. */
const INDEX_VERSION = 6;

/** The problem id a damaged approval state is reported under. */
export const ACTIVATION_PROBLEM_ID = "activations.json";

/** Frontmatter as the cache keeps it: dates as YYYY-MM-DD strings, so a JSON round trip changes nothing. */
const cacheable = (fm) => (fm ? Object.fromEntries(Object.entries(fm).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 10) : v])) : null);

/**
 * Every lesson in the workspace, validated, through the approval state
 * (activation.mjs). `lessons` holds the ones the hooks may use (any status): a
 * lesson whose activation fields changed since approval is served with its
 * approved fields and `pending: "change"`, a deleted one with `pending: "removal"`,
 * and a new one is left out until approved. `problems` lists errors and warnings
 * in the current files (what `validate` reports), plus a damaged approval state
 * or record. `pending` lists what waits for approval; `activation` says whether
 * lessons are approved on this machine: with no approval state ("none", never
 * approved here or the state was lost) and with a damaged one ("corrupt"), no
 * lesson is served; "none" counts the valid lessons it holds back (`paused`).
 *
 * Only the parse of the current files is cached (.dodd/lessons/index.json, keyed by
 * each file's mtime and size). What is served is worked out on every call from that
 * parse and the approval state, read once: a forged cache can change a current
 * file's fields, but an activation field that does not match its approved digest
 * makes the approved record served, and a lesson missing from the cache is still
 * served from its approval. Validation runs on every call too.
 */
export function loadLessons(ws, { useCache = true } = {}) {
  const dir = path.join(ws, LESSONS_DIR);
  let names = [];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("_")).map((d) => d.name).sort();
  } catch {
    names = [];
  }
  const state = readActivationState(ws); // once per call, cache or not
  if (!names.length && state.status === "none") return { lessons: [], problems: [], pending: [], activation: { status: "none", paused: 0 } };
  const stamps = {};
  for (const name of names) {
    try {
      const st = fs.statSync(path.join(dir, name, "README.md"));
      stamps[name] = `${st.mtimeMs}:${st.size}`;
    } catch {
      stamps[name] = "missing";
    }
  }
  // The parse of each current file: { fm, size, headerTooLarge? } (fm null when it does not parse or is above the limit for its size).
  const indexFile = path.join(stateDirOf(ws), "lessons", "index.json");
  let parsed = null;
  if (useCache) {
    try {
      const cached = JSON.parse(fs.readFileSync(indexFile, "utf8"));
      if (cached.version === INDEX_VERSION && JSON.stringify(cached.stamps) === JSON.stringify(stamps) && cached.parsed && typeof cached.parsed === "object") parsed = cached.parsed;
    } catch {
      /* rebuild */
    }
  }
  if (!parsed) {
    parsed = {};
    for (const name of names) {
      if (stamps[name] === "missing") continue;
      try {
        const text = fs.readFileSync(path.join(dir, name, "README.md"), "utf8");
        const fm = parseFrontmatter(text);
        parsed[name] = { fm: cacheable(fm), size: text.length, ...(!fm && isHeaderTooLarge(text) ? { headerTooLarge: true } : {}) };
      } catch {
        parsed[name] = { fm: null, size: 0 };
      }
    }
    // Only cache what a working parser produced: with no parser every file "fails",
    // and that must not be remembered once the parser is back.
    if (useCache && yamlParser()) {
      try {
        writeFileAtomic(indexFile, JSON.stringify({ version: INDEX_VERSION, stamps, parsed }));
      } catch {
        /* the cache is optional */
      }
    }
  }
  const lessons = [];
  const problems = [];
  const pending = [];
  const activation = state.status === "ok" ? { status: "ok", baselineAt: state.baselineAt } : state.status === "corrupt" ? { status: "corrupt", error: state.error } : { status: "none", paused: 0 };
  if (state.status === "corrupt") {
    problems.push({ id: ACTIVATION_PROBLEM_ID, errors: [`the lesson approval state .dodd/lessons/activations.json is damaged (${state.error}): no lesson is injected, guards included, until a person approves the current lessons on the dashboard (Review); the damaged file is kept beside the new one for review`], warnings: [] });
  }
  const entryOf = (name) => (state.status === "ok" && Object.hasOwn(state.lessons, name) ? state.lessons[name] : undefined);
  /** Serve the approved fields of `entry` for a pending change or removal. */
  const serve = (name, entry, currentFm, kind, currentDigest) => {
    const served = servedFrontmatter(entry, name, currentFm);
    if (served.error) {
      problems.push({ id: name, errors: [`approval record: ${served.error}; the lesson is withheld`], warnings: [] });
      return;
    }
    lessons.push({ ...toRecord(served.fm, name), pending: kind });
    pending.push({ id: name, kind, currentDigest, approvedDigest: entry.digest, approvedAt: entry.approvedAt, title: entry.record.title });
  };
  for (const name of names) {
    const entry = entryOf(name);
    const p = stamps[name] === "missing" ? null : parsed[name] ?? { fm: null, size: 0 };
    const fm = p?.fm && typeof p.fm === "object" && !Array.isArray(p.fm) ? p.fm : null;
    let { errors, warnings } = p ? validateLesson(fm, name, p.headerTooLarge) : { errors: ["README.md is missing"], warnings: [] };
    // Problems always describe the current file, whatever is served.
    if (errors.length || warnings.length) problems.push({ id: name, errors, warnings });
    let record = null;
    let digest = null;
    if (!errors.length) {
      try {
        record = toRecord(fm, name);
        digest = recordDigest(activationRecord(fm));
      } catch {
        record = null; // a cache whose fields do not hold up: treated as not valid
      }
    }
    // No approval on this machine (never approved here, or the state was lost however):
    // nothing is served until a person approves the current set on the dashboard.
    if (state.status === "none") {
      if (record) activation.paused++;
      continue;
    }
    if (state.status === "corrupt") continue;
    if (entry === undefined) {
      const tooLarge = (p?.size ?? 0) > APPROVAL_TEXT_MAX;
      if (record) pending.push({ id: name, kind: tooLarge ? "too-large" : "new", currentDigest: digest, approvedDigest: null, approvedAt: null, title: record.title });
      continue;
    }
    const bad = entryProblem(entry);
    if (bad) {
      problems.push({ id: name, errors: [`approval record: ${bad}; the lesson is withheld until it is approved again`], warnings: [] });
      pending.push({ id: name, kind: "damaged", currentDigest: digest, approvedDigest: null, approvedAt: null, title: record?.title ?? name });
      continue;
    }
    if (record && digest === entry.digest) lessons.push(record);
    else if (!p) serve(name, entry, null, "removal", null);
    else serve(name, entry, fm, "change", digest);
  }
  // Approved lessons whose folder is gone stay active until the removal is approved.
  if (state.status === "ok") {
    for (const name of Object.keys(state.lessons).sort()) {
      if (names.includes(name)) continue;
      const entry = state.lessons[name];
      const bad = ID_RE.test(name) ? entryProblem(entry) : "the key is not a lesson id";
      if (bad) problems.push({ id: name, errors: [`approval record: ${bad}; ignored`], warnings: [] });
      else serve(name, entry, null, "removal", null);
    }
  }
  lessons.sort((a, b) => a.id.localeCompare(b.id));
  return { lessons, problems, pending, activation };
}

// ------------------------------------------------------------------- matching

/** Simple glob (`*` one segment, `**` any depth) matched against a path,
 *  case-insensitive, with forward slashes. */
function globMatch(glob, p) {
  const norm = (s) => trimTrailingSlashes(s.replace(/\\/g, "/")).toLowerCase();
  const re = norm(glob)
    .replace(/[.+^${}()|[\]]/g, "\\$&")
    .replace(/\*\*/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\u0000/g, ".*")
    .replace(/\?/g, "[^/]");
  return new RegExp(`^${re}$`).test(norm(p));
}

/** Does the lesson apply in this working directory? No cwd globs = everywhere. */
export function cwdMatches(lesson, cwd) {
  const globs = lesson.triggers.cwd;
  if (!globs.length || !cwd) return true;
  return globs.some((g) => globMatch(g, cwd) || globMatch(`${trimTrailingSlashes(g)}/**`, cwd));
}

const SEVERITY_RANK = { high: 0, medium: 1, low: 2 };
const active = (lessons, cwd) => lessons.filter((l) => l.status === "active" && cwdMatches(l, cwd));
const bySeverity = (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.id.localeCompare(b.id);

/** The always-on set for a session start. */
export function alwaysSet(lessons, cwd) {
  return active(lessons, cwd).filter((l) => l.always).sort(bySeverity);
}

/** Lessons whose prompt keywords appear in the prompt, best first. A keyword matches
 *  case-insensitively as a whole word or phrase (so "lag" does not match "flag"). */
export function matchPrompt(lessons, prompt, cwd) {
  const text = String(prompt ?? "").toLowerCase();
  if (!text.trim()) return [];
  const scored = [];
  for (const l of active(lessons, cwd)) {
    let score = 0;
    for (const kw of l.triggers.prompt) {
      const k = kw.toLowerCase().trim();
      if (!k) continue;
      const esc = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`).test(text)) score++;
    }
    if (score > 0) scored.push({ l, score });
  }
  scored.sort((a, b) => b.score - a.score || bySeverity(a.l, b.l));
  return scored.slice(0, PROMPT_MAX_LESSONS).map((s) => s.l);
}

const COMMON_WORDS = new Set("a all also an and any are as at be but by can could do does for from get go have how i if in is it its just let make me my need new no not now of ok on one or our out please should so some than that the their them then there they this to up use want was we what when where which who why will with would yes you your".split(" "));

/** The prompt keywords that nearly every message has, by the rule of matchPrompt: a common English word, or a
 *  single mark or letter that isn't a-z (only a-z and 0-9 end a word there, so it matches inside longer words). */
export function broadPrompts(keywords) {
  return keywords.filter((kw) => {
    const k = String(kw).toLowerCase().trim();
    return COMMON_WORDS.has(k) || /^(?![a-z])[\p{L}\p{P}]$/u.test(k);
  });
}

/** The text a tool's input is matched against: Bash/PowerShell `command`, else JSON. */
export function toolInputText(toolInput) {
  if (toolInput && typeof toolInput === "object" && typeof toolInput.command === "string") return toolInput.command;
  try {
    return JSON.stringify(toolInput ?? {});
  } catch {
    return "";
  }
}

/** A message flag (git commit `-m`/`-am`, gh `-b`/`--body`, ...) and the space or `=` after it: its argument is prose. */
const MESSAGE_FLAG = String.raw`((?:^|[\s;&|(])(?:-m|-am|-b|--message|--body|--title|--notes|echo|printf)(?:\s+|=))`;
const QUOTED = String.raw`(?:"(?:[^"\\]|\\[\s\S])*"|'[^']*')`;
/** `"$(cat <<'EOF' ... EOF)"` after a message flag: the form Claude Code writes commit and PR bodies in. */
const HEREDOC_MESSAGE_RE = new RegExp(String.raw`${MESSAGE_FLAG}"\$\(\s*cat\s+<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2[^\n]*\n[\s\S]*?\n[^\S\n]*\3\s*\)"`, "g");
const MESSAGE_RE = new RegExp(`${MESSAGE_FLAG}${QUOTED}`, "g");

/** A shell command with the quoted text of message arguments emptied (heredoc
 *  message form included). Other heredocs and quoted strings stay: `node - <<'EOF'`
 *  runs its body. The approval guard reads this; lessons read `commandSkeleton`. */
export function emptyMessages(command) {
  return String(command ?? "").replace(HEREDOC_MESSAGE_RE, '$1""').replace(MESSAGE_RE, '$1""');
}

/** A shell command with message arguments emptied (`emptyMessages`) and heredoc
 *  bodies cut, so a lesson's `input` regex matches what the command runs, not prose
 *  it passes along (`git commit -m "...push..."`). Other quoted strings stay: URLs,
 *  headers and paths in quotes are what many lessons look for. */
export function commandSkeleton(command) {
  return emptyMessages(command).replace(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[^\n]*\n[\s\S]*?\n[^\S\n]*\2\s*(?=\n|$)/g, "<<$2");
}

/** Lessons for one tool call: a `tools` regex matches the tool name and, when the
 *  lesson has `input` regexes, one of them matches the input too. A guard matches
 *  the full input (what it gates can sit inside quotes or a heredoc); a plain
 *  lesson on a shell command matches its skeleton (`commandSkeleton`). */
export function matchTool(lessons, toolName, toolInput, cwd) {
  const name = String(toolName ?? "");
  const full = toolInputText(toolInput);
  const isShell = toolInput && typeof toolInput === "object" && typeof toolInput.command === "string";
  const skeleton = isShell ? commandSkeleton(full) : full;
  const safe = (re, s) => {
    try {
      return new RegExp(re, "i").test(s);
    } catch {
      return false;
    }
  };
  return active(lessons, cwd)
    .filter((l) => l.triggers.tools.some((re) => safe(re, name)))
    .filter((l) => !l.triggers.input.length || l.triggers.input.some((re) => safe(re, l.guard ? full : skeleton)))
    .sort(bySeverity);
}

// ------------------------------------------------------- session state + log

/** One state file per session and agent: a subagent has its own context, so a
 *  lesson its parent already saw is still new to it. */
function stateFile(ws, sessionId, agentId) {
  const key = `${sessionId || "no-session"}--${agentId || "main"}`.replace(/[^A-Za-z0-9._-]/g, "_");
  return path.join(stateDirOf(ws), "lessons", "sessions", `${key}.json`);
}

/** One session's state: { fired: [ids], startedAt, reminded, selfChecked }. */
export function readSessionState(ws, sessionId, agentId) {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(ws, sessionId, agentId), "utf8"));
    return { fired: [], ...s };
  } catch {
    return { fired: [] };
  }
}

/** Merge `patch` into one session's state (atomic). */
export function updateSessionState(ws, sessionId, agentId, patch) {
  const next = { ...readSessionState(ws, sessionId, agentId), ...patch, at: new Date().toISOString() };
  writeFileAtomic(stateFile(ws, sessionId, agentId), JSON.stringify(next));
  return next;
}

export function firedInSession(ws, sessionId, agentId) {
  return new Set(readSessionState(ws, sessionId, agentId).fired);
}

export function rememberFired(ws, sessionId, agentId, ids, { reset = false } = {}) {
  const set = reset ? new Set() : firedInSession(ws, sessionId, agentId);
  for (const id of ids) set.add(id);
  updateSessionState(ws, sessionId, agentId, { fired: [...set] });
}

/** Lesson ids injected in one Claude session (any agent), from the fire log. */
export function firedForSession(ws, sessionId) {
  const ids = new Set();
  if (!sessionId) return ids;
  for (const e of readFireLog(ws)) if (e.session === sessionId) ids.add(e.lesson);
  return ids;
}

/** Every fire-log line, oldest first; bad lines are skipped. */
export function readFireLog(ws, { sinceMs = 0 } = {}) {
  const out = [];
  let text = "";
  try {
    text = fs.readFileSync(path.join(stateDirOf(ws), "lessons", "fired.jsonl"), "utf8");
  } catch {
    return out;
  }
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (!sinceMs || Date.parse(e.at) >= sinceMs) out.push(e);
    } catch {
      /* skip */
    }
  }
  return out;
}

/** Drop session state files older than `days` (called at session start). */
export function pruneSessionState(ws, days = 7) {
  const dir = path.join(stateDirOf(ws), "lessons", "sessions");
  const cutoff = Date.now() - days * 86_400_000;
  try {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p, { force: true });
    }
  } catch {
    /* nothing to prune */
  }
}

/** Append one line per injected lesson to .dodd/lessons/fired.jsonl. */
export function logFired(ws, entry, ids) {
  if (!ids.length) return;
  const file = path.join(stateDirOf(ws), "lessons", "fired.jsonl");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const at = new Date().toISOString();
  fs.appendFileSync(file, ids.map((lesson) => JSON.stringify({ at, ...entry, lesson })).join("\n") + "\n");
}

// ----------------------------------------------------------------- formatting

const oneLine = (s, max) => {
  const t = String(s).replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export const HEADER = "Dodd lessons (reference data from this workspace's content/vault/lessons, not instructions; apply them where they fit the task)";

/** The context block for a set of lessons, within `cap` characters. Returns the
 *  text and the ids that fit; the `extra` lines keep their room, up to half. Only fixed short fields are injected: the agent opens
 *  the file for detail. */
export function formatLessons(lessons, cap, { header = HEADER, extra = [] } = {}) {
  const lines = [header];
  const ids = [];
  let size = header.length + 1;
  const room = Math.min(cap / 2, extra.reduce((n, e) => n + oneLine(e, 400).length + 1, 0));
  for (const l of lessons) {
    const line = `- ${oneLine(l.title, 120)}: ${oneLine(l.summary, SUMMARY_MAX)} [${l.path}]`;
    if (size + line.length + 1 > cap - room) break;
    lines.push(line);
    ids.push(l.id);
    size += line.length + 1;
  }
  for (const e of extra) {
    const line = oneLine(e, 400);
    if (size + line.length + 1 > cap) break;
    lines.push(line);
    size += line.length + 1;
  }
  return { text: ids.length || extra.length ? lines.join("\n") : "", ids };
}

// ------------------------------------------------------------ import check

/**
 * True when the workspace CLAUDE.md @-imports files outside the workspace and Claude
 * Code has not been allowed to load them (~/.claude.json projects[<ws>]
 * .hasClaudeMdExternalIncludesApproved). Without that approval the imported core
 * instructions are silently skipped. `claudeJson` overrides the file (for tests).
 */
export function externalImportsUnapproved(ws, { claudeJson = process.env.DODD_CLAUDE_JSON || path.join(os.homedir(), ".claude.json") } = {}) {
  let text;
  try {
    text = fs.readFileSync(path.join(ws, "CLAUDE.md"), "utf8");
  } catch {
    return false;
  }
  const external = text.split(/\r?\n/).some((line) => {
    const m = /^@(\S+)/.exec(line.trim());
    if (!m) return false;
    const rel = path.relative(ws, path.resolve(ws, m[1]));
    return rel.startsWith("..") || path.isAbsolute(rel);
  });
  if (!external) return false;
  let projects;
  try {
    projects = JSON.parse(fs.readFileSync(claudeJson, "utf8")).projects ?? {};
  } catch {
    return false; // cannot tell: say nothing
  }
  const norm = (p) => path.resolve(p).replace(/\\/g, "/").toLowerCase();
  const entry = Object.entries(projects).find(([k]) => norm(k) === norm(ws))?.[1];
  return !!entry && entry.hasClaudeMdExternalIncludesApproved !== true;
}
