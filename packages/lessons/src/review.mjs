// The monthly maintenance review: what the learning loop and the project knowledge need
// from a person (or from dodd:maintain), found by mechanical checks only. Free, read-only.
// It composes the existing reports (knowledgeHealth, escalationReport, the two queues) and
// adds the checks they lack:
//   lessons      dead or broad tool triggers, never fired, fires in most sessions, per-lesson use
//   queue        old candidates, duplicates, ones an existing lesson already covers, orphaned
//                memory candidates, drafts whose triggers cannot fire, how many carry a suggestion
//   proposals    old ideas, duplicates, ideas whose task or issue is finished
//   projects     (from the project-context review) projects without a purpose or sources,
//                listed sources that are missing, untagged missions with
//                recent sessions
//   staleness    configured stale phrases in lessons and knowledge files, content paths in
//                them that no longer resolve, memory [[links]] that resolve nowhere
//   cleanup      report only: old backups, session folders without a summary, item folders
//                without a README, empty folders, large files
// Nothing here changes a file. ops/scripts/lessons.mjs review and the maintenance-review job
// (module dodd-improve) run it; docs/lessons.md, "The monthly maintenance review".

import fs from "node:fs";
import path from "node:path";
import { LESSONS_DIR, loadLessons, parseFrontmatter, readFireLog, triggerLint } from "./store.mjs";
import { healthProblemCount, knowledgeHealth } from "./health.mjs";
import { escalationReport, readQueue } from "./queue.mjs";
import { ideaKey, readProposals } from "./proposals.mjs";
import { listSessionFolders } from "./session-roots.mjs";
import { memoryDirFor } from "./memory.mjs";
import { stateDirOf } from "./names.mjs";
import { wikiLinkTargets } from "../../core-lib/src/content-links.mjs";

export const REVIEW_DAYS = 60;
/** Phrases that are stale in any Dodd workspace (the pre-0.5 content layout). Workspaces add their own. */
export const DEFAULT_STALE_MARKERS = ["missions/active/", "missions/complete/", "missions/on-hold/"];
const DAY = 86_400_000;
const CLOSED_TASK = new Set(["done", "dropped"]);
const AREAS = ["missions", "vault", "projects", "ops-runs"];
const LARGE_BYTES = 5 * 1024 * 1024;
const LIST_MAX = 60;

const ageDays = (iso, now) => (iso ? Math.floor((now - Date.parse(iso)) / DAY) : null);
const words = (title) => new Set(ideaKey(title).split(" ").filter(Boolean));
function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / (a.size + b.size - n);
}
function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}
function subdirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("_") && !d.name.startsWith(".")).map((d) => d.name);
  } catch {
    return [];
  }
}

/** Groups of items whose titles share most of their words (ideaKey, Jaccard >= `min`). */
export function similarGroups(items, titleOf, min = 0.6) {
  const keyed = items.map((it) => ({ it, w: words(titleOf(it)) }));
  const seen = new Set();
  const groups = [];
  for (let i = 0; i < keyed.length; i++) {
    if (seen.has(i)) continue;
    const g = [keyed[i].it];
    for (let j = i + 1; j < keyed.length; j++) if (!seen.has(j) && jaccard(keyed[i].w, keyed[j].w) >= min) (g.push(keyed[j].it), seen.add(j));
    if (g.length > 1) groups.push(g);
  }
  return groups;
}

