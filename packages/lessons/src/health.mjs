// Knowledge health: is what sessions learn from still true, findable and loadable?
// Shared by the dashboard's /library/knowledge and the maintenance review.
//
//   lessons       validation problems, not verified for STALE_DAYS, sources that no
//                 longer resolve, superseded_by pointing nowhere, duplicate titles
//   knownIssues   rows still "open" in known-issues/README.md but not seen for STALE_DAYS
//   logs          v2 interaction logs that fail the schema; how many are still v1
//   vaultSources  `sources:` on vault items that no longer resolve
//   instructions  what loads into every session: CLAUDE.md and its @-imports (and
//                 whether external ones are approved), the workspace's copy of Dodd's rules
//                 compared with the core's file, and MEMORY.md against its limit

import fs from "node:fs";
import path from "node:path";
import { CORE_RULES_FILE, CORE_RULES_SOURCE, holdsCoreRules, readCoreRules } from "../../core-lib/src/core-rules.mjs";
import { listLogs, parseLog, validateLog } from "./logs.mjs";
import { memoryDirFor } from "./memory.mjs";
import { parseSources, resolveSource } from "./sources.mjs";
import { externalImportsUnapproved, loadLessons, parseFrontmatter } from "./store.mjs";

export const STALE_DAYS = 90;
/** Claude Code loads MEMORY.md up to the first 200 lines or 25 KB. */
export const MEMORY_INDEX_LIMITS = { lines: 200, bytes: 25 * 1024 };

const DAY = 86_400_000;
const daysSince = (date, now) => (date ? Math.floor((now - Date.parse(String(date).slice(0, 10))) / DAY) : null);

/** Rows of the known-issues table: { id, title, description, workaround, severity, status, firstSeen, lastSeen }. */
export function parseKnownIssues(text) {
  const rows = [];
  let header = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith("|")) {
      header = null;
      continue;
    }
    const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    if (cells.every((c) => /^:?-{3,}:?$/.test(c))) continue;
    const lower = cells.map((c) => c.toLowerCase());
    if (lower.includes("id") && lower.includes("status")) {
      header = lower;
      continue;
    }
    if (!header || !/^KI-\d+/.test(cells[0])) continue;
    const at = (name) => cells[header.findIndex((h) => h.includes(name))] ?? "";
    rows.push({
      id: cells[0],
      title: at("title") || cells[1],
      description: at("description") || at("symptom") || cells[2] || "",
      workaround: at("workaround") || at("fix") || "",
      severity: at("severity").toLowerCase(),
      status: at("status").toLowerCase(),
      firstSeen: at("first"),
      lastSeen: at("last"),
    });
  }
  return rows;
}

