import "server-only";

// The one route a project app's bridge reaches (gh-contract 4.3, 4.5, 4.6, D19):
// POST /api/projects/<KEY>/app/actions with { action, input, artifact, confirm? }. The actor
// and the capability set come from the grant store and the approved app on every call,
// never from the request, so a revoke, a newly approved revision, damaged state or a
// removed app takes effect on the next call. Only the dashboard page itself may call it:
// the host forwards a frame's message here and adds nothing but the artifact it serves; a
// `confirm` digest is the owner's click in the host's own dialog.

import { ActionConfirmRequired, ActionError } from "@dodd/core-lib/actions";
import { PROJECT_KEY } from "@dodd/core-lib/project-identity";
import { knowledgeProposeAction, projectDataSaveAction, projectFeedReadAction, projectTriggerAction } from "@dodd/project-context/actions";
import { refreshFeed } from "@dodd/project-context/project-feeds";
import { approvedApp, viewAuthority } from "@dodd/project-context/project-views";
import { taskGetAction, taskUpdateAction } from "@dodd/tasks/actions";
import { installedTaskWorkspace } from "@dodd/tasks/installed-actions";

type Invoked = { value: unknown; receipt: unknown };
type Invocable = { invoke: (ctx: never, input: unknown) => Invoked | Promise<Invoked> };
const ACTIONS: Record<string, Invocable> = {
  "task.get": taskGetAction, "task.update": taskUpdateAction, "knowledge.propose": knowledgeProposeAction,
  "project.data.save": projectDataSaveAction, "project.feed.read": projectFeedReadAction, "project.trigger": projectTriggerAction,
};
const DIGEST = /^[0-9a-f]{64}$/;
export const BRIDGE_MAX_BYTES = 64 * 1024;

export type ActionAnswer =
  | { ok: true; result: unknown; receipt: unknown }
  | { ok: false; code: string; digest?: string; prompt?: { action: string; destination: string; effect: string } };

export async function appActionResponse(workspaceRoot: string, key: string, body: unknown, ownerClick: boolean): Promise<{ status: number; body: ActionAnswer | { code: string; error: string } }> {
  if (!ownerClick) return { status: 403, body: { code: "browser-only", error: "Only the project page itself calls a project app's actions." } };
  if (!PROJECT_KEY.test(key)) return { status: 400, body: { code: "bad-request", error: "bad project key" } };
  const b = (body ?? {}) as { action?: unknown; input?: unknown; artifact?: { digest?: unknown }; confirm?: unknown };
  if (typeof b.action !== "string" || typeof b.artifact?.digest !== "string" || !DIGEST.test(b.artifact.digest) ||
      (b.confirm !== undefined && (typeof b.confirm !== "string" || !DIGEST.test(b.confirm)))) {
    return { status: 400, body: { code: "bad-request", error: "action and artifact are required" } };
  }
  const refused = (code: string) => ({ status: 200, body: { ok: false as const, code } });
  const { paths } = installedTaskWorkspace(workspaceRoot);
  const app = approvedApp(workspaceRoot, key);
  if (app.status !== "ok" || app.digest !== b.artifact.digest) return refused(app.status === "ok" ? "stale" : "out-of-scope");
  const authority = viewAuthority(workspaceRoot, key, paths.contentDir);
  const action = Object.hasOwn(ACTIONS, b.action) ? ACTIONS[b.action] : null;
  if (!authority || !action) return refused("out-of-scope");
  const ctx = {
    workspace: paths.contentDir, stateDir: paths.stateDir, workspaceRoot, view: authority.view, actor: authority.actor,
    ...(typeof b.confirm === "string" ? { confirmed: b.confirm } : {}),
  };
  try {
    // A feed read serves the cache; refresh it first when the feed is granted (a rebuildable cache, D26).
    const name = (b.input as { name?: unknown } | null)?.name;
    if (b.action === "project.feed.read" && typeof name === "string" && authority.view.feeds.includes(name)) await refreshFeed(workspaceRoot, key, name);
    // An outward action's invoke resolves after the request finished, with its receipt.
    const done = await action.invoke(ctx as never, b.input);
    return { status: 200, body: { ok: true, result: done.value, receipt: done.receipt } };
  } catch (error) {
    if (error instanceof ActionConfirmRequired) return { status: 200, body: { ok: false, code: "confirm-required", digest: error.digest, prompt: error.prompt } };
    if (error instanceof ActionError) return refused(error.code);
    if (error instanceof Error && error.name === "ZodError") return refused("invalid");
    return { status: 500, body: { ok: false, code: "failed" } };
  }
}