// ---------------------------------------------------------------- lessons
function lessonChecks(ws, lessons, { now, days }) {
  const since = now - days * DAY;
  const fires = readFireLog(ws, { sinceMs: now - Math.max(days, 30) * DAY });
  const per = new Map();
  const sessions30 = new Set();
  for (const e of fires) {
    const t = Date.parse(e.at);
    const p = per.get(e.lesson) ?? { fires: 0, sessions: new Set(), sessions30: new Set(), denies: 0, asks: 0 };
    if (t >= since) {
      p.fires++;
      if (e.session) p.sessions.add(e.session);
      if (/guard-deny/.test(e.event)) p.denies++;
      if (/guard-ask/.test(e.event)) p.asks++;
    }
    if (t >= now - 30 * DAY && e.session) (p.sessions30.add(e.session), sessions30.add(e.session));
    per.set(e.lesson, p);
  }
  const active = lessons.filter((l) => l.status === "active");
  const lint = active.map((l) => ({ l, lint: triggerLint({ ...l.triggers, guard: l.guard, always: l.always }) }));
  const use = active
    .map((l) => {
      const p = per.get(l.id);
      return { id: l.id, fires: p?.fires ?? 0, sessions: p?.sessions.size ?? 0, denies: p?.denies ?? 0, asks: p?.asks ?? 0, share30: sessions30.size ? (p?.sessions30.size ?? 0) / sessions30.size : 0 };
    })
    .sort((a, b) => b.fires - a.fires);
  const created = new Map(active.map((l) => [l.id, Date.parse(l.created)]));
  return {
    deadTriggers: lint.filter((x) => x.lint.deadTools).map((x) => ({ id: x.l.id, neverFires: x.lint.neverFires })),
    broadTriggers: lint.filter((x) => x.lint.broadTool && !x.l.guard).map((x) => x.l.id),
    neverFired: use.filter((u) => u.fires === 0 && !(created.get(u.id) > since)).map((u) => u.id),
    // Fires in more than half of the last 30 days' sessions (at least 10 of them), not always-on.
    mostSessions: sessions30.size >= 10 ? use.filter((u) => u.share30 > 0.5 && !active.find((l) => l.id === u.id)?.always).map((u) => ({ id: u.id, share: Math.round(u.share30 * 100) })) : [],
    use,
    sessions30: sessions30.size,
  };
}

// ---------------------------------------------------------------- the lesson queue
function queueChecks(lessons, queue, { now, days }) {
  const pending = queue.items.filter((i) => i.status === "pending");
  const lessonWords = lessons.filter((l) => l.status === "active").map((l) => ({ id: l.id, w: words(l.title) }));
  const coveredBy = [];
  for (const c of pending) {
    const w = words(c.draft.title);
    const hit = lessonWords.map((l) => ({ id: l.id, s: jaccard(w, l.w) })).filter((x) => x.s >= 0.6).sort((a, b) => b.s - a.s)[0];
    if (hit) coveredBy.push({ cid: c.cid, title: c.draft.title, lesson: hit.id });
  }
  return {
    pending: pending.length,
    old: pending.filter((c) => ageDays(c.created, now) > days).map((c) => ({ cid: c.cid, title: c.draft.title, days: ageDays(c.created, now) })),
    withSuggestion: pending.filter((c) => c.suggestion).length,
    duplicates: similarGroups(pending, (c) => c.draft.title).map((g) => g.map((c) => ({ cid: c.cid, title: c.draft.title }))),
    coveredBy,
    orphanMemory: pending.filter((c) => c.source.kind === "memory" && c.source.memFile && !fs.existsSync(c.source.memFile)).map((c) => ({ cid: c.cid, file: path.basename(c.source.memFile) })),
    deadDrafts: pending
      .filter((c) => {
        const t = c.draft.triggers ?? {};
        return triggerLint({ tools: t.tools ?? [], input: t.input ?? [], prompt: t.prompt ?? [], guard: c.draft.guard ?? null, always: c.draft.always === true }).neverFires;
      })
      .map((c) => ({ cid: c.cid, title: c.draft.title })),
  };
}

// ---------------------------------------------------------------- proposals
function taskStatuses(ws) {
  const dir = path.join(ws, "content", "tasks");
  const out = new Map();
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => /^T-\d+.*\.md$/i.test(f));
  } catch {
    return out;
  }
  for (const f of files) {
    const fm = parseFrontmatter(readText(path.join(dir, f)) ?? "");
    const id = /^(T-\d+)/i.exec(f)[1].toUpperCase();
    if (fm) out.set(id, { status: String(fm.status ?? ""), project: typeof fm.project === "string" ? fm.project : null });
  }
  return out;
}

