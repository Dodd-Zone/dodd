import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CST, isAlias, isMap, isNode, isPair, isScalar, isSeq, Lexer, parse as parseYaml, parseDocument, stringify as stringifyYaml, visit, type YAMLSeq } from "yaml";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { localDate } from "@dodd/core-lib/local-date";
import { projectMatches } from "@dodd/core-lib/project-identity";
import { loadSqlite } from "@dodd/core-lib/scheduler-lease";
import { loadTaskSettings, openTaskStore, projectResolver, recordActivity, type Task } from "@dodd/tasks";
import { answerPreconditionOf, listDecisions, type Decision } from "@dodd/tasks/decisions";
import { folderMemory } from "@dodd/core-lib/file-memory";
import { listPresence } from "@dodd/core-lib/presence";
import { hasProof } from "./proof.ts";
import { readPrStates } from "./pr-states.ts";
import { countsAsWaiting, tallyWaiting } from "./waiting.ts";
import type {
  LinkedTaskSnapshot,
  LiveWorkerSnapshot,
  PrStatusSnapshot,
  ResolvedRoadmap,
  ResolvedRoadmapItem,
  ResolvedRoadmapPhase,
  ResolvedRoadmapStream,
  RoadmapBlocker,
  RoadmapCustomSection,
  RoadmapHealthProblem,
  RoadmapItemStatus,
  RoadmapKind,
  RoadmapMilestone,
  RoadmapOwnerAction,
  RoadmapPhase,
  RoadmapStream,
  RoadmapStreamError,
  RoadmapStreamItem,
  RoadmapSummary,
  RoadmapTaskQuery,
  RoadmapViewType,
  RoadmapWaitingItem,
  StatusCounts,
} from "./types.ts";

const VALID_STATUSES = new Set<RoadmapItemStatus>(["done", "doing", "waiting", "blocked", "todo", "dropped"]);
const VALID_VIEWS = new Set<RoadmapViewType>(["phases", "timeline", "matrix", "dependencies"]);
const VALID_KINDS = new Set<RoadmapKind>(["program", "phased-migration", "release-train", "milestone-timeline"]);
const STALE_MS = 48 * 3_600_000;
/** An active stream or roadmap that nobody has touched for this long: Health and the brief say so. */
const STALLED_MS = 14 * 86_400_000;

interface PresenceRow {
  session: string;
  harness?: string;
  state: string;
  branch?: string;
  task?: string;
  note?: { doing?: string };
}

function emptyCounts(): StatusCounts {
  return { done: 0, doing: 0, waiting: 0, blocked: 0, todo: 0, dropped: 0, total: 0, pct: 0 };
}

function tallyStatuses(statuses: RoadmapItemStatus[]): StatusCounts {
  const c = emptyCounts();
  for (const st of statuses) {
    c[st] += 1;
    if (st !== "dropped") c.total += 1;
  }
  c.pct = c.total ? Math.round((100 * c.done) / c.total) : 0;
  return c;
}

function sumCounts(parts: StatusCounts[]): StatusCounts {
  const c = emptyCounts();
  for (const p of parts) {
    c.done += p.done;
    c.doing += p.doing;
    c.waiting += p.waiting;
    c.blocked += p.blocked;
    c.todo += p.todo;
    c.dropped += p.dropped;
    c.total += p.total;
  }
  c.pct = c.total ? Math.round((100 * c.done) / c.total) : 0;
  return c;
}

function asStatus(raw: unknown): RoadmapItemStatus {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return VALID_STATUSES.has(s as RoadmapItemStatus) ? (s as RoadmapItemStatus) : "todo";
}

function taskStatusToRoadmap(t: Task): RoadmapItemStatus {
  if (t.category === "closed") return t.status === "dropped" ? "dropped" : "done";
  if (t.category === "active") return "doing";
  if (t.category === "waiting") return "waiting";
  if (t.category === "blocked") return "blocked";
  return "todo";
}

/** `broken`: there is frontmatter, but it can't be parsed, so nothing it says is in `data`. */
function parseFrontmatter(raw: string): { data: Record<string, unknown>; h1?: string; broken?: true } {
  const m = raw.match(/^---(?:yaml|json)?\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  let data: Record<string, unknown> = {};
  let broken = false;
  let body = raw;
  if (m) {
    try {
      const parsed = parseYaml(m[1]);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      broken = true; // surfaces via the title fallback
    }
    body = raw.slice(m[0].length);
  }
  const h1 = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  return { data, h1, ...(broken ? { broken } : {}) };
}

/** Keys whose values name a step or a task. YAML reads an unquoted `1.2` or `1.10` as a number (1.10 as
 *  1.1), so for these the number's source text is kept as a string: `blocked_by: [1.10]` names step "1.10". */
const REF_KEYS = new Set(["id", "step", "task", "depends_on", "blocked_by"]);

function keepRefNumbersAsWritten(doc: ReturnType<typeof parseDocument>): void {
  const asText = (n: unknown) => {
    if (isScalar(n) && typeof n.value === "number" && typeof n.source === "string") n.value = n.source;
  };
  visit(doc, {
    Pair(_, pair) {
      if (!isScalar(pair.key) || !REF_KEYS.has(String(pair.key.value))) return;
      if (isSeq(pair.value)) pair.value.items.forEach(asText);
      else asText(pair.value);
    },
  });
}

function parseData(text: string): unknown {
  const doc = parseDocument(text);
  if (doc.errors.length) throw doc.errors[0];
  keepRefNumbersAsWritten(doc);
  return doc.toJS();
}

const parseDataFile = (filePath: string): unknown => parseData(readFileSync(filePath, "utf8"));

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** Absent, or a list with nothing but text: strArr leaves nothing out of it. */
function isTextList(v: unknown): boolean {
  return v === undefined || v === null || (Array.isArray(v) && v.every((x) => typeof x === "string"));
}

function strArr(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim()) : [];
}

/** A `depends_on` / `blocked_by` value: each text or number entry is a ref (one text value is a list of
 *  one); any other entry is kept, as YAML text, in `invalid` so it can never release the step. */
function refList(v: unknown): { refs: string[]; invalid: string[] } {
  if (v === undefined || v === null) return { refs: [], invalid: [] };
  const entries = Array.isArray(v) ? v : [v];
  const refs: string[] = [];
  const invalid: string[] = [];
  for (const x of entries) {
    if (typeof x === "string" && x.trim()) refs.push(x.trim());
    else if (typeof x === "number" && Number.isFinite(x)) refs.push(String(x));
    else invalid.push(stringifyYaml(x, { lineWidth: 0 }).trim() || String(x));
  }
  return { refs, invalid };
}

/** A step or task reference that YAML may have read as a number. */
function refText(v: unknown): string | undefined {
  return typeof v === "number" && Number.isFinite(v) ? String(v) : str(v);
}

function normalizeQuery(raw: unknown): RoadmapTaskQuery | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const q = raw as Record<string, unknown>;
  const project = str(q.project);
  const labels = strArr(q.labels);
  const owner = q.owner === "me" || q.owner === "ai" ? q.owner : undefined;
  const includeClosed = q.includeClosed === true;
  if (!project && !labels.length && !owner) return undefined;
  return { project, labels: labels.length ? labels : undefined, owner, includeClosed };
}

function normalizeItem(raw: unknown): RoadmapStreamItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const task = refText(r.task);
  const title = str(r.title) ?? (task ? `Task ${task}` : undefined);
  const depends = refList(r.depends_on);
  const blocked = refList(r.blocked_by);
  const invalid = [...depends.invalid, ...blocked.invalid];
  if (!title) return null;
  const dimensions =
    r.dimensions && typeof r.dimensions === "object" && !Array.isArray(r.dimensions)
      ? Object.fromEntries(
          Object.entries(r.dimensions as Record<string, unknown>)
            .filter(([, v]) => typeof v === "string" && v.trim())
            .map(([k, v]) => [k, String(v).trim()]),
        )
      : undefined;
  return {
    id: refText(r.id) ?? refText(r.step),
    step: refText(r.step),
    title,
    status: asStatus(r.status),
    owner: r.owner === "me" || r.owner === "ai" ? r.owner : undefined,
    task,
    note: str(r.note),
    links: strArr(r.links),
    due: str(r.due),
    scheduled: str(r.scheduled),
    depends_on: depends.refs,
    blocked_by: blocked.refs,
    ...(invalid.length ? { invalid_refs: invalid } : {}),
    dimensions,
  };
}

function normalizePhase(raw: unknown, idx: number): RoadmapPhase | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const title = str(r.title) ?? `Phase ${idx + 1}`;
  const id = str(r.id) ?? String(idx + 1);
  const items = Array.isArray(r.items)
    ? r.items.map(normalizeItem).filter((it): it is RoadmapStreamItem => it !== null)
    : [];
  const query = normalizeQuery(r.query);
  return { id, title, items, ...(query ? { query } : {}) };
}

function normalizeOwnerActions(raw: unknown, defaultStream?: string): RoadmapOwnerAction[] {
  if (!Array.isArray(raw)) return [];
  const out: RoadmapOwnerAction[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const r = row as Record<string, unknown>;
    const title = str(r.title);
    if (!title) continue;
    out.push({
      title,
      why: str(r.why),
      task: str(r.task),
      stream: str(r.stream) ?? defaultStream,
    });
  }
  return out;
}

