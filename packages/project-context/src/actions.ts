// Project knowledge actions a host can grant (gh-contract 4.6). A view proposes; it
// never applies. The apply stays the owner's click on the review page.
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ActionError, defineAction, type ActionContext } from "@dodd/core-lib/actions";
import { takeLock, timeBeside, type LockHolder } from "@dodd/core-lib/locks";
import { validateToolArguments, type ToolInputSchema } from "@dodd/core-lib/pack-tools";
import { z } from "zod";
import { createProjectContextService, ProjectContextError } from "./index.ts";
import { destinationOf, providerFor, readFeed, sendTrigger } from "./project-feeds.ts";
import { dropUnfinished, ignoredByGit, projectFolder, ProjectFileError, readProjectFile, writeProjectFile } from "./project-files.ts";
import { dead, place } from "@dodd/core-lib/lock-owner";
import { giveBack, holds } from "./update-lock.ts";

/**
 * What a host passes for a granted view. `view` is the effective capability set the host
 * computed (registered, declared in the approved view.yaml, granted, configured on this
 * machine); the schemas come from the approved view.yaml. Nothing here comes from the request.
 */
export type ProjectActionContext = ActionContext & {
  workspaceRoot: string;
  view?: { saves: Record<string, ToolInputSchema>; feeds: string[]; triggers: Record<string, ToolInputSchema> };
};

/** The one project a granted view acts for, or null. */
function viewProject(ctx: ProjectActionContext): string | null {
  const actor = ctx.actor;
  return actor?.kind === "granted" && actor.projects.length === 1 && actor.id.startsWith("view:") ? actor.projects[0] : null;
}
const NAME = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/i);

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const reason = z.string().trim().min(1).max(2000);
const text = z.string().max(1_048_576);
// No project, linked work or local path: the project is the grant's, by construction.
export const KnowledgeProposeInput = z.union([
  z.object({ sourceId: z.string().min(1).max(80), expectedDigest: digest, text, reason }).strict(),
  z.object({ files: z.array(z.object({ sourceId: z.string().min(1).max(80), expectedDigest: digest, text }).strict()).min(2).max(20), reason }).strict(),
]);

export const reviewLink = (project: string, proposalId: string) =>
  `/review/update/${encodeURIComponent(project)}/${encodeURIComponent(proposalId)}`;

/** `knowledge.propose`: one proposal (or one related set) on a source the view's project
 * owns or shares, recorded with the view as its origin. */
export const knowledgeProposeAction = defineAction({
  metadata: {
    id: "knowledge.propose",
    actors: ["granted"],
    scope: "project",
    effect: "propose",
    approval: "none",
  },
  parse: (input) => KnowledgeProposeInput.parse(input),
  resolve: (ctx: ProjectActionContext) => {
    const project = viewProject(ctx);
    return project ? { id: `knowledge:${project}`, project, value: (ctx.actor as { id: string }).id } : null;
  },
  ifRevision: () => undefined,
  perform: (ctx, input, target) => {
    const project = target.project!, origin = target.value;
    try {
      const service = createProjectContextService({ workspaceRoot: ctx.workspaceRoot });
      const made = "files" in input
        ? service.proposeRelatedUpdate({ project, files: input.files, reason: input.reason, origin })
        : service.proposeUpdate({ project, sourceId: input.sourceId, expectedDigest: input.expectedDigest, text: input.text, reason: input.reason, origin });
      return { value: { id: made.id, project, status: "proposed" as const, review: reviewLink(project, made.id) } };
    } catch (error) {
      if (error instanceof ProjectContextError && error.code === "update_conflict") throw new ActionError("stale");
      if (error instanceof ProjectContextError && error.code === "input_invalid") throw new ActionError("invalid");
      // An unknown, unshared or unavailable source gets the same answer as one that does not exist.
      throw new ActionError("out-of-scope");
    }
  },
});

export const SAVE_MAX_BYTES = 256 * 1024;
export const ProjectDataSaveInput = z.object({
  name: NAME,
  // A save always has a value: an absent one would write text that is not JSON.
  value: z.unknown().refine((v) => v !== undefined, "a value is required"),
  /** The sha256 of the saved file the view last read, or "none" when it expects no file. */
  ifRevision: z.union([z.string().regex(/^[a-f0-9]{64}$/), z.literal("none")]).optional(),
}).strict();
// A lock of a process of this system that no longer runs does not block the next save. Any other counts as left once it is older
// than a save takes, whoever holds it: a process of another system (WSL beside Windows) can't be looked up here, and a process
// number that runs may be another program's by now. A holder that was only paused for so long is told that it was not saved
// (perform, below). Dodd up to 0.66.3 wrote no place; such a lock is judged as one of here.
const SAVE_LOCK_MS = 60_000;
/** Tells two Linux machines with one host name apart: place() is the same on both. */
const bootId = () => { try { return fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(); } catch { return null; } };
const leftBehind = (lock: string) => (holder: LockHolder) => {
  const { at = place(), boot = bootId() } = holder as { at?: unknown; boot?: unknown };
  if (boot === bootId() && dead({ ...holder, at })) return true;
  // Also when it is dated ahead: the clock was set back since.
  try { return Math.abs(timeBeside(lock) - fs.statSync(lock).mtimeMs) > SAVE_LOCK_MS; } catch { return false; }
};
const saveFile = (name: string) => `_local/app/${name}.json`;
function savedRevision(dir: string, name: string): string {
  try { return createHash("sha256").update(readProjectFile(dir, saveFile(name), SAVE_MAX_BYTES).bytes).digest("hex"); }
  catch (error) { if (error instanceof ProjectFileError && error.code === "missing") return "none"; throw error; }
}