function proposalChecks(ws, proposals, { now, days, issueStates = {} }) {
  const open = proposals.items.filter((i) => i.status === "pending");
  const tasks = taskStatuses(ws);
  const finished = [];
  for (const i of proposals.items) {
    if (i.status === "task") {
      const t = tasks.get(String(i.outcome?.ref ?? "").toUpperCase());
      if (t && CLOSED_TASK.has(t.status)) finished.push({ cid: i.cid, title: i.draft.title, why: `task ${i.outcome.ref} is ${t.status}` });
    }
    if (i.status === "issue" && i.outcome?.ref && /^(closed|completed)$/i.test(issueStates[i.outcome.ref] ?? "")) finished.push({ cid: i.cid, title: i.draft.title, why: `issue ${i.outcome.ref} is closed` });
  }
  return {
    pending: open.length,
    sent: proposals.items.filter((i) => i.status === "issue" || i.status === "task").length,
    old: open.filter((i) => ageDays(i.created, now) > days).length,
    withSuggestion: open.filter((i) => i.suggestion).length,
    duplicates: similarGroups(open, (i) => i.draft.title).map((g) => g.map((i) => ({ cid: i.cid, title: i.draft.title }))),
    finished,
    issuesChecked: Object.keys(issueStates).length,
  };
}

// ---------------------------------------------------------------- project knowledge
function untaggedRecent(content, { now, days }) {
  const latest = new Map();
  for (const s of listSessionFolders(content)) {
    const d = /^(\d{4}-\d{2}-\d{2})/.exec(s.name)?.[1];
    if (!d) continue;
    const cur = latest.get(s.parent.home);
    if (!cur || d > cur.date) latest.set(s.parent.home, { date: d, count: (cur?.count ?? 0) + 1 });
    else cur.count++;
  }
  const out = [];
  for (const [home, { date, count }] of latest) {
    if (now - Date.parse(date) > days * DAY) continue;
    const fm = parseFrontmatter(readText(path.join(content, ...home.split("/"), "README.md")) ?? "");
    if (fm && !fm.project) out.push({ path: `${home}/README.md`, sessions: count, latest: date });
  }
  return out.sort((a, b) => b.latest.localeCompare(a.latest));
}

function projectChecks(ws, detail, { now, days }) {
  const content = path.join(ws, "content");
  const untagged = untaggedRecent(content, { now, days });
  if (!detail) return { available: false, untagged };
  const open = new Map();
  for (const [, t] of taskStatuses(ws)) if (t.project && !CLOSED_TASK.has(t.status)) open.set(t.project, (open.get(t.project) ?? 0) + 1);
  // The default project (where a task that names none goes) holds unsorted tasks, not knowledge.
  const settings = parseFrontmatter(`---\n${readText(path.join(ws, "content", "tasks", "settings.yaml")) ?? ""}\n---\n`);
  const defaultProject = typeof settings?.defaultProject === "string" ? settings.defaultProject : null;
  return {
    available: true,
    registryPresent: detail.registryPresent,
    discoveryTruncated: detail.discoveryTruncated,
    noPurpose: detail.projects.filter((p) => !p.registryPurpose).map((p) => p.key),
    tasksButNoSources: detail.projects.filter((p) => p.key !== defaultProject && p.owned + p.shared === 0 && (open.get(p.key) ?? 0) > 0).map((p) => ({ key: p.key, openTasks: open.get(p.key) })),
    listedProblems: detail.listed.filter((s) => s.status !== "not_read").map((s) => ({ id: s.id, path: s.path, status: s.status })),
    untagged,
    projects: detail.projects,
    sharedSources: detail.listed.filter((s) => s.owner === "shared" || s.sharedWith?.length).map((s) => s.path),
  };
}

/** The project folders under content/, as content-relative paths: projects/<slug>, and in an older workspace
 *  projects/work/<name> and projects/personal/<name>. Such a folder with its own project.yaml is a project.
 *  `unreadable`: the folders among them, content/projects itself too, that can't be opened. */