function normalizeSections(raw: unknown, dir: string, prefix: string): RoadmapCustomSection[] {
  if (!Array.isArray(raw)) return [];
  const out: RoadmapCustomSection[] = [];
  for (let i = 0; i < raw.length; i++) {
    const row = raw[i];
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const r = row as Record<string, unknown>;
    const title = str(r.title) ?? `Section ${i + 1}`;
    const id = str(r.id) ?? `${prefix}-${i + 1}`;
    const open = r.open !== false;
    const file = str(r.file);
    if (file) {
      const abs = resolve(dir, file);
      const relCheck = relative(dir, abs);
      if (isAbsolute(file) || relCheck.startsWith("..") || isAbsolute(relCheck)) {
        out.push({ id, title, markdown: "", file, open, error: `Section path escapes roadmap folder: ${file}` });
        continue;
      }
      try {
        out.push({ id, title, markdown: readFileSync(abs, "utf8"), file, open });
      } catch (e) {
        out.push({ id, title, markdown: "", file, open, error: (e as Error).message });
      }
    } else {
      const markdown = typeof r.content === "string" ? r.content : typeof r.markdown === "string" ? r.markdown : "";
      if (markdown.trim()) out.push({ id, title, markdown, open });
    }
  }
  return out;
}

function normalizeStream(raw: unknown, fallbackId: string, dir?: string): RoadmapStream {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { id: fallbackId, title: fallbackId, phases: [], error: "Stream file must be a mapping" };
  }
  const r = raw as Record<string, unknown>;
  const id = str(r.stream) ?? str(r.id) ?? fallbackId;
  const title = str(r.title) ?? id;
  const phases = Array.isArray(r.phases)
    ? r.phases.map((p, i) => normalizePhase(p, i)).filter((p): p is RoadmapPhase => p !== null)
    : [];
  const query = normalizeQuery(r.query);
  if (!phases.length && query) {
    phases.push({ id: "tasks", title: "Tasks", items: [], query });
  }
  return {
    id,
    title,
    session: str(r.session),
    mission: str(r.mission),
    updated: str(r.updated),
    summary: str(r.summary),
    phases,
    owner_actions: normalizeOwnerActions(r.owner_actions, id),
    next: strArr(r.next),
    sections: dir ? normalizeSections(r.sections, dir, `sec-${id}`) : [],
  };
}

function queryTasks(q: RoadmapTaskQuery, allTasks: Task[]): RoadmapStreamItem[] {
  return allTasks
    .filter((t) => {
      if (!q.includeClosed && t.category === "closed") return false;
      if (q.project && t.project !== q.project) return false;
      if (q.owner && t.owner !== q.owner) return false;
      if (q.labels?.length && !q.labels.every((l) => (t.labels ?? []).includes(l))) return false;
      return true;
    })
    .map((t) => ({
      id: t.id,
      title: t.title,
      status: taskStatusToRoadmap(t),
      owner: t.owner,
      task: t.id,
      due: t.due,
      scheduled: t.scheduled,
    }));
}

function toTaskSnapshot(t: Task): LinkedTaskSnapshot {
  return {
    id: t.id,
    key: t.key,
    title: t.title,
    status: t.status,
    category: t.category ?? "open",
    owner: t.owner,
    due: t.due,
    scheduled: t.scheduled,
    pr: t.pr,
    branch: t.branch,
  };
}

function toLiveWorker(rec: PresenceRow): LiveWorkerSnapshot {
  return {
    session: rec.session,
    harness: rec.harness ?? "claude-code",
    state: rec.state,
    branch: rec.branch,
    doing: rec.note?.doing,
  };
}

function isStale(updated: string | undefined, nowMs: number): boolean {
  if (!updated) return false;
  const ts = Date.parse(updated);
  return Number.isFinite(ts) && nowMs - ts > STALE_MS;
}

/** The latest of `dates` when it is older than STALLED_MS; undefined with no readable date (nothing to judge by). */
function stalledSince(dates: readonly (string | undefined)[], nowMs: number): string | undefined {
  const last = dates.filter((d): d is string => Number.isFinite(Date.parse(d ?? ""))).sort((a, b) => Date.parse(a) - Date.parse(b)).pop();
  if (!last || nowMs - Date.parse(last) <= STALLED_MS) return undefined;
  // A day stays the day it was written as: turned into a moment, it would read as the day before west of UTC.
  return /^\d{4}-\d{2}-\d{2}$/.test(last) ? last : new Date(Date.parse(last)).toISOString();
}

/** Nothing is left to do: every step is done or dropped, and there is at least one. */
function allSettled(c: StatusCounts): boolean {
  return c.total + c.dropped > 0 && c.done === c.total;
}

/** A real calendar day written as YYYY-MM-DD. */
function isDay(v: string | undefined): boolean {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const at = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().startsWith(v);
}

/** `closed`: the day a person closed the roadmap, today or earlier: a day to come closes nothing yet. With `status: complete` it reads as complete, also with open
 *  steps; `complete` without it leaves the steps to decide, so a forgotten word hides no open work.
 *  `released`: steps stored as blocked that readiness now reports as todo. They count as blocked here, so a
 *  roadmap does not fall back from active to draft because what it waited on closed. */
function deriveRoadmapStatus(explicit: string | undefined, closed: string | undefined, counts: StatusCounts, released = 0): string {
  const norm = explicit?.trim().toLowerCase();
  if (norm === "archived" || norm === "on-hold") return norm;
  if (allSettled(counts) || (norm === "complete" && isDay(closed) && closed! <= localDate())) return "complete";
  if (counts.doing > 0 || counts.done > 0 || counts.waiting > 0 || counts.blocked > 0 || released > 0) return "active";
  return "draft";
}

/** One lookup for every task reference a roadmap makes (a step's `task:`, a blocker, an owner action, a
 *  question's asker): a task id (T-0042) or key (CSA-12), any case. A key two tasks share resolves to neither. */
type TaskResolver = (ref: string | undefined) => Task | undefined;

function taskResolver(tasks: readonly Task[]): TaskResolver {
  const byRef = new Map<string, Task | null>();
  const add = (k: string, t: Task) => {
    const prev = byRef.get(k);
    byRef.set(k, prev === undefined || prev?.id === t.id ? t : null);
  };
  const ids = new Set(tasks.map((t) => t.id.toUpperCase()));
  for (const t of tasks) add(t.id.toUpperCase(), t);
  // A key never shadows an id.
  for (const t of tasks) if (t.key && !ids.has(t.key.toUpperCase())) add(t.key.toUpperCase(), t);
  return (ref) => (ref ? byRef.get(ref.trim().toUpperCase()) ?? undefined : undefined);
}

/** The ids of the tasks that carry this key, when they are more than one: the resolver above then finds neither. */
export function tasksSharingKey(tasks: readonly Task[], ref: string): string[] {
  const key = ref.trim().toUpperCase();
  const ids = [...new Set(tasks.filter((t) => t.key?.toUpperCase() === key).map((t) => t.id))].sort();
  return ids.length > 1 ? ids : [];
}

/** A step's status before readiness: as its linked task ended (done or dropped) when that task is closed, else
 *  as written. A step done with proof stays done when its task is dropped: the proof is the step's own. */
function baseStatus(it: RoadmapStreamItem, resolveTask: TaskResolver): RoadmapItemStatus {
  // Dropping a step is its own decision: a task it shares with another step does not bring it back.
  if (it.status === "dropped") return "dropped";
  const task = resolveTask(it.task);
  if (task?.category !== "closed") return it.status;
  const ended = taskStatusToRoadmap(task);
  return ended === "dropped" && it.status === "done" && hasProof(it.note) ? "done" : ended;
}

/** A dropped blocker will never be done, and nobody said the step can go without it: a person decides. */
/** A status as a person says it. */
const inWords = (status: string) => (status === "todo" ? "to do" : status);
const DROPPED_BLOCKER = "was dropped; if this step can go on without it, remove it from the list";

const normRef = (s: string) => s.trim().toLowerCase();

/** What each step waits for and whether it can start now (ResolvedRoadmapItem.ready).
 *
 *  A ref is a task (id or key, resolved when the task is closed but not dropped) or a step (its id or number,
 *  resolved when done; `<stream>:<step>` names a step in another stream). A step ref looks in the step's own
 *  stream first, then in every stream. A ref with a colon is first a step id as written (`qa:signoff`),
 *  else `<stream>:<step>`. A step linked to the task a ref names (a query row) counts as that task. A ref
 *  never resolves when it names nothing, is not text or a number, names the step itself or its own task,
 *  matches both a task and a step, matches a step id as written and a different `<stream>:<step>`, or
 *  matches more than one step at the level it was found: the step stays blocked and the blocker says why. So a typo, a
 *  duplicate id or a YAML value read the wrong way never releases a step. Only a step that is stored
 *  blocked or todo, and declares at least one blocker, can be ready. */
