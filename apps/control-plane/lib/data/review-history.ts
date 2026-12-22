import "server-only";

// The reads behind the Review page's history (lib/review-history.ts has what a row says). This file only
// reads: no function that decides or writes is imported, and the history's self-test pins that
// (scripts/review-history.selftest.ts). A store that can't be read is named in `unread` by a fixed
// sentence, and the others are still listed.
//
// The stores are read again only after a file of one of them changed (their dates, no timer), so "Show
// more" costs a few stat calls. The applied knowledge updates are kept apart from the rest: listing them
// takes most of a read, and the dashboard waits for it, while tasks, questions and lessons change every
// few minutes. A damaged record is kept as such until its file changes; a store that fails as a whole is
// read again each time. Inbound isn't kept here: it is the feed's own rows, which the feed caches itself,
// and what the archive recorded of the rows their source no longer sends.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { listReceipts, readActivation, readObject, stateFile } from "@dodd/activation";
import { parseInboundItemId } from "@dodd/core-lib/inbound-contract";
import { readOutcome, storeFolder } from "@dodd/core-lib/outcomes";
import { activationsFile, entryProblem, readActivationState, readProposals, readQueue } from "@dodd/lessons";
import { createProjectContextService } from "@dodd/project-context";
import { projectResolver, readDecisions, taskResolver, type Task } from "@dodd/tasks";
import { CONTENT_ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { withDeadline } from "@/lib/deadline";
import { buildInboundFeed } from "@/lib/data/inbound";
import { asArchivedDecision } from "@/lib/data/inbound-archive";
import { taskStore } from "@/lib/data/tasks";
import { createReviewCache, type ReviewStamp } from "@/lib/review-index";
import type { ReviewKind } from "@/lib/review-queue";
import { activationRow, buildReviewHistory, candidateRow, currentSetRow, document, inboundRow, lessonRow, outcomeRow, proposalRow, questionRow, updateRow, type AppliedUpdate, type ReviewHistory, type ReviewHistoryFile, type ReviewHistoryItem, type ReviewHistoryQuery, type ReviewHistoryRow, type ReviewHistoryUnread } from "@/lib/review-history";

const INBOUND_WAIT_MS = 8_000;
/** Accept writes the lesson and approves it in one request; an approval later than this was its own click. */
const SAME_CLICK_MS = 10_000;

const UPDATES = path.join(STATE_ROOT, "knowledge-updates");
const DECISIONS = path.join(STATE_ROOT, "decisions");
const LESSON_QUEUE = path.join(STATE_ROOT, "lessons", "queue.json");
const PROPOSAL_QUEUE = path.join(STATE_ROOT, "proposals", "queue.json");
const ARCHIVE = path.join(STATE_ROOT, "inbound", "archive.json");
const OUTCOME_KIND = { decision: "question", knowledge: "update", lesson: "candidate" } as const;
const TASKS = path.join(CONTENT_ROOT, "tasks");
const PROJECTS = path.join(CONTENT_ROOT, "projects");

interface Stored {
  rows: ReviewHistoryRow[];
  unread: ReviewHistoryUnread[];
  /** A store failed as a whole, so nothing says when to read it again: it is read on the next load. */
  failed: boolean;
  /** Files the value also depends on: the sources "can it be restored" was read from, and each damaged
   *  record (one repaired in place leaves its folder's date as it was). */
  watch: string[];
}

/** One page of everything decided. */
export async function loadReviewHistory(query: ReviewHistoryQuery = {}): Promise<ReviewHistory> {
  const { rows, unread } = await everything();
  return buildReviewHistory(rows, unread, query);
}

/** One decided item by its address, however far back: the decision made at `decidedAt`, or the latest
 *  with that id. Null when nothing decided has that id. */
export async function loadReviewHistoryItem(id: string, decidedAt?: string): Promise<ReviewHistoryItem | null> {
  const same = (await everything()).rows.filter((r) => r.id === id && (decidedAt === undefined || r.decidedAt === decidedAt));
  const row = buildReviewHistory(same, [], { limit: 1 }).rows[0];
  if (!row) return null;
  const ref = row.id.slice(row.id.indexOf(":") + 1);
  try {
    return { row, summary: null, files: null, filesGone: null, ...PANEL[row.kind]?.(ref, row) };
  } catch {
    return { row, summary: null, files: null, filesGone: null }; // the record went or broke since it was listed
  }
}

async function everything(): Promise<{ rows: ReviewHistoryRow[]; unread: ReviewHistoryUnread[] }> {
  const stored = [records.get(), updates.get()];
  const inbound = await archivedRequests();
  return { rows: [...stored.flatMap((s) => s.rows), ...inbound.rows], unread: [...stored.flatMap((s) => s.unread), ...inbound.unread] };
}

/** What the panel shows beside the row, per kind, read from the one record. */
const PANEL: Partial<Record<ReviewKind, (ref: string, row: ReviewHistoryRow) => Partial<ReviewHistoryItem>>> = {
  question: (ref) => {
    const q = readDecisions(STATE_ROOT).decisions.find((d) => d.id === ref);
    return { summary: document([q?.question, q?.context]) };
  },
  candidate: (ref) => ({ summary: document([readQueue(WORKSPACE_ROOT).items.find((i) => i.cid === ref)?.draft.summary]) }),
  proposal: (ref) => ({ summary: document([readProposals(WORKSPACE_ROOT).items.find((i) => i.cid === ref)?.draft.summary]) }),
  lesson: (ref, row) => {
    const state = readActivationState(WORKSPACE_ROOT);
    const entry = state.status === "ok" ? state.lessons[ref] as { record: { summary: string }; approvedAt: string } | undefined : undefined;
    // The state keeps the latest approval only.
    return { summary: entry && Date.parse(entry.approvedAt) === Date.parse(row.decidedAt ?? "") ? document([entry.record.summary]) : null };
  },
  update: (ref) => {
    const id = ref.slice(ref.lastIndexOf("/") + 1);
    const gone = { filesGone: "The record of this update is gone: only its outcome is kept." };
    const file = path.join(UPDATES, `${id}.json`);
    if (!/^[0-9a-f-]{36}$/i.test(id) || !fs.existsSync(file)) return gone;
    const record = readJson(file) as { reason: string; files?: ReviewHistoryFile[]; path: string; before: string; after: string };
    const files = (record.files ?? [record]).map((f) => ({ path: f.path, before: f.before, after: f.after }));
    return { summary: document([record.reason]), files: files as ReviewHistoryFile[] };
  },
  activation: (ref, row) => {
    const group = ref.replace(/\|restore$/, ""), state = readActivation(WORKSPACE_ROOT);
    const entry = state.status === "ok" ? state.state.groups[group] : undefined;
    const receipt = listReceipts(WORKSPACE_ROOT).find((r) => r.group === group && r.action !== "baseline" && Date.parse(r.at) === Date.parse(row.decidedAt ?? ""));
    // The first approval of the whole set has no receipt of its own here.
    if (!entry || !receipt) return { filesGone: "No single change is kept for this approval." };
    const revisions = [entry, ...entry.previous], at = revisions.findIndex((r) => r.receipt === receipt.id);
    const now = revisions[at], was = revisions[at + 1];
    if (!now || (!was && now.revision > 1)) return { filesGone: "The revision before this one isn't kept any more." };
    return approvedFiles(was, now);
  },
};

type Approved = { members?: { path: string; sha256: string }[]; commands?: { label: string; command: string }[] };

/** What an approval changed: the files of a skill or app, the commands of a check. */
function approvedFiles(was: Approved | undefined, now: Approved): Partial<ReviewHistoryItem> {
  if (now.commands) {
    const text = (r: Approved | undefined) => (r?.commands?.length ? r.commands.map((c) => `${c.label}: ${c.command}`).join("\n") : null);
    return { files: [{ path: "commands", before: text(was), after: text(now) }] };
  }
  const before = new Map((was?.members ?? []).map((m) => [m.path, m.sha256])), after = new Map((now.members ?? []).map((m) => [m.path, m.sha256]));
  let missing = false;
  const text = (sha: string | undefined) => {
    if (!sha) return null;
    const bytes = readObject(WORKSPACE_ROOT, sha);
    if (!bytes) missing = true;
    return bytes?.toString("utf8") ?? null;
  };
  const files = [...new Set([...before.keys(), ...after.keys()])].sort().filter((p) => before.get(p) !== after.get(p))
    .map((p) => ({ path: p, before: text(before.get(p)), after: text(after.get(p)) }));
  return missing ? { filesGone: "Some of the approved files aren't kept any more." } : { files };
}

/** Everything but the applied updates. It looks whether an update's private record is still there, so it depends on their folder. */
const records = createReviewCache<Stored>({
  compute: readRecords,
  stamp: (value) => stamp([
    DECISIONS, UPDATES, LESSON_QUEUE, PROPOSAL_QUEUE, activationsFile(WORKSPACE_ROOT), stateFile(WORKSPACE_ROOT),
    ...Object.keys(OUTCOME_KIND).map((s) => path.join(CONTENT_ROOT, "outcomes", s)),
    TASKS, ...projectFiles(), ...(value?.watch ?? []),
  ]),
  cacheable: (v) => !v.failed,
});

/** The applied updates: their records, the registry and projects that say whether a source is still writable, and the sources. */
const updates = createReviewCache<Stored>({
  compute: readUpdates,
  stamp: (value) => stamp([UPDATES, path.join(WORKSPACE_ROOT, "project-context.yaml"), ...projectFiles(), ...(value?.watch ?? [])]),
  cacheable: (v) => !v.failed,
});

/** Every store writes a file by renaming it into place, so a folder's date says that something in it changed. */
function stamp(files: string[]): ReviewStamp {
  const times = files.map((file) => {
    try {
      return fs.statSync(file).mtimeMs;
    } catch {
      return 0;
    }
  });
  return { key: times.join(","), newest: times.reduce((a, b) => Math.max(a, b), 0) };
}

/** What names the projects: the task settings and each project's own file. */
function projectFiles(): string[] {
  let folders: string[] = [];
  try {
    folders = names(PROJECTS);
  } catch { /* the folder's own date stands for it */ }
  return [path.join(TASKS, "settings.yaml"), PROJECTS, ...folders.map((slug) => path.join(PROJECTS, slug, "project.yaml"))];
}

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
const names = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);