function projectFolders(content) {
  const folders = [];
  const unreadable = [];
  /** The folders inside it; null when it isn't there or can't be opened. */
  const open = (rel) => {
    try {
      return fs.readdirSync(path.join(content, ...rel.split("/")), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("_") && !d.name.startsWith(".")).map((d) => d.name);
    } catch (e) {
      if (e.code !== "ENOENT") unreadable.push(rel);
      return null;
    }
  };
  for (const d of open("projects") ?? []) {
    const rel = `projects/${d}`;
    const inside = open(rel);
    if (!inside) continue;
    const group = (d === "work" || d === "personal") && !fs.existsSync(path.join(content, "projects", d, "project.yaml"));
    if (group) folders.push(...inside.map((name) => `${rel}/${name}`).filter((sub) => open(sub)));
    else if (d !== "evidence" || fs.existsSync(path.join(content, "projects", d, "project.yaml"))) folders.push(rel);
  }
  return { folders, unreadable };
}

// ---------------------------------------------------------------- staleness
/** The knowledge files sessions read: active lessons, vault learnings, listed sources, and item READMEs. */
function knowledgeFiles(ws, lessons, listedPaths) {
  const content = path.join(ws, "content");
  const files = new Set();
  for (const l of lessons) if (l.status === "active") files.add(l.path);
  for (const d of subdirs(path.join(content, "vault", "learnings"))) files.add(`vault/learnings/${d}/README.md`);
  for (const p of listedPaths) files.add(p);
  for (const d of subdirs(path.join(content, "missions"))) files.add(`missions/${d}/README.md`);
  for (const folder of projectFolders(content).folders) files.add(`${folder}/README.md`);
  return [...files].filter((p) => fs.existsSync(path.join(content, ...p.split("/"))));
}

const PATH_TOKEN = /`((?:content\/)?(?:missions|vault|projects|ops-runs)\/[A-Za-z0-9._\/-]+)`/g;

function stalenessChecks(ws, files, { markers, memDir, lessonIds }) {
  const content = path.join(ws, "content");
  const hits = [];
  const deadPaths = [];
  for (const rel of files) {
    const text = readText(path.join(content, ...rel.split("/")));
    if (text === null) continue;
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      let dead = false;
      for (const t of line.matchAll(PATH_TOKEN)) {
        const p = t[1].replace(/^content\//, "").replace(/[/.]+$/, "");
        if (/[<>*]|YYYY|\.\.\.|<[a-z]/.test(p)) continue;
        if (!fs.existsSync(path.join(content, ...p.split("/")))) (deadPaths.push({ path: rel, line: i + 1, target: p }), (dead = true));
      }
      // A line already listed for a dead path is not listed again for a stale phrase.
      if (!dead) for (const m of markers) if (m && line.includes(m)) hits.push({ path: rel, line: i + 1, marker: m, text: line.trim().slice(0, 160) });
    });
  }
  // Memory [[links]] that name neither a memory file nor a lesson.
  const memLinks = [];
  let memFiles = [];
  try {
    memFiles = fs.readdirSync(memDir).filter((f) => f.endsWith(".md"));
  } catch {
    /* no memory folder */
  }
  const stems = new Set(memFiles.map((f) => f.replace(/\.md$/, "")));
  for (const f of memFiles) {
    const text = readText(path.join(memDir, f)) ?? "";
    for (const target of wikiLinkTargets(text)) {
      const name = target.trim().replace(/\.md$/, "");
      if (!stems.has(name) && !lessonIds.has(name)) memLinks.push({ file: f, link: name });
    }
  }
  return { markers, hits, deadPaths, memLinks };
}

// ---------------------------------------------------------------- cleanup (report only)
function dirSize(dir) {
  let n = 0;
  const walk = (d) => {
    let entries = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(p);
      else
        try {
          n += fs.statSync(p).size;
        } catch {
          /* gone */
        }
    }
  };
  walk(dir);
  return n;
}