function resolveReadiness(streams: RoadmapStream[], resolveTask: TaskResolver): Map<RoadmapStreamItem, { blockers: RoadmapBlocker[]; ready: boolean }> {
  interface StepAt { it: RoadmapStreamItem; stream: string }
  const steps = new Map<string, StepAt[]>();
  for (const s of streams) {
    for (const p of s.phases) {
      for (const it of p.items) {
        for (const ref of new Set([it.id, it.step].filter((r): r is string => !!r).map(normRef))) {
          const at = steps.get(ref) ?? [];
          at.push({ it, stream: s.id });
          steps.set(ref, at);
        }
      }
    }
  }
  const stepBlocker = (ref: string, step: RoadmapStreamItem): RoadmapBlocker => {
    const st = baseStatus(step, resolveTask);
    return { ref, kind: "step", title: step.title, status: st, resolved: st === "done", ...(st === "dropped" ? { reason: DROPPED_BLOCKER } : {}) };
  };

  const out = new Map<RoadmapStreamItem, { blockers: RoadmapBlocker[]; ready: boolean }>();
  for (const s of streams) {
    for (const p of s.phases) {
      for (const it of p.items) {
        const refs = [...new Set([...(it.depends_on ?? []), ...(it.blocked_by ?? [])])];
        const invalid = it.invalid_refs ?? [];
        if (!refs.length && !invalid.length) continue;
        const ownTask = resolveTask(it.task);
        const blockers: RoadmapBlocker[] = refs.map((ref) => {
          const colon = ref.indexOf(":");
          // The ref as a step id, as written (a step id may itself hold a colon, `qa:signoff`).
          const all = steps.get(normRef(ref)) ?? [];
          const same = all.filter((x) => x.stream === s.id);
          const literal = same.length ? same : all;
          // `<stream>:<step>`: the step in that stream.
          const qualified =
            colon > 0 ? (steps.get(normRef(ref.slice(colon + 1))) ?? []).filter((x) => normRef(x.stream) === normRef(ref.slice(0, colon))) : [];
          if (literal.length && qualified.length && qualified.some((x) => !literal.some((l) => l.it === x.it))) {
            return { ref, kind: "unknown", resolved: false, reason: `names both step ${ref} and step ${ref.slice(colon + 1)} in stream ${ref.slice(0, colon)}; rename one of them` };
          }
          const task = colon > 0 ? undefined : resolveTask(ref);
          // A step linked to the task the ref names (a stream's query row for that task, whose id is the task
          // id) is that task, not a second thing the ref could mean.
          let candidates = literal.length ? literal : qualified;
          if (task) candidates = candidates.filter((x) => resolveTask(x.it.task)?.id !== task.id);
          if (candidates.length === 1 && candidates[0].it === it) return { ref, kind: "step", resolved: false, reason: "names this step itself" };
          if (task && ownTask && task.id === ownTask.id) return { ref, kind: "task", title: task.title, status: task.status, resolved: false, reason: "is this step's own task" };
          if (task && candidates.length) return { ref, kind: "unknown", resolved: false, reason: `names both task ${task.id} and a step; write the step as <stream>:<step>` };
          if (task) {
            const dropped = taskStatusToRoadmap(task) === "dropped";
            return { ref, kind: "task", title: task.title, status: task.status, resolved: task.category === "closed" && !dropped, ...(dropped ? { reason: DROPPED_BLOCKER } : {}) };
          }
          if (candidates.length > 1) {
            const where = [...new Set(candidates.map((x) => x.stream))].join(", ");
            return { ref, kind: "step", resolved: false, reason: `matches ${candidates.length} steps (in ${where}); write it as <stream>:<step>` };
          }
          if (candidates.length === 1) return stepBlocker(ref, candidates[0].it);
          return { ref, kind: "unknown", resolved: false, reason: "matches no task or step" };
        });
        for (const text of invalid) blockers.push({ ref: text, kind: "unknown", resolved: false, reason: "is not a step or task reference" });
        const own = baseStatus(it, resolveTask);
        out.set(it, { blockers, ready: (own === "blocked" || own === "todo") && blockers.every((b) => b.resolved) });
      }
    }
  }
  return out;
}


function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return !!rel && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** The README a roadmap's mission reference names (`content/missions/<slug>/README.md`, `missions/<slug>` or a bare
 *  slug); undefined when it leads out of the content folder. */
