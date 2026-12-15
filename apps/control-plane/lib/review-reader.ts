// The reads behind the Review destination, and the cache in front of them.
//
// Proposals for every registered project come from listAllUpdates (one snapshot for the whole
// listing, about 2 s on a real workspace where listUpdates per project took about 20 s); the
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
import { activationsFile, loadLessons, pendingApprovals } from "@dodd/lessons";
import { listReceipts, pendingGroups, requestsFile, stateFile } from "@dodd/activation";
import { buildReviewIndex, createReviewCache, type ReviewIndex, type ReviewInput, type ReviewStamp } from "@/lib/review-index";

const LIMIT = 500;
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

export function readReviewInput(workspaceRoot: string, service?: Pick<ProjectContextService, "listAllUpdates">): ReviewInput {
  const unchecked: string[] = [];
  let failed = false;
  let updates: ReviewInput["updates"] = [];
  try {
    const r = (service ?? createProjectContextService({ workspaceRoot })).listAllUpdates({ limit: LIMIT });
    updates = r.updates;
    if (r.total > r.updates.length) unchecked.push(`knowledge updates: the newest ${r.updates.length} of ${r.total} are listed`);
    else if (r.truncated) unchecked.push("knowledge updates: the list was cut at the engine's read limit");
  } catch {
    unchecked.push("knowledge updates");
    failed = true;
  }
  let lessons: ReviewInput["lessons"] = null;
  try {
    const { activation } = loadLessons(workspaceRoot);
    const paused = activation.status === "none" ? activation.paused ?? 0 : activation.status === "corrupt" ? -1 : 0;
    lessons = { paused, approvals: paused === 0 ? pendingApprovals(workspaceRoot) : [] };
  } catch {
    unchecked.push("lessons");
    failed = true;
  }
  let activation: ReviewInput["activation"] = null;
  try {
    const p = pendingGroups(workspaceRoot);
    activation = { status: p.status, groups: p.groups.map(({ group, kind, state }) => ({ group, kind, state })), receipts: listReceipts(workspaceRoot).map(({ id, at, action, group, kind, to }) => ({ id, at, action, group, kind, to })) };
  } catch {
    unchecked.push("activation");
    failed = true;
  }
  return { updates, lessons, activation, unchecked, failed };
}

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