/** Where one read puts its rows and what it couldn't read. */
function collector() {
  const stored: Stored = { rows: [], unread: [], failed: false, watch: [] };
  const add = (row: ReviewHistoryRow | null) => { if (row) stored.rows.push(row); };
  const read = (source: ReviewKind, reason: string, run: () => void) => {
    try {
      run();
    } catch {
      stored.failed = true;
      stored.unread.push({ source, reason });
    }
  };
  /** Each record on its own: one damaged record must not hide the others. */
  const each = <T>(source: ReviewKind, noun: string, records: T[], run: (record: T) => void, files: (record: T) => string[] = () => []) => {
    let bad = 0;
    for (const record of records) {
      try {
        run(record);
      } catch {
        bad++;
        stored.watch.push(...files(record));
      }
    }
    if (bad) stored.unread.push({ source, reason: `${bad} ${noun}${bad === 1 ? "" : "s"} can't be read.` });
  };
  return { stored, add, read, each };
}

/** A label's project, as the task settings name it; null when they don't, or can't be read. */
function projects(stored: Stored): (label: string | undefined) => string | null {
  try {
    const settings = taskStore().settings(), resolve = projectResolver(settings), known = new Set(settings.projects.map((p) => p.key));
    return (label) => { const key = resolve(label); return key && known.has(key) ? key : null; };
  } catch {
    stored.failed = true; // the rows have no project until the settings can be read
    return () => null;
  }
}