function missionReadme(contentDir: string, ref: string): string | undefined {
  const clean = ref.trim().replace(/\\/g, "/").replace(/^content\//, "").replace(/\/+$/, "");
  const path = !clean.includes("/") ? `missions/${clean}/README.md` : clean.toLowerCase().endsWith(".md") ? clean : `${clean}/README.md`;
  const file = resolve(contentDir, path);
  return inside(resolve(contentDir), file) ? file : undefined;
}

const UNREAD = Symbol("unread");

/** `project:` of a mission's README; UNREAD when the file is there and can't be read. A link that leads out of the
 *  content folder is not followed. */
function missionProject(contentDir: string, file: string): unknown {
  try {
    if (!inside(realpathSync(contentDir), realpathSync(file))) return undefined;
    const doc = parseFrontmatter(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    return doc.broken ? UNREAD : doc.data.project;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR" ? undefined : UNREAD;
  }
}

/** Which project a roadmap belongs to. Made once per call of the store, so the project settings are read once for
 *  all roadmaps and each mission file at most once. */
function projectFinder(contentDir: string) {
  const settings = loadTaskSettings(contentDir);
  const canonical = projectResolver(settings);
  const keys = new Set(settings.projects.map((p) => p.key));
  /** The key of the registered project that `name` (a key, name or alias) stands for. */
  const keyOf = (name: unknown): string | undefined => {
    const key = typeof name === "string" || typeof name === "number" ? canonical(String(name)) : null;
    return key && keys.has(key) ? key : undefined;
  };
  const byMission = new Map<string, string | undefined>();
  const unreadable = new Set<string>();
  const ofMission = (ref: string): string | undefined => {
    const file = missionReadme(contentDir, ref);
    if (!file) return undefined;
    if (!byMission.has(file)) {
      const found = missionProject(contentDir, file);
      if (found === UNREAD) unreadable.add(file);
      byMission.set(file, keyOf(found));
    }
    return byMission.get(file);
  };
  /** The one project all `missions` belong to. */
  const sharedBy = (missions: string[]): string | undefined => {
    const found = new Set(missions.map(ofMission));
    return found.size === 1 ? [...found][0] : undefined;
  };
  /** Whether one of `missions` is there and can't be read, so that its project is not known. */
  const anyUnread = (missions: string[]) => missions.some((ref) => (ofMission(ref), unreadable.has(missionReadme(contentDir, ref) ?? "")));
  /** The keys of the projects that share `name`, when more than one does. */
  const namesakes = (name: unknown): string[] => {
    const found = typeof name === "string" || typeof name === "number" ? projectMatches(settings.projects, String(name)) : [];
    return found.length > 1 ? found.map((p) => p.key) : [];
  };
  return { keyOf, sharedBy, anyUnread, namesakes };
}

/** The YAML errors whose message is the parser's own words. The others quote the file (a tag, a directive, a
 *  stray token), and so may one a later parser adds. */
const QUOTELESS_YAML =new Set(["BAD_ALIAS", "BAD_INDENT", "BAD_PROP_ORDER", "BAD_SCALAR_START", "BLOCK_AS_IMPLICIT_KEY", "BLOCK_IN_FLOW", "DUPLICATE_KEY", "KEY_OVER_1024_CHARS", "MISSING_CHAR", "MULTILINE_IMPLICIT_KEY", "MULTIPLE_ANCHORS", "MULTIPLE_DOCS", "MULTIPLE_TAGS", "TAB_AS_INDENT"]);

/** Why a stream file can't be read, without a path of this machine or a word of the file: a file error says what
 *  kind, a YAML error gives its first line (the lines after it quote the file) when that line quotes nothing. */
function readFailure(e: unknown): string {
  const err = e as NodeJS.ErrnoException;
  if (err.code === "ENOENT") return "File not found";
  if (err.syscall) return `File can't be read (${err.code})`;
  if (err.code?.startsWith("ERR_")) return "File can't be read"; // Node refused the path, and its message repeats it
  if (err instanceof ReferenceError) return "An alias in the file can't be resolved"; // its message names the alias
  if (err.name === "YAMLParseError" && !QUOTELESS_YAML.has(err.code ?? "")) {
    const at = (e as { linePos?: { line: number; col: number }[] }).linePos?.[0];
    return `Not valid YAML (${err.code})${at ? ` at line ${at.line}, column ${at.col}` : ""}`;
  }
  return String(err.message).split("\n")[0].replace(/:$/, "");
}

/** What a read finds besides the roadmap itself. */
interface ReadNotes {
  streamErrors?: RoadmapStreamError[];
  /** `project:` is written, but names no registered project. */
  projectProblem?: string;
}

function readRoadmapDir(
  dir: string,
  slug: string,
  allTasks: Task[],
  openDecisions: Decision[],
  presenceRows: PresenceRow[],
  prCache: Map<string, PrStatusSnapshot>,
  projects: ReturnType<typeof projectFinder>,
  notes: ReadNotes = {},
): ResolvedRoadmap {
  const nowMs = Date.now();
  const readmePath = join(dir, "README.md");
  const yamlPath = [join(dir, "roadmap.yaml"), join(dir, "roadmap.yml"), join(dir, "roadmap.json")].find((p) =>
    existsSync(p),
  );

  let fm: Record<string, unknown> = {};
  let h1: string | undefined;
  let readmeBroken = false;
  let mtime = 0;

  if (existsSync(readmePath)) {
    try {
      mtime = Math.max(mtime, statSync(readmePath).mtimeMs);
      const parsed = parseFrontmatter(readFileSync(readmePath, "utf8").replace(/^\uFEFF/, ""));
      fm = parsed.data;
      h1 = parsed.h1;
      readmeBroken = !!parsed.broken;
    } catch {
      readmeBroken = true;
    }
  }

  // Every write of an agent's presence has the roadmaps read again, and parsing their files is most of that. The caller gets a copy.
  const known = folderMemory("roadmap-files", resolve(dir));
  const parsedFile = (file: string): unknown => structuredClone(known.read(file, parseDataFile));

  let cfg: Record<string, unknown> = {};
  let parseError: string | undefined;
  if (yamlPath) {
    try {
      mtime = Math.max(mtime, statSync(yamlPath).mtimeMs);
      const raw = parsedFile(yamlPath);
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        cfg = raw as Record<string, unknown>;
      } else {
        parseError = `${basename(yamlPath)} must be a mapping`;
      }
    } catch (e) {
      parseError = `Could not parse ${basename(yamlPath)}: ${(e as Error).message}`;
    }
  }

  const rawStreams: RoadmapStream[] = [];
  const streamsDir = join(dir, "streams");
  // Where each stream was read from, and why it failed in words that may be shown anywhere.
  const sources = new Map<RoadmapStream, { file?: string; reason?: string }>();
  const addStream = (stream: RoadmapStream, file?: string, reason?: string) => {
    rawStreams.push(stream);
    sources.set(stream, { file: file?.replace(/\\/g, "/"), reason });
  };

  // A roadmap written in one file is its own only stream, so what the file says is said once, by the stream.
  let oneFile = false;
  if (Array.isArray(cfg.streams)) {
    for (let i = 0; i < cfg.streams.length; i++) {
      const entry = cfg.streams[i];
      if (entry && typeof entry === "object" && !Array.isArray(entry) && typeof (entry as { file?: unknown }).file === "string") {
        const rel = String((entry as { file: string }).file);
        const fallbackId = basename(rel).replace(/\.(yaml|yml|json)$/i, "") || `stream-${i + 1}`;
        const abs = resolve(dir, rel);
        const relCheck = relative(dir, abs);
        if (isAbsolute(rel) || relCheck.startsWith("..") || isAbsolute(relCheck)) {
          // A path written as absolute is named by its file name only.
          addStream({ id: fallbackId, title: fallbackId, phases: [], error: `Stream path escapes roadmap folder: ${rel}` }, isAbsolute(rel) || isAbsolute(relCheck) ? basename(rel) : relCheck, "Stream path escapes roadmap folder");
          continue;
        }
        try {
          mtime = Math.max(mtime, statSync(abs).mtimeMs);
          addStream(normalizeStream(parsedFile(abs), fallbackId, dir), relCheck);
        } catch (e) {
          addStream({ id: fallbackId, title: fallbackId, phases: [], error: (e as Error).message }, relCheck, readFailure(e));
        }
      } else {
        addStream(normalizeStream(entry, `stream-${i + 1}`, dir));
      }
    }
  } else if (existsSync(streamsDir)) {
    const files = readdirSync(streamsDir)
      .filter((f) => /\.(yaml|yml|json)$/i.test(f))
      .sort();
    for (const f of files) {
      const abs = join(streamsDir, f);
      const fallbackId = f.replace(/\.(yaml|yml|json)$/i, "");
      try {
        mtime = Math.max(mtime, statSync(abs).mtimeMs);
        addStream(normalizeStream(parsedFile(abs), fallbackId, dir), `streams/${f}`);
      } catch (e) {
        addStream({ id: fallbackId, title: fallbackId, phases: [], error: (e as Error).message }, `streams/${f}`, readFailure(e));
      }
    }
  } else if (Array.isArray(cfg.phases)) {
    oneFile = true;
    rawStreams.push(normalizeStream({ id: "main", title: str(cfg.title) ?? str(fm.title) ?? h1 ?? slug, ...cfg }, "main", dir));
  }
  known.done();

  // Expand any query-driven phases before counting task usage.
  const queryRows = new Set<RoadmapStreamItem>();
  for (const s of rawStreams) {
    for (const p of s.phases) {
      if (p.query && !p.items.length) {
        p.items = queryTasks(p.query, allTasks);
        for (const it of p.items) queryRows.add(it);
      }
    }
  }

  // Every task reference (a step's task, a blocker, an owner action, a question's asker) goes through one
  // case-insensitive id-or-key lookup, and everything below is keyed by the resolved task id.
  const resolveTask = taskResolver(allTasks);
  const taskUse = new Map<string, number>();
  // Tasks with a step that speaks for them: one still open, or one that is done as the task is. A dropped step beside it
  // is a decision. A query's row is the task itself and speaks for nothing.
  const taskHeld = new Set<string>();
  // The first stream whose step uses a task: where a question that task asked waits.
  const taskStream = new Map<string, RoadmapStream>();
  for (const s of rawStreams) {
    for (const p of s.phases) {
      for (const it of p.items) {
        const id = resolveTask(it.task)?.id;
        if (id) taskUse.set(id, (taskUse.get(id) ?? 0) + 1);
        if (id && !queryRows.has(it) && it.status !== "dropped" && (it.status !== "done" || resolveTask(id)?.category === "closed")) taskHeld.add(id);
        if (id && !taskStream.has(id)) taskStream.set(id, s);
      }
    }
  }

  const presenceByTask = new Map<string, PresenceRow>();
  const presenceBySession = new Map<string, PresenceRow>();
  for (const row of presenceRows) {
    const taskId = row.task ? resolveTask(row.task)?.id ?? row.task : undefined;
    if (taskId && !presenceByTask.has(taskId)) presenceByTask.set(taskId, row);
    if (!presenceBySession.has(row.session)) presenceBySession.set(row.session, row);
  }

  const readiness = resolveReadiness(rawStreams, resolveTask);
  let driftCount = 0;
  let released = 0;
  const resolvedStreams: ResolvedRoadmapStream[] = rawStreams.map((s) => {
    const phases: ResolvedRoadmapPhase[] = s.phases.map((p) => {
      const items: ResolvedRoadmapItem[] = p.items.map((it) => {
        const linked = resolveTask(it.task);
        let effectiveStatus = baseStatus(it, resolveTask);
        let drift: string | undefined;
        const rd = readiness.get(it);

        if (linked) {
          const isClosed = linked.category === "closed";
          if (isClosed && it.status !== effectiveStatus) {
            drift = `Task ${linked.id} is ${inWords(linked.status)}, but the plan says ${inWords(it.status)}`;
          } else if (!isClosed && (it.status === "dropped" ? !taskHeld.has(linked.id) : it.status === "done" && (taskUse.get(linked.id) ?? 0) < 2)) {
            drift = `The plan says ${inWords(it.status)}, but task ${linked.id} is still ${inWords(linked.status)}`;
          } else if (it.status === "dropped" && isClosed && taskStatusToRoadmap(linked) === "done" && !taskHeld.has(linked.id)) {
            // Dropped by hand, or by a sync before the task was reopened and finished: the file can't tell, so a person decides.
            drift = `Task ${linked.id} is ${linked.status}, but this step is dropped: mark it done with proof, or remove the task from it`;
          }
        }
        if (drift) driftCount += 1;

        // A step stored as blocked whose blockers all closed is no longer blocked: derived, the file is left alone.
        if (rd?.ready && effectiveStatus === "blocked") {
          effectiveStatus = "todo";
          released += 1;
        }
        const worker = linked ? presenceByTask.get(linked.id) : it.task ? presenceByTask.get(it.task) : undefined;
        const links = [...(it.links ?? [])];
        if (linked?.pr && !links.includes(linked.pr)) links.push(linked.pr);
        const linkStates: Record<string, PrStatusSnapshot> = {};
        for (const u of links) {
          const hit = prCache.get(u.toLowerCase());
          if (hit) linkStates[u] = hit;
        }

        return {
          ...it,
          links,
          effectiveStatus,
          ...(rd ? { blockers: rd.blockers } : {}),
          ...(rd?.ready && effectiveStatus === "todo" ? { ready: true } : {}),
          ...(drift ? { drift } : {}),
          ...(effectiveStatus === "done" && !queryRows.has(it) && !hasProof(it.note) ? { unproven: true } : {}),
          ...(linked ? { linkedTask: toTaskSnapshot(linked) } : {}),
          ...(worker ? { liveWorker: toLiveWorker(worker) } : {}),
          ...(Object.keys(linkStates).length ? { linkStates } : {}),
        };
      });
      const counts = tallyStatuses(items.map((i) => i.effectiveStatus));
      return {
        id: p.id,
        title: p.title,
        items,
        counts,
        complete: allSettled(counts),
      };
    });

    const streamCounts = sumCounts(phases.map((p) => p.counts));
    const streamWorker = s.session ? presenceBySession.get(s.session) : undefined;
    return {
      id: s.id,
      title: s.title,
      session: s.session,
      mission: s.mission,
      updated: s.updated,
      stale: isStale(s.updated, nowMs),
      summary: s.summary,
      next: s.next ?? [],
      phases,
      ownerActions: s.owner_actions ?? [],
      sections: s.sections ?? [],
      counts: streamCounts,
      readyCount: phases.reduce((n, p) => n + p.items.filter((i) => i.ready).length, 0),
      ...(streamWorker ? { liveWorker: toLiveWorker(streamWorker) } : {}),
      ...(s.error ? { error: s.error } : {}),
    };
  });

  const withTaskMeta = (taskId?: string) => {
    const t = resolveTask(taskId);
    return t ? { taskKey: t.key, taskStatus: t.status, taskTitle: t.title } : {};
  };

  const waitingOnOwner: RoadmapWaitingItem[] = [];
  const staleOwnerActions: RoadmapWaitingItem[] = [];
  const addAction = (w: RoadmapWaitingItem) => (resolveTask(w.task)?.category === "closed" ? staleOwnerActions : waitingOnOwner).push(w);
  for (const a of oneFile ? [] : normalizeOwnerActions(cfg.owner_actions)) {
    addAction({ kind: "action", title: a.title, why: a.why, task: a.task, streamId: a.stream, ...withTaskMeta(a.task) });
  }
  for (const s of resolvedStreams) {
    for (const a of s.ownerActions) {
      addAction({
        kind: "action",
        streamId: s.id,
        streamTitle: s.title,
        title: a.title,
        why: a.why,
        task: a.task,
        ...withTaskMeta(a.task),
      });
    }
  }
  for (const d of openDecisions) {
    if (d.asked_by.kind !== "task") continue;
    // The task bound when the question was asked (none when null); only a question
    // an older Dodd asked falls back to whichever task holds the ref now.
    const taskId = d.task_id !== undefined ? d.task_id : resolveTask(d.asked_by.ref)?.id;
    if (taskId && taskUse.has(taskId)) {
      const stream = taskStream.get(taskId);
      waitingOnOwner.push({
        kind: "decision",
        ...(stream ? { streamId: stream.id, streamTitle: stream.title } : {}),
        title: d.question,
        task: taskId,
        decisionId: d.id,
        decisionExpected: answerPreconditionOf(d),
        options: d.options,
        ...withTaskMeta(taskId),
      });
    }
  }

  const streamErrors = rawStreams.flatMap((s) => {
    if (!s.error) return [];
    const from = sources.get(s);
    return [{ stream: s.id, ...(from?.file ? { file: from.file } : {}), reason: from?.reason ?? s.error }];
  });
  if (streamErrors.length) notes.streamErrors = streamErrors;

  const rawKind = str(cfg.kind) ?? str(fm.kind);
  const kind: RoadmapKind = rawKind && VALID_KINDS.has(rawKind as RoadmapKind) ? (rawKind as RoadmapKind) : "program";

  const rawViews = strArr(cfg.views).filter((v): v is RoadmapViewType => VALID_VIEWS.has(v as RoadmapViewType));
  const views: RoadmapViewType[] = rawViews.length ? rawViews : ["phases", "timeline", "matrix", "dependencies"];

  const rawDefaultView = str(cfg.default_view);
  const defaultView: RoadmapViewType =
    rawDefaultView && VALID_VIEWS.has(rawDefaultView as RoadmapViewType)
      ? (rawDefaultView as RoadmapViewType)
      : views[0];

  const milestones: RoadmapMilestone[] = Array.isArray(cfg.milestones)
    ? cfg.milestones
        .filter((m): m is Record<string, unknown> => !!m && typeof m === "object" && !Array.isArray(m))
        .map((m, i) => ({
          id: str(m.id) ?? `m-${i + 1}`,
          title: str(m.title) ?? `Milestone ${i + 1}`,
          date: str(m.date) ?? "",
          items: strArr(m.items),
          note: str(m.note),
        }))
        .filter((m) => m.date.length > 0)
    : [];

  const totalCounts = sumCounts(resolvedStreams.map((s) => s.counts));
  const title = str(cfg.title) ?? str(fm.title) ?? h1 ?? slug;
  // A roadmap file that can't be parsed may say otherwise, and it wins: what the README says of closing waits for it.
  const closed = parseError ? undefined : str(cfg.closed) ?? str(fm.closed);
  const status = deriveRoadmapStatus(str(cfg.status) ?? str(fm.status), closed, totalCounts, released);
  const summary = str(cfg.summary) ?? str(fm.summary);
  const updated =
    str(cfg.updated) ??
    str(fm.updated) ??
    resolvedStreams
      .map((s) => s.updated)
      .filter((u): u is string => !!u)
      .sort((a, b) => (Date.parse(a) || 0) - (Date.parse(b) || 0))
      .pop();
  const missions = [...new Set([...strArr(fm.missions), ...strArr(cfg.missions), ...resolvedStreams.map((s) => s.mission).filter((m): m is string => !!m)])];
  const written = [cfg.project, fm.project].find((v) => v !== undefined && v !== null && !(typeof v === "string" && !v.trim()));
  // What can't be read may name another project or another mission, so then the missions don't speak for the roadmap.
  const unread = !!parseError || readmeBroken || streamErrors.length > 0 || ![fm.missions, cfg.missions].every(isTextList);
  const project = written !== undefined ? projects.keyOf(written) : unread ? undefined : projects.sharedBy(missions);
  // The project may stand in a file that can't be read, or follow from a mission that such a file names.
  const projectUnread = written === undefined && (unread || projects.anyUnread(missions));
  if (written !== undefined && !project) {
    const shared = projects.namesakes(written);
    notes.projectProblem =
      typeof written === "object"
        ? "project: must be one project's key, name or alias, not a list or a mapping"
        : shared.length
          ? `The roadmap's project is "${String(written).trim()}", and more than one project has that name or alias (${shared.join(", ")}): write the key of the one you mean`
          : `The roadmap's project is "${String(written).trim()}", and no project has that key, name or alias`;
  }
  // Work on a step's task moves the roadmap even when nobody edits its files. A file or a step's task that can't be read may be
  // the one that moved: then it isn't known whether the roadmap stands still. A reference that finds no task may be the damaged one.
  const dark =
    !!parseError || readmeBroken || streamErrors.length > 0 ||
    (allTasks.some((t) => t.broken) && rawStreams.some((s) => s.phases.some((p) => p.items.some((it) => {
      const linked = resolveTask(it.task);
      return !!it.task && (!linked || !!linked.broken);
    }))));
  const stalled =
    status === "active" && !dark
      ? stalledSince([updated, ...resolvedStreams.map((s) => s.updated), ...allTasks.filter((t) => taskUse.has(t.id)).map((t) => t.updated)], nowMs)
      : undefined;

  return {
    slug,
    id: str(cfg.id) ?? slug,
    title,
    status,
    kind,
    defaultView,
    views,
    summary,
    updated,
    ...(project ? { project } : {}),
    ...(projectUnread ? { projectUnread } : {}),
    missions,
    milestones,
    sections: normalizeSections(cfg.sections, dir, "roadmap"),
    streams: resolvedStreams,
    waitingOnOwner,
    staleOwnerActions,
    counts: totalCounts,
    driftCount,
    readyCount: resolvedStreams.reduce((n, st) => n + st.readyCount, 0),
    unprovenCount: resolvedStreams.flatMap((st) => st.phases).flatMap((p) => p.items).filter((i) => i.unproven).length,
    ...(stalled ? { stalledSince: stalled } : {}),
    mtime,
    ...(parseError ? { error: parseError } : {}),
  };
}

export function listRoadmaps(contentDir: string, stateDir: string): RoadmapSummary[] {
  const root = join(contentDir, "roadmaps");
  if (!existsSync(root)) return [];
  const slugs = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("_") && !d.name.startsWith("."))
    .map((d) => d.name)
    .sort();
  if (!slugs.length) return [];

  const allTasks = openTaskStore({ contentDir, stateDir }).list();
  const openDecisions = listDecisions(stateDir, { open: true });
  const presenceRows = listPresence(stateDir, { includeIdle: false, memory: folderMemory }) as PresenceRow[];
  const prCache = readPrStates(stateDir);
  const projects = projectFinder(contentDir);

  return slugs
    .map((slug) => {
      const notes: ReadNotes = {};
      const r = readRoadmapDir(join(root, slug), slug, allTasks, openDecisions, presenceRows, prCache, projects, notes);
      const waiting = tallyWaiting(r.waitingOnOwner);
      return {
        slug: r.slug,
        title: r.title,
        status: r.status,
        kind: r.kind,
        summary: r.summary,
        updated: r.updated,
        ...(r.project ? { project: r.project } : {}),
        ...(r.projectUnread ? { projectUnread: true } : {}),
        streamCount: r.streams.length,
        streams: r.streams.map((s) => ({ id: s.id, title: s.title, pct: s.counts.pct })),
        waiting,
        waitingCount: waiting.total,
        waitingDecisionIds: r.waitingOnOwner.flatMap((w) => (w.kind === "decision" && w.decisionId ? [w.decisionId] : [])),
        driftCount: r.driftCount,
        readyCount: r.readyCount,
        unprovenCount: r.unprovenCount,
        ...(r.stalledSince ? { stalledSince: r.stalledSince } : {}),
        counts: r.counts,
        mtime: r.mtime,
        ...(r.error ? { error: r.error } : {}),
        ...(notes.streamErrors ? { streamErrors: notes.streamErrors } : {}),
      };
    })
    .sort((a, b) => b.mtime - a.mtime || a.title.localeCompare(b.title, undefined, { numeric: true }));
}

