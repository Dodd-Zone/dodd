// The reads behind the Review destination, and the cache in front of them.
//
// Proposals for every registered project come from listAllUpdates (one snapshot for the whole
// listing, and a walk through content/ only towards the files of the listed ones); the
// lesson approval state from loadLessons and pendingApprovals, the light reads. Nothing here
// writes. A source that cannot be read is named in `unchecked`, never counted as "nothing waiting".
//
// The rail asks for the count on every page, so the read is cached with no timer: it is repeated
// only after something it depends on changed. A proposal's status depends on more than the
// proposals folder: the source files it concerns (an applied set whose file is reverted by hand, a
// source deleted), the registry (project-context.yaml) and the registered projects
// (content/tasks/settings.yaml). reviewStamp() watches all of those, plus the lesson approval file
// and the lesson files: a handful of stat calls, and the result itself names the source files.
// A result that read nothing completely is never cached (a failed read), and one whose files
// changed within two seconds of the read starting is read again on the next request.
// The Review page itself always reads fresh. Not importing "server-only" keeps this testable.

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createProjectContextService, type ProjectContextService } from "@dodd/project-context";
import { activationsFile, loadLessons, pendingApprovals, type PendingReview } from "@dodd/lessons";
import { listReceipts, pendingGroups, requestsDamaged, requestsFile, stateFile, type PendingGroup } from "@dodd/activation";
import { buildReviewIndex, createReviewCache, type ReviewIndex, type ReviewInput, type ReviewStamp } from "@/lib/review-index";

export const UPDATE_LIMIT = 500;
const MAX_LESSONS_STAMPED = 200;

const mtime = (file: string) => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};
const entries = (dir: string) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/** The working skill folders: the folder and its SKILL.md, so an added, removed or edited skill changes the stamp.
 *  An edit to another file of a skill shows when Review is opened (the page always reads fresh). */
function skillStamps(workspaceRoot: string): number[] {
  return [".claude", ".agents"].flatMap((root) => {
    const dir = join(workspaceRoot, root, "skills");
    return [mtime(dir), ...entries(dir).slice(0, MAX_LESSONS_STAMPED).flatMap((n) => [mtime(join(dir, n)), mtime(join(dir, n, "SKILL.md"))])];
  });
}

/** Changes whenever what the Review lists show can have changed; cheap enough to compute per request.
 *  `value` is the cached result: its `sources` are the source files it was built from. */
export function reviewStamp(workspaceRoot: string, value?: Pick<ReviewIndex, "sources">): ReviewStamp {
  const proposals = join(workspaceRoot, ".dodd", "knowledge-updates");
  const lessons = join(workspaceRoot, "content", "vault", "lessons");
  const times = [
    mtime(proposals),
    mtime(join(workspaceRoot, "project-context.yaml")),
    mtime(join(workspaceRoot, "content", "tasks", "settings.yaml")),
    mtime(activationsFile(workspaceRoot)),
    mtime(stateFile(workspaceRoot)),
    mtime(requestsFile(workspaceRoot)),
    ...skillStamps(workspaceRoot),
    mtime(lessons),
    ...entries(lessons).slice(0, MAX_LESSONS_STAMPED).map((n) => mtime(join(lessons, n, "README.md"))),
    ...(value?.sources ?? []).map((p) => mtime(join(workspaceRoot, "content", p))),
  ];
  return { key: `${times.join(",")}|${entries(proposals).length}`, newest: Math.max(...times) };
}

/** The same read with what a decision is bound to (the review queue, lib/data/review-queue.ts): whole approvals and groups, and the gaps by kind. */
export interface ReviewSources extends ReviewInput {
  /** `on`: the approval state is there and whole, so the page's Accept also approves. Not the same as `paused: 0`: a workspace without a lesson has nothing to pause. */
  lessons: { paused: number; on: boolean; approvals: PendingReview[] } | null;
  activation: (Pick<NonNullable<ReviewInput["activation"]>, "status" | "receipts"> & { groups: PendingGroup[] }) | null;
  /** `unchecked` by kind, plus what the stores leave out of their lists: records they had to skip, undecided updates nobody can
   *  decide, damaged requests for checks and restores. No reason holds a path. */
  unread: { source: "update" | "lesson" | "activation"; reason: string; elsewhere?: boolean }[];
}