/** `project.data.save`: one granted save of the view's project, schema-checked, written atomically under _local/. */
export const projectDataSaveAction = defineAction({
  metadata: { id: "project.data.save", actors: ["granted"], scope: "project", effect: "write", approval: "none" },
  parse: (input) => ProjectDataSaveInput.parse(input),
  resolve: (ctx: ProjectActionContext, { name }) => {
    const project = viewProject(ctx), schema = ctx.view?.saves[name];
    if (!project || !schema || !Object.hasOwn(ctx.view!.saves, name)) return null;
    const folder = projectFolder(ctx.workspaceRoot, project);
    if (!folder) return null;
    return { id: `save:${project}/${name}`, project, revision: savedRevision(folder.dir, name), value: { ...folder, schema } };
  },
  ifRevision: ({ ifRevision }) => ifRevision,
  perform: (ctx, { name, value, ifRevision }, target) => {
    const { dir, directory, schema } = target.value;
    if (!validateToolArguments(schema, value).ok) throw new ActionError("invalid");
    const json = JSON.stringify(value);
    if (typeof json !== "string") throw new ActionError("invalid");
    const text = `${json}\n`;
    if (Buffer.byteLength(text) > SAVE_MAX_BYTES) throw new ActionError("invalid");
    // The same rule as machine.yaml and the grant stores: in a Git workspace the file must be ignored.
    if (!ignoredByGit(ctx.workspaceRoot, `${directory}/${saveFile(name)}`)) throw new ActionError("not-ignored");
    const lockDir = path.join(ctx.workspaceRoot, ".dodd", "locks");
    fs.mkdirSync(lockDir, { recursive: true });
    const lock = path.join(lockDir, "project-saves.lock"), token = randomUUID();
    if (!takeLock(lock, { pid: process.pid, at: place(), boot: bootId(), token }, { isStale: leftBehind(lock) }).ok) throw new ActionError("stale");
    try {
      // The save before this one may have lost the lock while it was paused. Before its last look at the lock (the check below),
      // it finds that the lock is not its own; after it, the file that it would rename is gone. Either way it wrote nothing.
      dropUnfinished(dir, path.posix.dirname(saveFile(name)));
      if (ifRevision !== undefined && savedRevision(dir, name) !== ifRevision) throw new ActionError("stale");
      writeProjectFile(dir, saveFile(name), text, () => { if (!holds(lock, token)) throw new ActionError("stale"); });
    } catch (error) {
      if (error instanceof ActionError) throw error;
      // ENOENT: a save that lost the lock and went on late dropped this one's unfinished file.
      throw new ActionError(holds(lock, token) && (error as NodeJS.ErrnoException).code !== "ENOENT" ? "out-of-scope" : "stale");
    } finally { giveBack(lock, token); }
    return { value: { name, revision: createHash("sha256").update(text).digest("hex") }, revision: createHash("sha256").update(text).digest("hex") };
  },
});

/** `project.feed.read`: a granted feed's cached value. Reads only; the host refreshes the cache. */
export const projectFeedReadAction = defineAction({
  metadata: { id: "project.feed.read", actors: ["granted"], scope: "project", effect: "read", approval: "none" },
  parse: (input) => z.object({ name: NAME }).strict().parse(input),
  resolve: (ctx: ProjectActionContext, { name }) => {
    const project = viewProject(ctx);
    if (!project || !ctx.view?.feeds.includes(name)) return null;
    const feed = readFeed(ctx.workspaceRoot, project, name);
    return feed.state === "revoked" ? null : { id: `feed:${project}/${name}`, project, value: feed };
  },
  ifRevision: () => undefined,
});

/** `project.trigger`: sends one configured request, after the owner confirms it in host chrome. */
export const projectTriggerAction = defineAction({
  metadata: { id: "project.trigger", actors: ["granted"], scope: "project", effect: "outward", approval: "owner-confirm" },
  parse: (input) => z.object({ name: NAME, input: z.record(z.string(), z.unknown()).default({}) }).strict().parse(input),
  resolve: (ctx: ProjectActionContext, { name }) => {
    const project = viewProject(ctx), schema = ctx.view?.triggers[name];
    if (!project || !schema || !Object.hasOwn(ctx.view!.triggers, name)) return null;
    const provider = providerFor(ctx.workspaceRoot, project, "trigger", name);
    return provider ? { id: `trigger:${project}/${name}`, project, value: { provider, schema } } : null;
  },
  ifRevision: () => undefined,
  // The input is checked before the owner is asked, so a click never confirms an invalid request.
  // The digest binds the project, the trigger and the full URL (query included, though the dialog
  // never shows it): changing any of them after the click voids the confirmation.
  confirm: (_ctx, { name, input }, target) => {
    if (!validateToolArguments(target.value.schema, input).ok) throw new ActionError("invalid");
    const url = createHash("sha256").update(target.value.provider.url.href).digest("hex");
    return { destination: destinationOf(target.value.provider), effect: target.value.provider.effect!, binding: { project: target.project, trigger: name, url } };
  },
  // The result and receipt come after the request finished.
  perform: async (_ctx, { name, input }, target) => ({ value: await sendTrigger(target.value.provider, { project: target.project!, trigger: name, input }) }),
});
