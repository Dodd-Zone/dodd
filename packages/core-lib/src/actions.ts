import { createHash } from "node:crypto";

// Core action owners register policy and behavior together. Adapters supply
// authority after their existing transport checks, never from the input.
export type ActionActor =
  | { kind: "local-cli" | "dashboard" | "local-mcp" }
  | { kind: "granted"; id: string; workspace: string; projects: readonly string[]; actions: readonly string[] };

export interface ActionContext {
  // The host's workspace identity. Use the same canonical identifier in grants.
  workspace: string;
  actor: ActionActor | null;
  /** The digest an owner confirmed with a click in host chrome. Only a host sets it,
   * and only on a request that was the dashboard page's own click. */
  confirmed?: string;
}

export class ActionError extends Error {
  constructor(public readonly code: "unauthenticated" | "out-of-scope" | "not-found" | "stale" | "approval-required" | "invalid" | "confirm-required" | "not-ignored") {
    super(code);
  }
}

/** An `owner-confirm` action without the owner's click: what the host's dialog shows, and
 * the digest its confirm request must carry. */
export class ActionConfirmRequired extends ActionError {
  constructor(public readonly digest: string, public readonly prompt: { action: string; destination: string; effect: string }) {
    super("confirm-required");
  }
}

/** The digest an owner confirms: the action, its exact input and its destination, plus what the
 * action binds beyond what the dialog shows (the project, the full URL), so changing any of them
 * after the click voids the confirmation. */
export function confirmDigest(action: string, input: unknown, destination: string, binding?: unknown): string {
  return createHash("sha256").update(JSON.stringify({ action, input, destination, ...(binding === undefined ? {} : { binding }) })).digest("hex");
}

type Done<Result> = { value: Result; revision?: string };
type Receipt = { action: string; target: string; revision: string | undefined };
/** What `invoke` returns: the result and receipt, or a promise of them when `perform` is async (the
 * receipt is issued only after the effect finished). */
export type Invoked<Out> = Out extends Promise<infer D> ? Promise<{ value: D extends Done<infer R> ? R : never; receipt: Receipt }>
  : { value: Out extends Done<infer R> ? R : never; receipt: Receipt };

/** read: returns data. write: changes workspace content or state. propose: records a
 * proposal the owner applies on a review page. outward: has an effect outside the machine. */
export type ActionEffect = "read" | "write" | "propose" | "outward";

type ActionMetadata<Effect extends ActionEffect = ActionEffect> = {
  id: string;
  actors: readonly ActionActor["kind"][];
  scope: "workspace" | "project";
  effect: Effect;
  approval: "none" | "owner-confirm" | "owner-review";
};

export type ActionTarget<Value> = {
  id: string;
  project?: string;
  revision?: string;
  value: Value;
};

/** Resolve the target, authorize against that same snapshot, check freshness, then
 * perform. A read returns the snapshot's value; any other effect runs `perform`, which
 * must itself refuse a target that changed since `resolve` (a revision-checked write).
 * A granted actor is checked for workspace and action before anything is read, and for
 * the target's project before anything is performed; it learns nothing about a target
 * outside its grant. `owner-confirm` needs `ctx.confirmed` to equal the digest of the
 * action, its parsed input and its destination, else ActionConfirmRequired; an `outward`
 * action must use it. `owner-review` is not reachable through `invoke`. */