function readRecords(): Stored {
  const { stored, add, read, each } = collector();
  const projectKey = projects(stored);
  const store = taskStore();
  let tasks: Task[] = [];
  try {
    tasks = store.list();
  } catch {
    stored.failed = true; // the rows then name no task
  }
  const task = (ref: string) => {
    const t = tasks.find((x) => (x.id === ref || x.key === ref) && !x.broken);
    return t ? { id: t.id, label: t.key ?? t.id } : null;
  };

  read("question", "The questions can't be read.", () => {
    const { decisions, unread: skipped } = readDecisions(STATE_ROOT);
    const resolveTask = taskResolver(store);
    each("question", "question", decisions, (q) => {
      // The task bound when the question was asked (null: none then), else the one its ref names.
      let id = q.asked_by.kind === "task" ? q.task_id : null;
      if (id === undefined) {
        try {
          id = resolveTask(q.asked_by.ref, q.created);
        } catch {
          id = null;
        }
      }
      const asking = id ? tasks.find((t) => t.id === id && !t.broken) : undefined;
      add(questionRow(q, { project: projectKey(asking?.project), task: asking ? { id: asking.id, label: asking.key ?? asking.id } : null }));
    }, (q) => [path.join(DECISIONS, `${q.id}.json`)]);
    for (const u of skipped) {
      stored.watch.push(path.join(DECISIONS, `${u.id}.json`));
      stored.unread.push({ source: "question", reason: `The question ${u.id} can't be shown: ${u.reason}.` });
    }
  });

  // The approval of each lesson, read before the candidates: an Accept from the page approved in the same click.
  const approved = new Map<string, { title: string; approvedAt: string }>();
  let baselineAt: string | null = null;
  read("lesson", "The lesson approvals can't be read.", () => {
    const state = readActivationState(WORKSPACE_ROOT);
    if (state.status === "corrupt") throw new Error("damaged");
    if (state.status !== "ok") return;
    baselineAt = state.baselineAt;
    each("lesson", "lesson approval", Object.entries(state.lessons), ([id, entry]) => {
      if (entryProblem(entry)) throw new Error("damaged");
      const { record, approvedAt } = entry as { record: { title: string }; approvedAt: string };
      approved.set(id, { title: record.title, approvedAt });
    });
  });

  const withCandidate = new Set<string>();
  let rejections: Set<string> | null = null; // unknown while the queue can't be read
  read("candidate", "The lesson candidates can't be read.", () => {
    const { items } = readQueue(WORKSPACE_ROOT);
    rejections = new Set(items.flatMap((i) => (i.rejectionOutcome ? [i.rejectionOutcome.id] : [])));
    each("candidate", "lesson candidate", items, (item) => {
      const lesson = item.status === "accepted" && item.lesson ? approved.get(item.lesson) : undefined;
      const after = lesson && lesson.approvedAt !== baselineAt ? Date.parse(lesson.approvedAt) - Date.parse(item.decidedAt ?? "") : NaN;
      const byPage = after >= 0 && after <= SAME_CLICK_MS;
      if (byPage) withCandidate.add(item.lesson!);
      add(candidateRow(item, byPage));
    });
  });

  if (baselineAt) add(currentSetRow("lesson", baselineAt));
  for (const [id, l] of approved) if (l.approvedAt !== baselineAt && !withCandidate.has(id)) add(lessonRow(id, l.title, l.approvedAt));

  read("activation", "The approvals of skills, checks and apps can't be read.", () => {
    const state = readActivation(WORKSPACE_ROOT);
    if (state.status === "corrupt") throw new Error("damaged");
    if (state.status !== "ok") return;
    if (state.state.baselineAt) add(currentSetRow("activation", state.state.baselineAt));
    // An app's and a check's key name their project: view:<project>/app, check:<project>/<name>.
    for (const receipt of listReceipts(WORKSPACE_ROOT)) add(activationRow(receipt, projectKey(/^(?:view|check):([^/]+)\//.exec(receipt.group)?.[1])));
  });

  read("proposal", "The ideas from sessions can't be read.", () => {
    const { items } = readProposals(WORKSPACE_ROOT);
    const title = (cid: string) => items.find((i) => i.cid === cid)?.draft.title ?? null;
    each("proposal", "idea", items, (item) => add(proposalRow(item, task, title)));
  });

  // A shareable outcome stands in only where its private record is gone.
  for (const [name, kind] of Object.entries(OUTCOME_KIND) as [keyof typeof OUTCOME_KIND, ReviewKind][]) {
    read(kind, `The shared ${name} outcomes can't be read.`, () => {
      const folder = storeFolder(WORKSPACE_ROOT, name);
      if (folder.state === "invalid") throw new Error("not a folder");
      if (!("dir" in folder)) return; // no outcome yet
      each(kind, `shared ${name} outcome`, fs.readdirSync(folder.dir).filter((n) => n.endsWith(".md")), (file) => {
        const found = readOutcome(WORKSPACE_ROOT, name, file.slice(0, -".md".length));
        const outcome = found.state === "present" ? found.outcome! : null;
        if (!outcome) throw new Error("not an outcome");
        const kept = name === "decision" ? fs.existsSync(path.join(DECISIONS, `${outcome.id}.json`))
          : name === "knowledge" ? [".json", ".receipt.json"].some((end) => fs.existsSync(path.join(UPDATES, `${outcome.id}${end}`)))
          : rejections === null || rejections.has(outcome.id);
        if (!kept) add(outcomeRow(outcome));
      }, (file) => [path.join(folder.dir, file)]);
    });
  }

  return stored;
}

function readUpdates(): Stored {
  const { stored, add, read, each } = collector();
  const projectKey = projects(stored);
  read("update", "The knowledge updates can't be read.", () => {
    const receipts = names(UPDATES).filter((n) => /^[0-9a-f-]{36}\.receipt\.json$/i.test(n));
    const applied: { update: Omit<AppliedUpdate, "canRestore">; files: { path: string; baseDigest: string }[] }[] = [];
    each("update", "applied knowledge update", receipts, (name) => {
      const receipt = readJson(path.join(UPDATES, name)) as { status?: string; appliedAt?: string };
      if (receipt.status !== "applied" && receipt.status !== "reconciled") return; // "intent": it still waits
      const id = name.slice(0, -".receipt.json".length);
      const record = readJson(path.join(UPDATES, `${id}.json`)) as { project?: unknown; reason?: unknown; files?: unknown; path?: unknown; baseDigest?: unknown };
      const files = (Array.isArray(record.files) ? record.files : [record]) as { path?: unknown; baseDigest?: unknown }[];
      if (typeof record.project !== "string" || typeof record.reason !== "string" || !files.every((f) => typeof f.path === "string" && typeof f.baseDigest === "string")) throw new Error("not a proposal");
      applied.push({ update: { id, project: record.project, reason: record.reason, paths: files.map((f) => f.path as string), appliedAt: receipt.appliedAt ?? null }, files: files as { path: string; baseDigest: string }[] });
    }, (name) => [name, name.replace(".receipt.json", ".json")].map((file) => path.join(UPDATES, file)));
    if (!applied.length) return;
    // Today's route restores an update whose sources it can still write; the engine's listing says which those are.
    const open = new Set<string>();
    read("update", "Which applied updates can be restored can't be checked.", () => {
      for (const u of createProjectContextService({ workspaceRoot: WORKSPACE_ROOT }).listAllUpdates({ limit: 500 }).updates) if (u.status !== "unavailable") open.add(u.id);
    });
    /** A source that holds its old text again has nothing to restore. */
    const changed = (f: { path: string; baseDigest: string }) => {
      const file = path.resolve(CONTENT_ROOT, f.path);
      if (!file.startsWith(path.resolve(CONTENT_ROOT) + path.sep)) return false;
      stored.watch.push(file);
      try {
        return createHash("sha256").update(fs.readFileSync(file)).digest("hex") !== f.baseDigest;
      } catch {
        return false;
      }
    };
    for (const { update, files } of applied) add(updateRow({ ...update, canRestore: open.has(update.id) && files.filter(changed).length > 0 }, projectKey(update.project)));
  });
  return stored;
}

/** The archived Inbound decision requests. A row its source still sends speaks for itself; for one it no longer
 *  sends, what the archive recorded stands in. An entry an older Dodd wrote records nothing, and is listed
 *  only while the source sends the row. */
async function archivedRequests(): Promise<{ rows: ReviewHistoryRow[]; unread: ReviewHistoryUnread[] }> {
  const rows: ReviewHistoryRow[] = [], unread: ReviewHistoryUnread[] = [];
  let archive: Record<string, { archivedAt?: string; decision?: unknown }>;
  try {
    const data = fs.existsSync(ARCHIVE) ? readJson(ARCHIVE) : {};
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not an archive");
    archive = data as typeof archive;
  } catch {
    return { rows, unread: [{ source: "inbound", reason: "The Inbound archive can't be read." }] };
  }
  if (!Object.keys(archive).length) return { rows, unread }; // nothing archived: the feed isn't asked
  const sent = new Set<string>();
  const recorded = (id: string, url: string | null) => {
    const decision = asArchivedDecision(archive[id]?.decision), item = parseInboundItemId(id), archivedAt = archive[id]?.archivedAt;
    if (decision && item && archivedAt) rows.push(inboundRow({ source: item.source, sourceLabel: decision.source, key: item.key, title: decision.title, ask: decision.label, url, archivedAt }));
  };
  try {
    const feed = await withDeadline("Inbound feed", buildInboundFeed(), INBOUND_WAIT_MS);
    for (const { id, label } of feed.tabs) {
      const source = feed.sources[id];
      if (source?.error) unread.push({ source: "inbound", reason: `${label} can't be read.` });
      for (const r of source?.rows ?? []) {
        const entry = r.id ? archive[r.id] : undefined;
        if (!entry) continue;
        sent.add(r.id!);
        if (!r.archived || !entry.archivedAt) continue; // it came back after new activity: it waits again
        if (r.decision) rows.push(inboundRow({ source: id, sourceLabel: label, key: r.key, title: r.title ?? "", ask: r.decision.label, url: r.url ?? null, archivedAt: entry.archivedAt }));
        else recorded(r.id!, r.url ?? null);
      }
    }
  } catch {
    unread.push({ source: "inbound", reason: "Inbound didn't answer: some archived requests may be missing." });
  }
  for (const id of Object.keys(archive)) if (!sent.has(id)) recorded(id, null);
  return { rows, unread };
}