/** CLAUDE.md, its @-imports (recursively, as Claude Code does up to 4 hops) and their sizes. */
export function instructionFiles(ws) {
  const files = [];
  const seen = new Set();
  const visit = (file, depth) => {
    const abs = path.resolve(file);
    if (seen.has(abs) || depth > 4) return;
    seen.add(abs);
    let text;
    try {
      text = fs.readFileSync(abs, "utf8");
    } catch {
      files.push({ file: abs, bytes: 0, missing: true, depth });
      return;
    }
    files.push({ file: abs, bytes: Buffer.byteLength(text), missing: false, depth });
    let inFence = false;
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*```/.test(line)) inFence = !inFence;
      if (inFence) continue;
      const m = /^@(\S+)\s*$/.exec(line.trim());
      if (m) visit(path.resolve(path.dirname(abs), m[1]), depth + 1);
    }
  };
  visit(path.join(ws, "CLAUDE.md"), 0);
  // Loaded without an import, as every rules file without `paths`.
  const rules = path.join(ws, CORE_RULES_FILE);
  if (fs.existsSync(rules)) visit(rules, 1);
  return files;
}

/**
 * Dodd's rules in this workspace: "ok", "twice" (CLAUDE.md brings them too), "stale" (not this Dodd's), "newer" (written by a newer Dodd, so this one leaves them), "edited" (by the owner, so no update
 * replaces them) or "missing"; null when they can't be compared. An import of the core's file counts as ok here:
 * whether Claude Code may follow it is `importsUnapproved`.
 */
function coreRules(ws, core, files) {
  if (!core) return null;
  try {
    const { state, cut } = readCoreRules(ws, core);
    const holding = files.filter((f) => !f.missing && holdsCoreRules(fs.readFileSync(f.file, "utf8"))).length;
    if (holding > 1) return "twice";
    if (cut) return "ok"; // the owner does without them: nothing to mend
    if (["stale", "newer", "edited"].includes(state)) return state;
    if (state === "current" || holding || files.some((f) => !f.missing && path.basename(f.file) === CORE_RULES_SOURCE)) return "ok";
    return "missing";
  } catch {
    return null;
  }
}

/** The parsed logs of the last report, until a log's dates, size, rights or number change: the dashboard asks again after every change of any note. */
const parsedLogs = new Map();

/** The whole report. `core` is the core's folder, for the comparison of Dodd's rules. `memDir` defaults to Claude Code's memory folder for the workspace. */
export function knowledgeHealth(ws, { now = Date.now(), memDir = memoryDirFor(ws), linkExists = null, staleDays = STALE_DAYS, readText, core = null } = {}) {
  // Without the caller's texts, listLogs() reads only the beginning of a log.
  const headText = readText && ((file) => { try { return readText(file); } catch { return ""; } });
  readText ??= (file) => fs.readFileSync(file, "utf8");
  const content = path.join(ws, "content");
  const { lessons, problems } = loadLessons(ws);
  const ids = new Set(lessons.map((l) => l.id));

  const stale = [];
  const deadSources = [];
  for (const l of lessons) {
    if (l.status !== "active") continue;
    const d = daysSince(l.last_verified, now);
    if (d !== null && d > staleDays) stale.push({ id: l.id, title: l.title, last_verified: l.last_verified, days: d });
    for (const e of parseSources(l.sources)) {
      const r = resolveSource(content, e, { linkExists });
      if (!r.ok) deadSources.push({ id: l.id, source: e.value, problem: r.problem, detail: r.detail });
    }
  }
  const dangling = lessons.filter((l) => l.status === "superseded" && !ids.has(l.superseded_by)).map((l) => ({ id: l.id, superseded_by: l.superseded_by }));
  const byTitle = new Map();
  for (const l of lessons) {
    const k = l.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    byTitle.set(k, [...(byTitle.get(k) ?? []), l.id]);
  }
  const duplicates = [...byTitle.values()].filter((v) => v.length > 1);

  let staleOpen = [];
  try {
    const ki = parseKnownIssues(readText(path.join(content, "vault", "learnings", "known-issues", "README.md")));
    staleOpen = ki
      .filter((r) => r.status === "open")
      .map((r) => ({ ...r, days: daysSince(r.lastSeen, now) }))
      .filter((r) => r.days !== null && r.days > staleDays)
      .sort((a, b) => b.days - a.days);
  } catch {
    /* no known-issues registry */
  }

  // invalidV2 keeps its name (the report's shape) and lists every log failing its
  // schema: v2 interaction logs and v3 lean summaries alike.
  const invalidV2 = [];
  let v1 = 0;
  let v2 = 0;
  let v3 = 0;
  const logs = listLogs(ws, { headText });
  const listed = new Set(logs.map((log) => log.file));
  for (const file of parsedLogs.keys()) if (!listed.has(file)) parsedLogs.delete(file);
  for (const log of logs) {
    try {
      const s = fs.statSync(log.file, { bigint: true }), stamp = [s.mtimeNs, s.ctimeNs, s.size, s.ino, s.dev].join(" ");
      let kept = parsedLogs.get(log.file);
      if (kept?.stamp !== stamp) parsedLogs.set(log.file, (kept = { stamp, parsed: parseLog(readText(log.file)) }));
      const r = validateLog(kept.parsed, ids);
      if (r.schema >= 2) {
        if (r.schema === 3) v3++;
        else v2++;
        if (r.errors.length) invalidV2.push({ rel: log.rel, errors: r.errors });
      } else v1++;
    } catch {
      /* unreadable: skip */
    }
  }

  const vaultSources = [];
  const walk = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith("_")) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (path.relative(content, p).replace(/\\/g, "/") === "vault/lessons") continue; // checked above
        walk(p);
      } else if (e.name === "README.md") {
        let fm = null;
        try {
          fm = parseFrontmatter(readText(p));
        } catch {
          /* unreadable */
        }
        for (const s of parseSources(fm?.sources)) {
          const r = resolveSource(content, s, { linkExists });
          if (!r.ok) vaultSources.push({ item: path.relative(content, p).replace(/\\/g, "/"), source: s.value, problem: r.problem, detail: r.detail });
        }
      }
    }
  };
  walk(path.join(content, "vault"));

  const files = instructionFiles(ws);
  let memoryIndex = null;
  try {
    const text = fs.readFileSync(path.join(memDir, "MEMORY.md"), "utf8");
    const lines = text.split(/\r?\n/).length;
    const bytes = Buffer.byteLength(text);
    memoryIndex = { file: path.join(memDir, "MEMORY.md"), lines, bytes, overLimit: lines > MEMORY_INDEX_LIMITS.lines || bytes > MEMORY_INDEX_LIMITS.bytes };
  } catch {
    /* no memory index for this workspace */
  }
  const instructions = {
    files,
    missingImports: files.filter((f) => f.missing).map((f) => f.file),
    importsUnapproved: externalImportsUnapproved(ws),
    coreRules: coreRules(ws, core, files),
    claudeBytes: files.reduce((s, f) => s + f.bytes, 0),
    memoryIndex,
    alwaysLoadedBytes: files.reduce((s, f) => s + f.bytes, 0) + (memoryIndex ? Math.min(memoryIndex.bytes, MEMORY_INDEX_LIMITS.bytes) : 0),
  };

  return {
    generatedAt: new Date(now).toISOString(),
    staleDays,
    lessons: { count: lessons.length, problems, stale, deadSources, dangling, duplicates },
    knownIssues: { staleOpen },
    logs: { v1, v2, v3, invalidV2 },
    vaultSources,
    instructions,
  };
}

/** How many things in the report need attention (for tab counts and Needs you). */
export function healthProblemCount(r) {
  return (
    r.lessons.problems.filter((p) => p.errors.length).length +
    r.lessons.stale.length +
    r.lessons.deadSources.length +
    r.lessons.dangling.length +
    r.lessons.duplicates.length +
    r.knownIssues.staleOpen.length +
    r.logs.invalidV2.length +
    r.vaultSources.length +
    r.instructions.missingImports.length +
    (r.instructions.importsUnapproved ? 1 : 0) +
    (r.instructions.coreRules && r.instructions.coreRules !== "ok" ? 1 : 0) +
    (r.instructions.memoryIndex?.overLimit ? 1 : 0)
  );
}
