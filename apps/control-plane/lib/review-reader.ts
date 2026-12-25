// The reads behind Review and the counter that every page asks for.
//
// Proposals for every registered project come from listAllUpdates (one snapshot for the whole
// listing, and a walk through content/ only towards the files of the listed ones); the
// lesson approval state from loadLessons and pendingApprovals, the light reads. Nothing here
// writes. A source that cannot be read is named in `unread`, never counted as "nothing waiting".
//
// reviewStamp() says whether what they read can have changed: a handful of stat calls over the
// proposals, the registry (project-context.yaml), the registered projects (content/tasks/settings.yaml),
// both approval files, the skills and the lessons. A proposal's status also depends on the files it
// concerns (an applied set whose file is reverted by hand, a source deleted): the counter watches those
// itself (lib/data/counts.ts). Not importing "server-only" keeps this testable.

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createProjectContextService, type ProjectContextService } from "@dodd/project-context";
import { activationsFile, loadLessons, pendingApprovals, type PendingReview } from "@dodd/lessons";
import { currentSetPreview, listReceipts, pendingGroups, requestsDamaged, requestsFile, scanViews, SKILL_ROOTS, stateFile, type PendingGroup } from "@dodd/activation";
import type { ReviewInput, ReviewStamp } from "@/lib/review-index";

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

/** No skill, check or app is there to approve. A folder or a project file that can't be read is not an empty one. */
function nothingToApprove(workspaceRoot: string): boolean {
  for (const { dir } of Object.values(SKILL_ROOTS)) {
    try {
      readdirSync(join(workspaceRoot, ...dir));
    } catch (err) {
      if (!["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) return false;
    }
  }
  const set = currentSetPreview(workspaceRoot), views = scanViews(workspaceRoot);
  return !set.approve.length && !set.waiting.length && !views.groups.length && !views.held.length && !views.unread.length;
}

/** The working skill folders: the folder and its SKILL.md, so an added, removed or edited skill changes the stamp.
 *  An edit to another file of a skill shows when Review is opened (the page always reads fresh). */
function skillStamps(workspaceRoot: string): number[] {
  return [".claude", ".agents"].flatMap((root) => {
    const dir = join(workspaceRoot, root, "skills");
    return [mtime(dir), ...entries(dir).slice(0, MAX_LESSONS_STAMPED).flatMap((n) => [mtime(join(dir, n)), mtime(join(dir, n, "SKILL.md"))])];
  });
}

/** Changes whenever what Review shows can have changed; cheap enough to compute per request. */
export function reviewStamp(workspaceRoot: string): ReviewStamp {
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
  ];
  return { key: `${times.join(",")}|${entries(proposals).length}`, newest: Math.max(...times) };
}

/** The same read with what a decision is bound to (the review queue, lib/data/review-queue.ts): whole approvals and groups, and the gaps by kind. */
export interface ReviewSources extends ReviewInput {
  /** `on`: the approval state is there and whole, so the page's Accept also approves. Not the same as `paused: 0`: a workspace without a lesson has nothing to pause. */
  lessons: { paused: number; on: boolean; approvals: PendingReview[] } | null;
  activation: (Pick<NonNullable<ReviewInput["activation"]>, "status" | "receipts"> & { groups: PendingGroup[] }) | null;
  /** What could not be read, by kind, plus what the stores leave out of their lists: records they had to skip, undecided updates nobody can
   *  decide, damaged requests for checks and restores. No reason holds a path. */
  unread: { source: "update" | "lesson" | "activation"; reason: string; elsewhere?: boolean }[];
}

/** `alone`: the service lists one update (onlyUpdate), so the sentences are about "this" one. */
export function readReviewInput(workspaceRoot: string, service?: Pick<ProjectContextService, "listAllUpdates">, alone = false): ReviewSources {
  const unread: ReviewSources["unread"] = [];
  let failed = false;
  let updates: ReviewInput["updates"] = [];
  try {
    const r = (service ?? createProjectContextService({ workspaceRoot })).listAllUpdates({ limit: UPDATE_LIMIT });
    updates = r.updates;
    // Cut by the count asked for, or by the engine's own limit of what it reads.
    if (r.total > r.updates.length || r.truncated) unread.push({ source: "update", reason: "Not every knowledge update is listed: there are too many to read at once." });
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
    unread.push({ source: "update", reason: "The knowledge updates can't be read." });
    failed = true;
  }
  let lessons: ReviewSources["lessons"] = null;
  try {
    const { activation } = loadLessons(workspaceRoot);
    const paused = activation.status === "none" ? activation.paused ?? 0 : activation.status === "corrupt" ? -1 : 0;
    lessons = { paused, on: activation.status === "ok", approvals: paused === 0 ? pendingApprovals(workspaceRoot) : [] };
  } catch {
    unread.push({ source: "lesson", reason: "The lessons and their approvals can't be read." });
    failed = true;
  }
  let activation: ReviewSources["activation"] = null;
  try {
    const p = pendingGroups(workspaceRoot);
    // With nothing to approve, a missing record holds nothing back, so nothing is said to be paused. Nothing is approved by this: the
    // notice comes with the first skill, check or app.
    const status = p.status === "none" && nothingToApprove(workspaceRoot) ? "ok" : p.status;
    activation = { status, groups: p.groups, receipts: listReceipts(workspaceRoot).map(({ id, at, action, group, kind, to }) => ({ id, at, action, group, kind, to })) };
    if (requestsDamaged(workspaceRoot)) unread.push({ source: "activation", reason: "The checks and restores that wait for approval can't be read." });
  } catch {
    unread.push({ source: "activation", reason: "The skills, checks and apps that wait for approval can't be read." });
    failed = true;
  }
  return { updates, lessons, activation, failed, unread };
}

/** For readReviewInput: the list with this knowledge update alone. The others aren't read, and nothing is said about them. */
export const onlyUpdate = (workspaceRoot: string, proposalId: string): Pick<ProjectContextService, "listAllUpdates"> =>
  ({ listAllUpdates: (args) => createProjectContextService({ workspaceRoot }).listAllUpdates({ ...args, only: proposalId }) });
/** One knowledge update whole, with its files: listAllUpdates cuts the reason and gives no text. Throws when it can't be read. */
export const readUpdate = (workspaceRoot: string, project: string, proposalId: string) => createProjectContextService({ workspaceRoot }).getUpdate({ project, proposalId });
/** Why a restore of it would be refused now, asked anew each time; undefined when it wouldn't. */
export const restoreRefusal = (workspaceRoot: string, project: string, proposalId: string) => createProjectContextService({ workspaceRoot }).restoreRefusal({ project, proposalId });
/** The same from its stored record alone, for one whose file is gone. */
export const readStoredUpdate = (workspaceRoot: string, project: string, proposalId: string) => createProjectContextService({ workspaceRoot }).getStoredUpdate({ project, proposalId });