/** The folder of a roadmap, there or not; null for what is no slug. */
function roadmapDir(contentDir: string, slug: string): string | null {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/.test(slug)) return null;
  const root = resolve(contentDir, "roadmaps"), dir = resolve(root, slug);
  return dir.startsWith(root + sep) ? dir : null;
}

export function getRoadmap(contentDir: string, stateDir: string, slug: string): ResolvedRoadmap | null {
  return roadmapReader(contentDir, stateDir)(slug);
}

/** getRoadmap for somebody who needs several roadmaps for one answer: what they share (the tasks, the open questions, the
 *  sessions at work, the projects) is read once, at the first roadmap that is there, and not again. So a reader is made for
 *  one answer and never kept. */
export function roadmapReader(contentDir: string, stateDir: string): (slug: string) => ResolvedRoadmap | null {
  const load = () => ({
    tasks: openTaskStore({ contentDir, stateDir }).list(),
    decisions: listDecisions(stateDir, { open: true }),
    presence: listPresence(stateDir, { includeIdle: false, memory: folderMemory }) as PresenceRow[],
    pr: readPrStates(stateDir),
    projects: projectFinder(contentDir),
  });
  let shared: ReturnType<typeof load> | undefined;
  return (slug) => {
    const dir = roadmapDir(contentDir, slug);
    if (!dir || !existsSync(dir)) return null;
    const { tasks, decisions, presence, pr, projects } = (shared ??= load());
    return readRoadmapDir(dir, slug, tasks, decisions, presence, pr, projects);
  };
}

