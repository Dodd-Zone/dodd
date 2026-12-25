import { ActionError, defineAction, defineReadAction, type ActionContext } from "@dodd/core-lib/actions";
import { z } from "zod";
import { TaskPatchSchema, TaskValidationError } from "./schema.ts";
import { openTaskStore, revisionAs, TaskConflictError, type TaskStoreOptions } from "./store.ts";

export const TaskGetInput = z.object({
  id: z.string(),
  if_updated: z.string().min(1).optional(),
});

type TaskActionContext = ActionContext & { stateDir: string };

export function taskActionContext({ contentDir, stateDir }: TaskStoreOptions, actor: ActionContext["actor"]): TaskActionContext {
  return { workspace: contentDir, stateDir, actor };
}

const storeFor = (ctx: TaskActionContext) => openTaskStore({
  contentDir: ctx.workspace,
  stateDir: ctx.stateDir,
  scopedReads: ctx.actor?.kind === "granted",
});

export const taskGetAction = defineReadAction({
  metadata: {
    id: "task.get",
    actors: ["local-cli", "dashboard", "local-mcp", "granted"],
    scope: "project",
    effect: "read",
    approval: "none",
  },
  parse: (input) => TaskGetInput.parse(input),
  read: (ctx: TaskActionContext, { id, if_updated }) => {
    const task = storeFor(ctx).get(id);
    return task && { id: task.id, project: task.project, revision: revisionAs(task, if_updated), value: task };
  },
  ifRevision: ({ if_updated }) => if_updated,
});

/** What a view may change on a task of its own project. Not the project, and not the
 * links that tie the task to missions, roadmaps, sessions or repositories. */
export const TaskUpdatePatch = TaskPatchSchema.pick({
  title: true, status: true, owner: true, labels: true, priority: true, due: true, scheduled: true,
  estimate: true, waiting_on: true, body: true,
}).strict();

export const TaskUpdateInput = z.object({
  id: z.string(),
  if_updated: z.string().min(1),
  patch: TaskUpdatePatch,
}).strict();

/** `task.update` for a granted view: the store's update, revision-checked under its lock. */
export const taskUpdateAction = defineAction({
  metadata: {
    id: "task.update",
    actors: ["granted"],
    scope: "project",
    effect: "write",
    approval: "none",
  },
  parse: (input) => TaskUpdateInput.parse(input),
  resolve: (ctx: TaskActionContext, { id, if_updated }) => {
    const task = storeFor(ctx).get(id);
    return task && { id: task.id, project: task.project, revision: revisionAs(task, if_updated), value: task };
  },
  ifRevision: ({ if_updated }) => if_updated,
  perform: (ctx, { patch, if_updated }, target) => {
    try {
      // The store re-checks if_updated under its write lock, so a task that moved to
      // another project after resolve is refused as stale rather than written.
      const next = storeFor(ctx).update(target.id, patch, if_updated);
      return { value: next, revision: revisionAs(next, if_updated) };
    } catch (error) {
      if (error instanceof TaskConflictError) throw new ActionError("stale");
      if (error instanceof TaskValidationError) throw new ActionError("invalid");
      throw new ActionError("out-of-scope");
    }
  },
});