function cleanupChecks(ws, { now, days }) {
  const content = path.join(ws, "content");
  const backupsDir = path.join(stateDirOf(ws), "backups");
  const backups = subdirs(backupsDir)
    .map((name) => {
      const p = path.join(backupsDir, name);
      let mtime = 0;
      try {
        mtime = fs.statSync(p).mtimeMs;
      } catch {
        /* gone */
      }
      return { name, days: Math.floor((now - mtime) / DAY), bytes: dirSize(p) };
    })
    .filter((b) => b.days > days);
  const noSummary = listSessionFolders(content)
    .filter((s) => !fs.existsSync(path.join(s.abs, "summary.md")) && !fs.existsSync(path.join(s.abs, "report.md")))
    .map((s) => s.rel);
  const noReadme = [];
  const projects = projectFolders(content);
  const itemRoots = ["missions", "vault/learnings", "vault/decisions", "vault/lessons"];
  const items = [...itemRoots.flatMap((root) => subdirs(path.join(content, ...root.split("/"))).map((d) => `${root}/${d}`)), ...projects.folders];
  for (const item of items) if (!fs.existsSync(path.join(content, ...item.split("/"), "README.md"))) noReadme.push(item);
  const empty = [];
  const large = [];
  const walk = (d, depth) => {
    let entries = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    if (!entries.length && depth > 0) empty.push(path.relative(content, d).replace(/\\/g, "/"));
    for (const e of entries) {
      if (e.name.startsWith(".") || e.isSymbolicLink()) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth < 8) walk(p, depth + 1);
      } else
        try {
          const size = fs.statSync(p).size;
          if (size > LARGE_BYTES) large.push({ path: path.relative(content, p).replace(/\\/g, "/"), bytes: size });
        } catch {
          /* gone */
        }
    }
  };
  for (const a of AREAS) walk(path.join(content, a), 1);
  return { backups, noSummary, noReadme, unreadable: projects.unreadable, empty, large };
}

// ---------------------------------------------------------------- the review
/**
 * Run every check. `projectDetail` is the project-context review (`validate.ts --detail`'s
 * `detail`), or null when it could not run; `issueStates` maps a proposal issue URL to its
 * state, best effort (empty: issues not checked).
 */
export function maintenanceReview(ws, { now = Date.now(), days = REVIEW_DAYS, memDir = memoryDirFor(ws), staleMarkers = [], projectDetail = null, issueStates = {} } = {}) {
  const { lessons } = loadLessons(ws, { useCache: false });
  const queue = readQueue(ws);
  const health = knowledgeHealth(ws, { now, memDir });
  const markers = [...new Set([...DEFAULT_STALE_MARKERS, ...staleMarkers.map(String).filter((m) => m.trim())])];
  const projects = projectChecks(ws, projectDetail, { now, days });
  const files = knowledgeFiles(ws, lessons, projects.sharedSources ?? []);
  return {
    generatedAt: new Date(now).toISOString(),
    days,
    health,
    escalations: escalationReport(ws, { lessons, queue }).filter((e) => e.proposal),
    lessons: lessonChecks(ws, lessons, { now, days }),
    queue: queueChecks(lessons, queue, { now, days }),
    proposals: proposalChecks(ws, readProposals(ws), { now, days, issueStates }),
    projects,
    staleness: { files: files.length, ...stalenessChecks(ws, files, { markers, memDir, lessonIds: new Set(lessons.map((l) => l.id)) }) },
    cleanup: cleanupChecks(ws, { now, days }),
  };
}

/** How many findings need a decision (cleanup and per-lesson use are informational). */
export function reviewFindingCount(r) {
  return (
    healthProblemCount(r.health) +
    r.lessons.deadTriggers.length +
    r.lessons.broadTriggers.length +
    r.lessons.mostSessions.length +
    r.escalations.length +
    r.queue.duplicates.length +
    r.queue.coveredBy.length +
    r.queue.orphanMemory.length +
    r.queue.deadDrafts.length +
    r.proposals.duplicates.length +
    r.proposals.finished.length +
    (r.projects.noPurpose?.length ?? 0) +
    (r.projects.tasksButNoSources?.length ?? 0) +
    (r.projects.listedProblems?.length ?? 0) +
    r.projects.untagged.length +
    r.staleness.hits.length +
    r.staleness.deadPaths.length +
    r.staleness.memLinks.length
  );
}