/** `alone`: the service lists one update (onlyUpdate), so the sentences are about "this" one. */
export function readReviewInput(workspaceRoot: string, service?: Pick<ProjectContextService, "listAllUpdates">, alone = false): ReviewSources {
  const unchecked: string[] = [];
  const unread: ReviewSources["unread"] = [];
  let failed = false;
  let updates: ReviewInput["updates"] = [];
  try {
    const r = (service ?? createProjectContextService({ workspaceRoot })).listAllUpdates({ limit: UPDATE_LIMIT });
    updates = r.updates;
    if (r.total > r.updates.length) unchecked.push(`knowledge updates: the newest ${r.updates.length} of ${r.total} are listed`);
    else if (r.truncated) unchecked.push("knowledge updates: the list was cut at the engine's read limit");
    if (unchecked.length) unread.push({ source: "update", reason: "Not every knowledge update is listed: there are too many to read at once." });
    const named = (n: number, state: string) => (alone ? `This ${state}knowledge update` : `${n} ${state}knowledge update${n === 1 ? "" : "s"}`);
    if (r.skipped) unread.push({ source: "update", reason: `${named(r.skipped, "")} can't be read.` });
    const { unavailable = 0, unregistered = 0, unregisteredDamaged = 0, interrupted = 0, beyond = [] } = r.undecided ?? {};
    if (unavailable) unread.push({ source: "update", reason: `${named(unavailable, "undecided ")} can't be shown: ${unavailable === 1 ? "its record is" : "their records are"} damaged.` });
    if (interrupted) unread.push({ source: "update", reason: `${named(interrupted, "interrupted ")} can't be shown: a file of ${interrupted === 1 ? "it" : "each"} can't be read here now. Bring it back, then reconcile the update.` });
    const them = beyond.length === 1 ? "it" : "each";
    if (beyond.length) unread.push({ source: "update", reason: `${named(beyond.length, "interrupted ")} can't be shown (${beyond.slice(0, 3).join(", ")}${beyond.length > 3 ? " and more" : ""}): the workspace has more files than one search looks through, and a file of ${them} lies beyond them. List the files of ${them} in project-context.yaml, then ${them === "it" ? "it" : "they"} can be reconciled here.` });
    if (unregisteredDamaged) unread.push({ source: "update", reason: `${named(unregisteredDamaged, "undecided ")} of a renamed or removed project can't be shown: ${unregisteredDamaged === 1 ? "its record is" : "their records are"} damaged.`, elsewhere: true });
    if (unregistered) unread.push({ source: "update", reason: `${named(unregistered, "interrupted ")} can't be shown: the project was renamed or removed. Add the project again, then reconcile the update.`, elsewhere: true });
  } catch {
    unchecked.push("knowledge updates");
    unread.push({ source: "update", reason: "The knowledge updates can't be read." });
    failed = true;
  }
  let lessons: ReviewSources["lessons"] = null;
  try {
    const { activation } = loadLessons(workspaceRoot);
    const paused = activation.status === "none" ? activation.paused ?? 0 : activation.status === "corrupt" ? -1 : 0;
    lessons = { paused, on: activation.status === "ok", approvals: paused === 0 ? pendingApprovals(workspaceRoot) : [] };
  } catch {
    unchecked.push("lessons");
    unread.push({ source: "lesson", reason: "The lessons and their approvals can't be read." });
    failed = true;
  }
  let activation: ReviewSources["activation"] = null;
  try {
    const p = pendingGroups(workspaceRoot);
    activation = { status: p.status, groups: p.groups, receipts: listReceipts(workspaceRoot).map(({ id, at, action, group, kind, to }) => ({ id, at, action, group, kind, to })) };
    if (requestsDamaged(workspaceRoot)) unread.push({ source: "activation", reason: "The checks and restores that wait for approval can't be read." });
  } catch {
    unchecked.push("activation");
    unread.push({ source: "activation", reason: "The skills, checks and apps that wait for approval can't be read." });
    failed = true;
  }
  return { updates, lessons, activation, unchecked, failed, unread };
}

/** For readReviewInput: the list with this knowledge update alone. The others aren't read, and nothing is said about them. */
export const onlyUpdate = (workspaceRoot: string, proposalId: string): Pick<ProjectContextService, "listAllUpdates"> =>
  ({ listAllUpdates: (args) => createProjectContextService({ workspaceRoot }).listAllUpdates({ ...args, only: proposalId }) });
/** One knowledge update whole, with its files: listAllUpdates cuts the reason and gives no text. Throws when it can't be read. */
export const restoreRefusal = (workspaceRoot: string, project: string, proposalId: string) => createProjectContextService({ workspaceRoot }).restoreRefusal({ project, proposalId });
export const readUpdate = (workspaceRoot: string, project: string, proposalId: string) => createProjectContextService({ workspaceRoot }).getUpdate({ project, proposalId });
/** The same from its stored record alone, for one whose file is gone. */
export const readStoredUpdate = (workspaceRoot: string, project: string, proposalId: string) => createProjectContextService({ workspaceRoot }).getStoredUpdate({ project, proposalId });

export function createReviewReader(opts: { workspaceRoot: string; service?: Pick<ProjectContextService, "listAllUpdates">; now?: () => number }) {
  const cache = createReviewCache<ReviewIndex>({
    compute: () => buildReviewIndex(readReviewInput(opts.workspaceRoot, opts.service)),
    stamp: (value) => reviewStamp(opts.workspaceRoot, value),
    cacheable: (value) => !value.failed,
    now: opts.now,
  });
  return {
    /** The lists. `fresh` reads again whatever the stamp says (the Review page does) and replaces the cached value. */
    get: (fresh = false): ReviewIndex => cache.get(fresh),
  };
}