/** A roadmap as it reads from `dir`, wherever that folder stands: a new one is checked before it takes its place. */
export function readRoadmapFolder(contentDir: string, stateDir: string, dir: string, slug: string): ResolvedRoadmap {
  return readRoadmapDir(dir, slug, openTaskStore({ contentDir, stateDir }).listFromDisk(), [], [], new Map(), projectFinder(contentDir));
}

/** The file a stream is read from, looked up in the order readRoadmapDir reads: the files roadmap.yaml lists, else the
 *  streams folder, else the roadmap file itself. A file that can't be parsed is passed over; a write never lands in one
 *  the roadmap doesn't read. */
function findStreamTargetFile(
  dir: string,
  streamId: string,
  unread: Set<string> = new Set(),
): { file: string; isRootConfig: boolean; streamIndex?: number } | null {
  const note = (abs: string, why: string) => void unread.add(`${fileIn(dir, abs)} (${why})`);
  const read = (abs: string): Record<string, unknown> | null => {
    try {
      const raw = parseDataFile(abs);
      if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
      note(abs, "not a mapping");
    } catch (e) {
      note(abs, readFailure(e));
    }
    return null;
  };
  const idOf = (raw: Record<string, unknown>, abs: string) => str(raw.stream) ?? str(raw.id) ?? basename(abs).replace(/\.(yaml|yml|json)$/i, "");
  const holds = (abs: string) => {
    const raw = read(abs);
    return raw !== null && idOf(raw, abs) === streamId;
  };
  const rootFile = [join(dir, "roadmap.yaml"), join(dir, "roadmap.yml"), join(dir, "roadmap.json")].find((p) => existsSync(p));
  const cfg = rootFile ? read(rootFile) : null;
  // The roadmap file says where the streams are. Without it, what stands in streams/ may be an old copy.
  if (rootFile && !cfg) throw new Error(`Nothing was written. Not read: ${[...unread].join("; ")}`);
  if (rootFile && cfg && Array.isArray(cfg.streams)) {
    for (const [i, entry] of (cfg.streams as (Record<string, unknown> | null)[]).entries()) {
      if (!entry || typeof entry !== "object") continue;
      if (typeof entry.file === "string") {
        const abs = resolve(dir, entry.file);
        const relCheck = relative(dir, abs);
        if (isAbsolute(entry.file) || relCheck.startsWith("..") || isAbsolute(relCheck)) continue;
        if (holds(abs)) return { file: abs, isRootConfig: false };
      } else if ((str(entry.stream) ?? str(entry.id) ?? `stream-${i + 1}`) === streamId) {
        return { file: rootFile, isRootConfig: true, streamIndex: i };
      }
    }
    return null;
  }
  const streamsDir = join(dir, "streams");
  if (existsSync(streamsDir)) {
    const file = readdirSync(streamsDir).filter((f) => /\.(yaml|yml|json)$/i.test(f)).sort().map((f) => join(streamsDir, f)).find(holds);
    return file ? { file, isRootConfig: false } : null;
  }
  if (rootFile && cfg && Array.isArray(cfg.phases) && streamId === (str(cfg.stream) ?? str(cfg.id) ?? "main")) {
    return { file: rootFile, isRootConfig: true };
  }
  return null;
}

const fileIn = (dir: string, file: string) => relative(dir, file).replace(/\\/g, "/");

/** A folder or file of the roadmap that may not be looked into reads as absent. A write must not take it so. */
function assertReachable(dir: string): void {
  for (const folder of [dir, join(dir, "streams")]) {
    try {
      for (const name of readdirSync(folder)) statSync(join(folder, name));
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "EACCES" || code === "EPERM") throw new Error(`Nothing was written: ${folder === dir ? "the roadmap's folder" : "streams/"} can't be read (${code})`);
    }
  }
}

/** How long a write waits for another one to end. */
const LOCK_WAIT_MS = 5_000;

/** One roadmap write at a time in a workspace, over all processes: the dashboard, the MCP server and a job each
 *  read a file, change it and write it back. The lock is the one the task store takes (tasks/src/write-lock.ts),
 *  SQLite's, which the system lets go when a process ends, however it ends. */
export function withRoadmapLock<T>(stateDir: string, write: () => T): T {
  const sqlite = loadSqlite();
  if (!sqlite) throw new Error("Nothing was written: a roadmap write needs a Node runtime with built-in SQLite.");
  let lock: InstanceType<typeof sqlite.DatabaseSync> | undefined;
  try {
    mkdirSync(join(stateDir, "run"), { recursive: true });
    lock = new sqlite.DatabaseSync(join(stateDir, "run", "roadmap-writes.sqlite"));
    lock.exec(`PRAGMA busy_timeout = ${LOCK_WAIT_MS}; BEGIN IMMEDIATE`);
  } catch (e) {
    lock?.close();
    const err = e as { errcode?: number; errstr?: string; code?: string };
    if (err.errcode === 5) throw new Error("Nothing was written: another roadmap write is in progress. Try again.");
    throw new Error(`Nothing was written: the roadmap write lock can't be taken (${err.errstr ?? err.code ?? "unknown error"})`);
  }
  try {
    return write();
  } finally {
    lock.close();
  }
}

/** Where in a YAML document a mapping stands: keys and list places, from the top. */
type YamlPath = (string | number)[];
type Quotes = "PLAIN" | "QUOTE_DOUBLE" | "QUOTE_SINGLE";

const quotesOf = (node: unknown): Quotes => (isScalar(node) && (node.type === "QUOTE_DOUBLE" || node.type === "QUOTE_SINGLE") ? node.type : "PLAIN");
/** A value as YAML text. Written as a list's item, so that the further lines of a block text come indented. A text
 *  with a blank first or last line is quoted: as a block, a line added after it would change what it says. */
function yamlScalar(value: unknown, quotes: Quotes): string {
  const type = typeof value === "string" && /^\s*\n|\n\n$/.test(value) ? "QUOTE_DOUBLE" : quotes;
  return stringifyYaml([value], { lineWidth: 0, defaultStringType: type, defaultKeyType: "PLAIN", doubleQuotedAsJSON: true }).slice(2).replace(/\n$/, "");
}
const lineStart = (text: string, i: number) => text.lastIndexOf("\n", i - 1) + 1;
const lineEnd = (text: string, i: number) => {
  const n = text.indexOf("\n", i);
  return n < 0 ? text.length : n + 1;
};