/** The report as Markdown (the maintenance-review job writes it; lessons.mjs review prints it). */
export function renderMaintenanceReview(r, { date = r.generatedAt.slice(0, 10) } = {}) {
  const L = [];
  const kb = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${(b / 1024).toFixed(0)} KB`);
  const list = (title, rows, empty, max = LIST_MAX) => {
    L.push(`### ${title} (${rows.length})`, "");
    if (!rows.length) L.push(empty, "");
    else L.push(...rows.slice(0, max).map((x) => `- ${x}`), ...(rows.length > max ? [`- ... and ${rows.length - max} more`] : []), "");
  };
  const n = reviewFindingCount(r);
  L.push(`# Maintenance review (${date})`, "");
  L.push(
    `${n ? `**${n} finding(s) need a decision.**` : "**Nothing needs a decision.**"} Mechanical checks only (no model). ` +
      `${r.queue.pending} lesson candidate(s) and ${r.proposals.pending} proposal(s) waiting; ${r.queue.withSuggestion + r.proposals.withSuggestion} of them carry a suggestion. ` +
      "Run `dodd:maintain` to review the findings, verify them, and leave suggestions; it changes content only with your yes.",
    "",
  );
  L.push("## Lessons", "");
  list("Tool triggers that never fire", r.lessons.deadTriggers.map((d) => `\`${d.id}\`${d.neverFires ? " (no prompt trigger either: never injected)" : ""}: Edit, Write and MultiEdit run guard lessons only`), "None.");
  list("Broad tool triggers", r.lessons.broadTriggers.map((id) => `\`${id}\`: matches Bash, PowerShell or WebFetch with no input regex`), "None.");
  list(`Fires in most sessions (last 30 days, ${r.lessons.sessions30} sessions)`, r.lessons.mostSessions.map((m) => `\`${m.id}\`: ${m.share}% of sessions; narrow its triggers or keep it if it earns that`), "None.");
  list(`Never fired in ${r.days} days`, r.lessons.neverFired.map((id) => `\`${id}\``), "Every lesson older than the window fired at least once.");
  list("Recurring lessons with a proposed escalation", r.escalations.map((e) => `\`${e.lesson}\`: ${e.recurrences} recurrence(s), ${e.afterFire} after injection; proposed rung ${e.proposal.next} (${e.proposal.reason}). Check whether the lesson is wrong or its trigger missed before raising it.`), "None.");
  const h = r.health.lessons;
  list("Lesson health", [
    ...h.problems.filter((p) => p.errors.length).map((p) => `\`${p.id}\`: ${p.errors.join("; ")}`),
    ...h.stale.map((s) => `\`${s.id}\`: not verified for ${s.days} days`),
    ...h.deadSources.map((s) => `\`${s.id}\`: source ${s.source} (${s.problem})`),
    ...h.dangling.map((d) => `\`${d.id}\`: superseded by \`${d.superseded_by}\`, which is not a lesson`),
    ...h.duplicates.map((d) => `duplicate titles: ${d.map((x) => `\`${x}\``).join(", ")}`),
  ], "Nothing.");
  const top = r.lessons.use.slice(0, 10).map((u) => `\`${u.id}\`: ${u.fires} injection(s) in ${u.sessions} session(s)${u.denies || u.asks ? `, ${u.denies} deny, ${u.asks} ask` : ""}`);
  list(`Most injected (${r.days} days)`, top, "No injections recorded.");

  L.push("## The lesson queue", "");
  list("Candidates an existing lesson may already cover", r.queue.coveredBy.map((c) => `${c.title} -> \`${c.lesson}\` (\`${c.cid}\`)`), "None.");
  list("Duplicate candidates", r.queue.duplicates.map((g) => g.map((c) => `${c.title} (\`${c.cid}\`)`).join(" | ")), "None.");
  list("Memory candidates whose file is gone", r.queue.orphanMemory.map((c) => `\`${c.cid}\` (${c.file}): merge into its lesson if one covers it, else reject`), "None.");
  list("Drafts whose triggers can never fire", r.queue.deadDrafts.map((c) => `${c.title} (\`${c.cid}\`)`), "None.");
  list(`Waiting more than ${r.days} days`, r.queue.old.map((c) => `${c.title}: ${c.days} days (\`${c.cid}\`)`), "None.");

  L.push("## Proposals", "");
  list("Sent on and finished: mark them done", r.proposals.finished.map((p) => `${p.title}: ${p.why} (\`${p.cid}\`)`), r.proposals.issuesChecked ? "None." : "None found (issue states were not checked: gh was not available).");
  list("Duplicate ideas", r.proposals.duplicates.map((g) => g.map((i) => `${i.title} (\`${i.cid}\`)`).join(" | ")), "None.");
  L.push(`${r.proposals.pending} pending (${r.proposals.old} older than ${r.days} days), ${r.proposals.sent} sent to an issue or a task.`, "");

  L.push("## Project knowledge", "");
  if (!r.projects.available) L.push("The project-context review could not run (no registry, or the service failed); only untagged content was checked.", "");
  else {
    list("Projects without a purpose in project-context.yaml", r.projects.noPurpose.map((k) => `\`${k}\``), "Every project has one.");
    list("Projects with open tasks but no knowledge sources", r.projects.tasksButNoSources.map((p) => `\`${p.key}\`: ${p.openTasks} open task(s)`), "None.");
    list("Listed sources that are missing or not readable", r.projects.listedProblems.map((s) => `\`${s.id}\` ${s.path}: ${s.status}`), "Every listed source is there.");
  }
  list(`Missions with sessions in the last ${r.days} days but no project: tag`, r.projects.untagged.map((u) => `${u.path}: ${u.sessions} session(s), latest ${u.latest}`), "None.");

  L.push("## Stale content", "");
  list(`Stale phrases (${r.staleness.markers.map((m) => `\`${m}\``).join(", ")}) in ${r.staleness.files} knowledge files`, r.staleness.hits.map((x) => `${x.path}:${x.line} \`${x.marker}\`: ${x.text}`), "None.");
  list("Content paths that no longer resolve", r.staleness.deadPaths.map((x) => `${x.path}:${x.line}: \`${x.target}\``), "Every path resolves.");
  list("Memory links that resolve nowhere", r.staleness.memLinks.map((x) => `${x.file}: [[${x.link}]]`), "None.");

  L.push("## Knowledge health", "");
  const { knownIssues, logs, vaultSources, instructions, staleDays } = r.health;
  list(`Known issues still open and unseen for ${staleDays} days`, knownIssues.staleOpen.map((k) => `${k.id} ${k.title} (last seen ${k.lastSeen}, ${k.days} days ago)`), "None.");
  list("Session logs failing their schema", logs.invalidV2.map((l) => `\`${l.rel}\`: ${l.errors.join("; ")}`), "Every v2 and v3 log validates.");
  L.push(`Session logs checked: ${logs.v3} v3, ${logs.v2} v2, ${logs.v1} older.`, "");
  list("Vault sources that do not resolve", vaultSources.map((s) => `\`${s.item}\`: ${s.detail ?? s.source}`), "Every source resolves.");
  list("Missing instruction imports", instructions.missingImports.map((file) => `\`${file}\``), "None.");
  if (instructions.importsUnapproved) L.push("External instruction imports are not approved. The imported instructions are missing from sessions.", "");
  const mi = instructions.memoryIndex;
  L.push(`Always loaded: ${kb(instructions.alwaysLoadedBytes)}${mi ? `; MEMORY.md ${mi.lines} lines, ${kb(mi.bytes)}${mi.overLimit ? " (over the load limit)" : ""}` : ""}.`, "");

  L.push("## Cleanup candidates (nothing is deleted)", "");
  list(`Backups older than ${r.days} days (.dodd/backups)`, r.cleanup.backups.map((b) => `${b.name}: ${b.days} days, ${kb(b.bytes)}`), "None.");
  list("Session folders without a summary.md", r.cleanup.noSummary.map((p) => p), "None.");
  list("Item folders without a README.md", r.cleanup.noReadme.map((p) => p), "None.");
  list("Folders that can't be read", r.cleanup.unreadable, "None.");
  list("Empty folders", r.cleanup.empty.map((p) => p), "None.");
  list("Files over 5 MB", r.cleanup.large.map((f) => `${f.path}: ${kb(f.bytes)}`), "None.");
  return L.join("\n");
}