export function defineAction<Context extends ActionContext, Input, Value, Out extends Done<unknown> | Promise<Done<unknown>> = Done<Value>>(definition: {
  metadata: ActionMetadata;
  parse: (input: unknown) => Input;
  resolve: (ctx: Context, input: Input) => ActionTarget<Value> | null;
  ifRevision: (input: Input) => string | undefined;
  /** Required for `owner-confirm`: where the effect goes and what it does, for the host's dialog. */
  confirm?: (ctx: Context, input: Input, target: ActionTarget<Value>) => { destination: string; effect: string; binding?: unknown };
  /** Required for every effect but read. Returns the result and the new revision, or a promise of them. */
  perform?: (ctx: Context, input: Input, target: ActionTarget<Value>) => Out;
}) {
  const metadata = Object.freeze({ ...definition.metadata, actors: Object.freeze([...definition.metadata.actors]) });
  if (metadata.effect !== "read" && !definition.perform) throw new Error(`Action ${metadata.id} needs perform for effect ${metadata.effect}`);
  if (metadata.approval === "owner-confirm" && !definition.confirm) throw new Error(`Action ${metadata.id} needs confirm for owner-confirm`);
  if (metadata.effect === "outward" && metadata.approval !== "owner-confirm") throw new Error(`Outward action ${metadata.id} needs owner-confirm`);

  function authorized(ctx: Context): boolean {
    const { actor, workspace } = ctx;
    if (!actor || !metadata.actors.includes(actor.kind)) return false;
    if (actor.kind !== "granted") return true;
    return actor.workspace === workspace && actor.actions.includes(metadata.id) &&
      metadata.scope === "project" && actor.projects.length > 0;
  }

  return Object.freeze({
    metadata,
    available: (ctx: Context) => authorized(ctx) && metadata.approval !== "owner-review",
    invoke(ctx: Context, rawInput: unknown): Invoked<Out> {
      if (!ctx.actor) throw new ActionError("unauthenticated");
      if (!authorized(ctx)) throw new ActionError("out-of-scope");
      if (metadata.approval === "owner-review") throw new ActionError("approval-required");
      let input: Input;
      // A malformed input is `invalid`, whoever the caller: every refusal is an ActionError code.
      try { input = definition.parse(rawInput); } catch { throw new ActionError("invalid"); }
      let target: ActionTarget<Value> | null;
      try {
        target = definition.resolve(ctx, input);
      } catch (error) {
        // Until the target is resolved, a granted caller has no authority to
        // receive diagnostics that may identify or describe it.
        if (ctx.actor.kind === "granted") throw new ActionError("out-of-scope");
        throw error;
      }
      if (ctx.actor.kind === "granted" && (!target?.project || !ctx.actor.projects.includes(target.project))) {
        throw new ActionError("out-of-scope");
      }
      if (!target) throw new ActionError("not-found");
      const expected = definition.ifRevision(input);
      if (expected !== undefined && target.revision !== expected) throw new ActionError("stale");
      if (metadata.approval === "owner-confirm") {
        const { destination, effect, binding } = definition.confirm!(ctx, input, target);
        const digest = confirmDigest(metadata.id, input, destination, binding);
        if (ctx.confirmed !== digest) throw new ActionConfirmRequired(digest, { action: metadata.id, destination, effect });
      }
      const id = target.id;
      if (!definition.perform) {
        return { value: target.value, receipt: { action: metadata.id, target: id, revision: target.revision } } as Invoked<Out>;
      }
      const finish = (done: Done<unknown>) => ({ value: done.value, receipt: { action: metadata.id, target: id, revision: done.revision } });
      const done = definition.perform(ctx, input, target);
      return (done instanceof Promise ? done.then(finish) : finish(done as Done<unknown>)) as Invoked<Out>;
    },
  });
}

/** Resolve and return a read snapshot. Authorization and freshness use that
 * same snapshot, before any value or receipt leaves the action. */
export function defineReadAction<Context extends ActionContext, Input, Value>(definition: {
  metadata: ActionMetadata<"read">;
  parse: (input: unknown) => Input;
  read: (ctx: Context, input: Input) => ActionTarget<Value> | null;
  ifRevision: (input: Input) => string | undefined;
}) {
  return defineAction<Context, Input, Value>({ metadata: definition.metadata, parse: definition.parse, resolve: definition.read, ifRevision: definition.ifRevision });
}

/** A host can give a pack an action handle. Re-read the grant on every call,
 * including discovery, and keep the workspace and grant lookup in the host. */
export function bindActionGrant<Scope extends Pick<ActionContext, "workspace">, Result>(
  action: {
    available: (ctx: Scope & ActionContext) => boolean;
    invoke: (ctx: Scope & ActionContext, input: unknown) => Result;
  },
  scope: Scope,
  currentGrant: () => Extract<ActionActor, { kind: "granted" }> | null,
) {
  const current = () => ({ ...scope, actor: currentGrant() });
  return Object.freeze({
    available: () => action.available(current()),
    invoke: (input: unknown) => action.invoke(current(), input),
  });
}