/** `value` inside `[...]` or `{...}`, on one line. */
function inFlow(value: unknown, quotes: Quotes, pad = ""): string {
  if (Array.isArray(value)) return value.length ? `[${pad}${value.map((v) => inFlow(v, quotes)).join(", ")}${pad}]` : "[]";
  const text = yamlScalar(value, quotes);
  return text.includes("\n") || (!/^["']/.test(text) && /[,[\]{}]/.test(text)) ? JSON.stringify(value) : text;
}

/** `value` as what follows `key:` in a block mapping whose key starts in column `col`: a space and the value, or,
 *  for a list, the lines below. */
function afterKey(value: unknown, quotes: Quotes, col: number, eol: string): string {
  if (Array.isArray(value) && value.length) {
    const lines = value.flatMap((v) => `- ${yamlScalar(v, quotes)}`.split("\n"));
    return lines.map((line) => `${eol}${" ".repeat(col + 2)}${line}`).join("");
  }
  const [first, ...rest] = (Array.isArray(value) ? "[]" : yamlScalar(value, quotes)).split("\n");
  return [` ${first}`, ...rest.map((line) => (line ? " ".repeat(col) + line : line))].join(eol);
}

/** Where a node's last written character ends: the range of a block mapping, list or text runs on to the next line. */
function writtenEnd(text: string, node: unknown): number {
  if ((isMap(node) || isSeq(node)) && !node.flow && node.items.length) {
    const last: unknown = node.items[node.items.length - 1];
    return writtenEnd(text, isPair(last) ? last.value ?? last.key : last);
  }
  let end = isNode(node) ? node.range![1] : 0;
  while (end > 0 && /\s/.test(text[end - 1])) end -= 1;
  return end;
}

/** A block list with new `values`: an item that stays keeps its line and the comments above it, and the comments
 *  of an item that goes, above it or on its line, stay at the end. */
function relist(text: string, seq: YAMLSeq, values: unknown[], eol: string): string {
  const start = lineStart(text, seq.range![0]);
  const dash = `${text.slice(start, seq.range![0])}- `;
  let from = start;
  const old = seq.items.map((item) => {
    const chunk = text.slice(from, (from = lineEnd(text, writtenEnd(text, item))));
    const above = /^(?:[ \t]*(?:#.*)?\r?\n)*/.exec(chunk)![0];
    const own = chunk.slice(above.length);
    return { value: isNode(item) ? item.toJSON() : item, above, own: own.endsWith("\n") ? own : own + eol, used: false };
  });
  const lines = values.map((value) => {
    const hit = old.find((o) => !o.used && isDeepStrictEqual(o.value, value));
    if (!hit) return `${dash}${yamlScalar(value, quotesOf(seq.items[0]))}${eol}`;
    hit.used = true;
    return hit.above + hit.own;
  });
  const left = old.filter((o) => !o.used).flatMap((o) => [o.above, ...commentsOf(o.own).map((c) => `${text.slice(start, seq.range![0])}${c}${eol}`)]);
  let put = [...lines, ...left].join("");
  if (!text.slice(start, from).endsWith("\n")) put = put.replace(/\r?\n$/, "");
  return text.slice(0, start) + put + text.slice(from);
}

/** `text` with one key of the mapping at `path` set. Only the lines of that value change, or one line is added at the
 *  end of the mapping. */
function setInYaml(text: string, path: YamlPath, key: string, value: unknown): string {
  const doc = parseDocument(text);
  const map = path.reduce<unknown>((node, k) => {
    const next: unknown = isMap(node) ? node.get(k, true) : isSeq(node) ? node.items[k as number] : undefined;
    return isAlias(next) ? next.resolve(doc) : next;
  }, doc.contents);
  if (!isMap(map)) throw new Error("No mapping there");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const put = (start: number, end: number, what: string) => text.slice(0, start) + what + text.slice(end);
  const column = (node: unknown) => {
    const at = (node as { range: [number] }).range[0];
    return at - lineStart(text, at);
  };

  const pair = map.items.find((p) => isScalar(p.key) && p.key.value === key);
  if (!pair) {
    if (map.flow) {
      const end = map.items.length ? writtenEnd(text, map.items.at(-1)!.value ?? map.items.at(-1)!.key) : map.range![0] + 1;
      return put(end, end, `${map.items.length ? ", " : ""}${key}: ${inFlow(value, "PLAIN")}`);
    }
    const col = column(map.items[0].key);
    const at = lineEnd(text, writtenEnd(text, map));
    return put(at, at, `${text[at - 1] === "\n" ? "" : eol}${" ".repeat(col)}${key}:${afterKey(value, "PLAIN", col, eol)}${eol}`);
  }

  /** Puts a value in place. A comment behind the old one stays on the first line of the new one. */
  const settle = (from: number, to: number, written: string) => {
    const [first, ...rest] = written.split(eol);
    const comment = rest.length ? /^[ \t]+#[^\r\n]*/.exec(text.slice(to))?.[0] ?? "" : "";
    return put(from, to + comment.length, [first + comment, ...rest].join(eol));
  };
  const colon = text.indexOf(":", (pair.key as { range: [number, number] }).range[1]) + 1;
  const old = isNode(pair.value) ? pair.value : null;
  // `key:` with nothing after it.
  if (!old?.range || old.range[0] === old.range[1]) return settle(colon, colon, map.flow ? ` ${inFlow(value, "PLAIN")}` : afterKey(value, "PLAIN", column(pair.key), eol));
  if (isSeq(old) && !old.flow && old.items.length && Array.isArray(value) && value.length) return relist(text, old, value, eol);
  const start = old.range[0];
  const end = writtenEnd(text, old);
  if (map.flow || ((isMap(old) || isSeq(old)) && old.flow)) {
    return put(start, end, inFlow(value, quotesOf(isSeq(old) ? old.items[0] : old), /^\[[ \t]/.test(text.slice(start, end)) ? " " : ""));
  }
  const written = afterKey(value, quotesOf(old), column(pair.key), eol);
  // A list starts on the next line, the new one or the one it takes the place of.
  if (written.startsWith(eol) || isSeq(old)) return settle(colon, end, written);
  // The comment on the first line of a block text stays there.
  const header = /^[|>][^\r\n#]*?([ \t]+#[^\r\n]*)/.exec(text.slice(start, end))?.[1] ?? "";
  const [first, ...rest] = written.slice(1).split(eol);
  return settle(start, end, [first + header, ...rest].join(eol));
}

function commentsOf(text: string): string[] {
  const tokens = [...new Lexer().lex(text)];
  // A token that follows the scalar mark is a value's own text, whatever it starts with.
  return tokens.filter((t, i) => t.startsWith("#") && tokens[i - 1] !== CST.SCALAR);
}

/** Whether `next` says `data` and holds every comment of `text`. */
function saysAndKeeps(next: string, data: unknown, text: string): boolean {
  const left = commentsOf(next);
  const kept = commentsOf(text).every((c) => left.includes(c) && !!left.splice(left.indexOf(c), 1));
  return kept && isDeepStrictEqual(parseData(next), data);
}

/** What a write changes in a step; the rest of a file stays as a person wrote it. */
const STEP_KEYS = ["status", "note", "task", "links"] as const;

/** Update one step in its stream file. `status: "done"` needs proof in the step's note (the new one, or the
 *  one it has): "merged" and "task closed" were read as delivered too often. */
export function updateRoadmapStep(opts: {
  contentDir: string;
  stateDir: string;
  slug: string;
  streamId: string;
  stepId: string;
  status?: RoadmapItemStatus;
  note?: string;
  task?: string;
  links?: string[];
}): { updated: boolean; streamUpdatedAt: string } {
  const dir = roadmapDir(opts.contentDir, opts.slug);
  if (!dir) throw new Error(`Invalid roadmap slug: ${opts.slug}`);
  if (!existsSync(dir)) throw new Error(`Roadmap not found: ${opts.slug}`);
  return withRoadmapLock(opts.stateDir, () => writeStep(dir, opts));
}

/** updateRoadmapStep under the lock: the files are read here, so what another process wrote is in them. */
function writeStep(dir: string, opts: Parameters<typeof updateRoadmapStep>[0]): { updated: boolean; streamUpdatedAt: string } {
  assertReachable(dir);
  const unread = new Set<string>();
  const target = findStreamTargetFile(dir, opts.streamId, unread);
  if (!target) throw new Error(`Stream not found: ${opts.streamId}${unread.size ? `. Nothing was written. Not read: ${[...unread].join("; ")}` : ""}`);

  const { items, save } = openStream(dir, target);
  // First the id roadmap_get shows for a step: its own, else its number. Then a number, a task or a title. Two steps
  // with the same name are never guessed at, and a number that stands in for an id also names the steps that have an
  // id beside that number.
  const names = [(it: Record<string, unknown>) => refText(it.id) ?? refText(it.step), (it: Record<string, unknown>) => refText(it.step), (it: Record<string, unknown>) => refText(it.task), (it: Record<string, unknown>) => str(it.title)];
  let matches = names.map((name) => items.filter((it) => name(it) === opts.stepId)).find((m) => m.length) ?? [];
  if (matches.some((it) => !refText(it.id) && refText(it.step) === opts.stepId)) {
    matches = items.filter((it) => refText(it.id) === opts.stepId || refText(it.step) === opts.stepId);
  }
  if (!matches.length) throw new Error(`Step not found in stream ${opts.streamId}: ${opts.stepId}`);
  if (matches.length > 1) {
    const list = matches.map((it) => `"${it.title ?? it.task}"${it.id ?? it.step ? ` (${it.id ?? it.step})` : ""}`).join(", ");
    throw new Error(`${opts.stepId} names ${matches.length} steps in stream ${opts.streamId}: ${list}. Name one by its id, or by its exact title.`);
  }
  const found = matches[0];

  if (opts.status === "done" && !hasProof(opts.note ?? found.note)) {
    throw new Error(`Step ${opts.stepId} needs proof before it is done: put "Proof: <what was checked, and how>" in its note. Merged or closed is not proof; use "waiting" until it is released and checked.`);
  }
  const was = found.status;
  if (opts.status !== undefined) found.status = opts.status;
  if (opts.note !== undefined) found.note = opts.note;
  if (opts.task !== undefined) found.task = opts.task;
  if (opts.links !== undefined) found.links = opts.links;

  const streamUpdatedAt = save();
  if (found.status !== was) recordStep(opts, opts.streamId, found, was);
  return { updated: true, streamUpdatedAt };
}

/** The feed's line for a step that changed its status. */
function recordStep(at: { stateDir: string; slug: string }, streamId: string, step: Record<string, unknown>, was: unknown): void {
  recordActivity(at.stateDir, {
    kind: "roadmap.step",
    ref: `${at.slug}#${streamId}`,
    title: str(step.title) ?? refText(step.task) ?? refText(step.id) ?? refText(step.step) ?? "A step",
    detail: `${str(was) ?? "todo"} -> ${String(step.status)}`,
    href: `/roadmaps/${encodeURIComponent(at.slug)}#stream-${encodeURIComponent(streamId)}`,
  });
}

/** A stream's steps as they are in its file, to edit in place; `save` stamps the stream and writes the file. */
function openStream(dir: string, target: NonNullable<ReturnType<typeof findStreamTargetFile>>): { items: Record<string, unknown>[]; save: () => string } {
  const name = fileIn(dir, target.file);
  let bytes: Buffer;
  let text: string;
  let doc: Record<string, unknown>;
  try {
    bytes = readFileSync(target.file);
    text = bytes.toString("utf8");
    doc = parseData(text) as Record<string, unknown>;
  } catch (e) {
    throw new Error(`${name} was not changed: ${readFailure(e)}`);
  }
  const inList = target.isRootConfig && target.streamIndex !== undefined;
  const stream = inList ? (doc.streams as Record<string, unknown>[])[target.streamIndex!] : doc;
  const base: YamlPath = inList ? ["streams", target.streamIndex!] : [];
  const phases = Array.isArray(stream.phases) ? (stream.phases as Record<string, unknown>[]) : [];
  const steps = phases.flatMap((p, i) =>
    (Array.isArray(p?.items) ? (p.items as Record<string, unknown>[]) : []).flatMap((it, j) =>
      it && typeof it === "object" ? [{ it, was: { ...it }, path: [...base, "phases", i, "items", j] as YamlPath }] : [],
    ),
  );

  /** The file's text with what changed, and nothing else changed. */
  const patched = (now: string): string => {
    const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
    let next = text.slice(bom.length);
    try {
      for (const { it, was, path } of steps) {
        for (const key of STEP_KEYS) if (!isDeepStrictEqual(it[key], was[key])) next = setInYaml(next, path, key, it[key]);
      }
      next = setInYaml(next, base, "updated", now);
      if (saysAndKeeps(next, doc, text.slice(bom.length))) return bom + next;
    } catch {
      // Told below: whatever stopped the edit, the file stays as it is.
    }
    throw new Error(`${name} was not changed: this can't be written without changing other lines of it (an anchor or alias, or comments inside the value). Edit it by hand.`);
  };

  return {
    items: steps.map((s) => s.it),
    save: () => {
      // Written back, a byte that is no UTF-8 would be replaced, also on a line nobody changed.
      if (!Buffer.from(text, "utf8").equals(bytes)) throw new Error(`${name} was not changed: it is not UTF-8 text`);
      const now = new Date().toISOString();
      stream.updated = now;
      if (target.isRootConfig && target.streamIndex === undefined) doc.updated = now;
      const next = target.file.toLowerCase().endsWith(".json") ? `${JSON.stringify(doc, null, 2)}\n` : patched(now);
      try {
        writeFileAtomic(target.file, next);
      } catch (e) {
        throw new Error(`${name} was not changed: it can't be written (${(e as NodeJS.ErrnoException).code ?? "unknown error"})`);
      }
      return now;
    },
  };
}

/** Write how each closed task ended (done or dropped) into every step that names it. The steps are edited by
 *  their place in the file, so two steps that share a task are both written. A step it marks done has no proof
 *  of its own and reads as unproven. `skipped`: the streams that couldn't be read or written, which are left as they
 *  are. With a roadmap file that can't be read, nothing is written. */
export function syncRoadmap(opts: {
  contentDir: string;
  stateDir: string;
  slug: string;
}): { updatedCount: number; remainingDrifts: number; skipped?: RoadmapStreamError[] } {
  const dir = roadmapDir(opts.contentDir, opts.slug);
  if (!dir || !existsSync(dir)) throw new Error(`Roadmap not found: ${opts.slug}`);
  return withRoadmapLock(opts.stateDir, () => {
    assertReachable(dir);
    // From the disk, not list(): their status is written into the steps, and the drifts that are left are told by it.
    const tasks = openTaskStore({ contentDir: opts.contentDir, stateDir: opts.stateDir }).listFromDisk();
    const resolveTask = taskResolver(tasks);
    const read = (notes: ReadNotes = {}) => readRoadmapDir(dir, opts.slug, tasks, [], [], new Map(), projectFinder(opts.contentDir), notes);
    const notes: ReadNotes = {};
    const rm = read(notes);
    // A roadmap file that can't be read would pass for a sync with nothing to do, or write an old copy in streams/.
    if (rm.error) throw new Error(`Nothing was written: ${rm.error.split("\n")[0]}`);
    let updatedCount = 0;
    const skipped: RoadmapStreamError[] = [...(notes.streamErrors ?? [])];
    for (const id of new Set(rm.streams.filter((s) => !s.error).map((s) => s.id))) {
      let target: ReturnType<typeof findStreamTargetFile> = null;
      const changed: [Record<string, unknown>, unknown][] = [];
      try {
        target = findStreamTargetFile(dir, id);
        if (!target) throw new Error("Stream not found");
        const { items, save } = openStream(dir, target);
        for (const raw of items) {
          const it = normalizeItem(raw);
          if (!it || resolveTask(it.task)?.category !== "closed") continue;
          const ended = baseStatus(it, resolveTask);
          if (it.status === ended) continue;
          changed.push([raw, raw.status]);
          raw.status = ended;
        }
        if (changed.length) save();
      } catch (e) {
        // One stream that can't be written stops no other one.
        const inRoot = target?.isRootConfig && target.streamIndex !== undefined;
        skipped.push({ stream: id, ...(target && !inRoot ? { file: fileIn(dir, target.file) } : {}), reason: readFailure(e) });
        continue;
      }
      for (const [raw, was] of changed) recordStep(opts, id, raw, was);
      updatedCount += changed.length;
    }
    return { updatedCount, remainingDrifts: read().driftCount, ...(skipped.length ? { skipped } : {}) };
  });
}

export function auditRoadmaps(contentDir: string, stateDir: string): RoadmapHealthProblem[] {
  const root = join(contentDir, "roadmaps");
  if (!existsSync(root)) return [];
  const slugs = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("_") && !d.name.startsWith("."))
    .map((d) => d.name)
    .sort();
  if (!slugs.length) return [];

  const allTasks = openTaskStore({ contentDir, stateDir }).list();
  const taskOf = taskResolver(allTasks);
  const openDecisions = listDecisions(stateDir, { open: true });
  const presenceRows = listPresence(stateDir, { includeIdle: false, memory: folderMemory }) as PresenceRow[];
  const prCache = readPrStates(stateDir);
  const projects = projectFinder(contentDir);
  const nowMs = Date.now();
  const problems: RoadmapHealthProblem[] = [];

  for (const slug of slugs) {
    const notes: ReadNotes = {};
    const rm = readRoadmapDir(join(root, slug), slug, allTasks, openDecisions, presenceRows, prCache, projects, notes);
    if (rm.error) {
      problems.push({ slug, kind: "error", message: rm.error });
    }
    if (notes.projectProblem) problems.push({ slug, kind: "unknown-project", message: notes.projectProblem });
    if (countsAsWaiting(rm)) {
      for (const a of rm.staleOwnerActions) {
        problems.push({
          slug,
          kind: "stale-action",
          streamId: a.streamId,
          taskId: a.task,
          message: `Owner action "${a.title}" names a closed task (${a.taskKey ?? a.task}, ${a.taskStatus}): remove it, or point it at an open task`,
        });
      }
    }
    for (const s of rm.streams) {
      if (s.error) {
        problems.push({ slug, kind: "error", streamId: s.id, message: `Stream ${s.id}: ${s.error}` });
        continue;
      }
      if (rm.status === "active" && s.updated) {
        const ts = Date.parse(s.updated);
        if (Number.isFinite(ts) && nowMs - ts > STALLED_MS) {
          problems.push({
            slug,
            kind: "stale-stream",
            streamId: s.id,
            message: `Active stream "${s.title}" has not been updated in over 14 days`,
          });
        }
      }
      for (const p of s.phases) {
        for (const it of p.items) {
          if (it.task && !taskOf(it.task)) {
            const sharing = tasksSharingKey(allTasks, it.task);
            problems.push({
              slug,
              kind: "missing-task",
              streamId: s.id,
              taskId: it.task,
              message: sharing.length
                ? `Step "${it.title}" names the task ${it.task}, and ${sharing.length} tasks have that key (${sharing.join(", ")}): write the id of the one you mean`
                : `Step "${it.title}" references missing task ${it.task}`,
            });
          }
        }
      }
    }
  }
  return problems;
}
