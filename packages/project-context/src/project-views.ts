// A project's trusted app (gh-contract 4.4 and 4.5): `content/projects/<slug>/app/` with
// `view.yaml`, approved as one activation group `view:<KEY>/app`, served only from the
// approved objects. What the app may ask for is declared in view.yaml and so approved with
// its code; what it may do is the owner's separate grant in .dodd/project-grants.json,
// bound to the approved digest. Effective = registered ∩ declared ∩ granted ∩ configured.
import { randomUUID } from "node:crypto";
import { approvedView } from "@dodd/activation";
import { checkToolInputSchema, type ToolInputSchema } from "@dodd/core-lib/pack-tools";
import { openPrivateJsonStore, PrivateStoreError, revisionOf } from "@dodd/tasks/private-store";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import type { ActionActor } from "@dodd/core-lib/actions";
import { httpProviders } from "./project-feeds.ts";

/** Every action the core lets a project view be granted (4.6). Nothing else can be granted. */
export const VIEW_ACTIONS = ["task.get", "task.update", "knowledge.propose", "project.data.save", "project.feed.read", "project.trigger"] as const;
const NAME = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/i);
const MEMBER = z.string().min(1).max(200).regex(/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/).refine((p) => !p.split("/").some((s) => s === "." || s === ".."));
const schemaRef = z.object({ schema: z.unknown().optional() }).strict().refine((s) => checkToolInputSchema(s.schema).length === 0, "a closed input schema");

export const ViewManifestSchema = z.object({
  schema: z.literal("dodd.view/1"),
  label: z.string().trim().min(1).max(80),
  entry: MEMBER.refine((p) => p.endsWith(".html")),
  scripts: z.array(MEMBER.refine((p) => p.endsWith(".js"))).max(20).default([]),
  styles: z.array(MEMBER.refine((p) => p.endsWith(".css"))).max(20).default([]),
  actions: z.array(z.enum(VIEW_ACTIONS)).max(VIEW_ACTIONS.length).default([]),
  saves: z.record(NAME, schemaRef).default({}),
  feeds: z.array(NAME).max(50).default([]),
  triggers: z.record(NAME, schemaRef).default({}),
}).strict();
export type ViewManifest = z.infer<typeof ViewManifestSchema>;

export type ApprovedApp =
  | { status: "none" | "corrupt" | "unapproved" | "damaged" }
  | { status: "invalid"; reason: string; digest: string }
  | { status: "ok"; digest: string; artifact: Artifact; manifest: ViewManifest; read: (path: string) => Buffer | null };
type Artifact = { algorithm: "sha256"; digest: string; bytes: number };

/** The approved app of a project and its parsed view.yaml. The working folder is never read. */
export function approvedApp(workspaceRoot: string, project: string): ApprovedApp {
  const view = approvedView(workspaceRoot, project);
  if (view.status !== "ok") return { status: view.status };
  const text = view.read("view.yaml");
  if (!text) return { status: "invalid", reason: "view.yaml is missing", digest: view.digest };
  let manifest: ViewManifest;
  try { manifest = ViewManifestSchema.parse(parseYaml(text.toString("utf8"))); }
  catch { return { status: "invalid", reason: "view.yaml is not a valid dodd.view/1 file", digest: view.digest }; }
  for (const member of [manifest.entry, ...manifest.scripts, ...manifest.styles]) {
    if (!view.members.some((m) => m.path === member)) return { status: "invalid", reason: `${member} is not in the app`, digest: view.digest };
  }
  return { status: "ok", digest: view.digest, artifact: { algorithm: "sha256", digest: view.digest, bytes: view.bytes }, manifest, read: view.read };
}

// ---- the grant store: <workspace>/.dodd/project-grants.json (4.5, frozen interface)

const FILE = "project-grants.json";
const LIMIT = 256 * 1024;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const ViewGrantSchema = z.object({
  project: z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/),
  view: z.literal("app"),
  artifact: z.object({ algorithm: z.literal("sha256"), digest, bytes: z.number().int().safe().nonnegative() }).strict(),
  actions: z.array(z.enum(VIEW_ACTIONS)).max(VIEW_ACTIONS.length),
  saves: z.array(NAME).max(50),
  feeds: z.array(NAME).max(50),
  triggers: z.array(NAME).max(50),
}).strict();
const DocumentSchema = z.object({
  version: z.literal(1),
  workspace: digest,
  changeId: z.guid(),
  views: z.array(ViewGrantSchema).max(256).refine((v) => new Set(v.map((g) => g.project)).size === v.length),
}).strict();
export type ViewGrant = z.infer<typeof ViewGrantSchema>;

export class ProjectGrantError extends Error {
  constructor(readonly code: "invalid" | "conflict" | "busy" | "stale" | "unavailable") { super(code); }
}

function decode(bytes: Buffer | null, key: string | null): { revision: string | null; views: ViewGrant[] } {
  if (!bytes) return { revision: null, views: [] };
  const doc = DocumentSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  if (doc.workspace !== key) throw new Error("another workspace");
  return { revision: revisionOf(bytes), views: doc.views };
}
const sorted = (list: string[]) => [...new Set(list)].sort();

export function openProjectGrantStore(workspaceRoot: string) {
  const store = openPrivateJsonStore(workspaceRoot, FILE, LIMIT);
  function snapshot() {
    try { const { key, bytes } = store.read(); return decode(bytes, key); }
    catch { throw new ProjectGrantError("invalid"); }
  }
  /** Replace or remove one project's entry, against the revision the page showed. */
  function write(project: string, entry: ViewGrant | null, ifRevision: string | null) {
    try {
      const out = store.commit(ifRevision, () => entry && ViewGrantSchema.parse({ ...entry, actions: sorted(entry.actions), saves: sorted(entry.saves), feeds: sorted(entry.feeds), triggers: sorted(entry.triggers) }), (next, bytes, key) => {
        const views = decode(bytes, key).views.filter((v) => v.project !== project);
        if (next) { if (next.project !== project) throw new Error("project mismatch"); views.push(next); }
        views.sort((a, b) => (a.project < b.project ? -1 : 1));
        return `${JSON.stringify(DocumentSchema.parse({ version: 1, workspace: key, changeId: randomUUID(), views }))}\n`;
      }, (next) => next === null, (bytes, key) => { decode(bytes, key); });
      return decode(out.bytes, out.key);
    } catch (error) {
      if (error instanceof PrivateStoreError) throw new ProjectGrantError(error.code);
      throw new ProjectGrantError("invalid");
    }
  }
  return Object.freeze({ snapshot, write });
}

/**
 * The project's grant, only while it names the approved digest of `view:<KEY>/app`. A newly
 * approved revision has no grant until the owner grants again (D16). Null on any doubt.
 */
export function currentViewGrant(workspaceRoot: string, project: string, app: ApprovedApp = approvedApp(workspaceRoot, project)): ViewGrant | null {
  if (app.status !== "ok") return null;
  try {
    const entry = openProjectGrantStore(workspaceRoot).snapshot().views.find((v) => v.project === project);
    return entry && entry.artifact.digest === app.digest ? entry : null;
  } catch { return null; }
}

export type CapabilityKind = "action" | "save" | "feed" | "trigger";
export interface Capability {
  kind: CapabilityKind;
  name: string;
  state: "on" | "off";
  /** Why it is off: not-registered, not-granted, not-configured, or not-declared (granted earlier, no longer declared). */
  reason?: "not-registered" | "not-granted" | "not-configured" | "not-declared";
}

/**
 * Every capability the approved app declares or the grant names, with its state (W5), plus
 * what the Access tab needs: the app's status and artifact, the store revision, and an
 * earlier selection for another revision (offered unticked).
 */
export function viewCapabilities(workspaceRoot: string, project: string) {
  const app = approvedApp(workspaceRoot, project);
  let revision: string | null = null, stored: ViewGrant | undefined, storeError = false;
  try {
    const snap = openProjectGrantStore(workspaceRoot).snapshot();
    revision = snap.revision;
    stored = snap.views.find((v) => v.project === project);
  } catch { storeError = true; }
  const grant = app.status === "ok" && stored?.artifact.digest === app.digest ? stored : null;
  const earlier = stored && !grant ? { actions: stored.actions, saves: stored.saves, feeds: stored.feeds, triggers: stored.triggers } : null;
  const { providers } = httpProviders(workspaceRoot);
  const configured = (kind: "feed" | "trigger", name: string) => { const p = providers.get(name); return Boolean(p && p.kind === kind && p.projects.includes(project)); };
  const capabilities: Capability[] = [];
  const add = (kind: CapabilityKind, name: string, declared: boolean, granted: boolean, registered = true, isConfigured = true) => {
    const reason = !registered ? "not-registered" : !declared ? "not-declared" : !granted ? "not-granted" : !isConfigured ? "not-configured" : undefined;
    capabilities.push({ kind, name, state: reason ? "off" : "on", ...(reason ? { reason } : {}) });
  };
  const m = app.status === "ok" ? app.manifest : null;
  const names = (declared: string[], granted: string[] | undefined) => sorted([...declared, ...(granted ?? [])]);
  for (const name of names(m?.actions ?? [], grant?.actions)) add("action", name, Boolean(m?.actions.includes(name as never)), Boolean(grant?.actions.includes(name as never)), (VIEW_ACTIONS as readonly string[]).includes(name));
  for (const name of names(Object.keys(m?.saves ?? {}), grant?.saves)) add("save", name, Boolean(m && Object.hasOwn(m.saves, name)), Boolean(grant?.saves.includes(name)));
  for (const name of names(m?.feeds ?? [], grant?.feeds)) add("feed", name, Boolean(m?.feeds.includes(name)), Boolean(grant?.feeds.includes(name)), true, configured("feed", name));
  for (const name of names(Object.keys(m?.triggers ?? {}), grant?.triggers)) add("trigger", name, Boolean(m && Object.hasOwn(m.triggers, name)), Boolean(grant?.triggers.includes(name)), true, configured("trigger", name));
  return {
    project,
    app: app.status === "ok" ? { status: "ok" as const, label: app.manifest.label, artifact: app.artifact } : app.status === "invalid" ? { status: "invalid" as const, reason: app.reason } : { status: app.status },
    revision,
    storeError,
    capabilities,
    earlier,
  };
}

/**
 * Grant or revoke (a smaller set, or nothing) for the app revision the owner saw. The
 * artifact must be the approved one and the store revision the one the page loaded (409
 * `stale` otherwise). Only names the approved view.yaml declares can be granted.
 */
export function grantView(workspaceRoot: string, project: string, args: { actions: string[]; saves: string[]; feeds: string[]; triggers: string[]; artifact: Artifact; ifRevision: string | null }) {
  const app = approvedApp(workspaceRoot, project);
  if (app.status !== "ok") throw new ProjectGrantError("unavailable");
  if (args.artifact.digest !== app.digest || args.artifact.bytes !== app.artifact.bytes) throw new ProjectGrantError("stale");
  const m = app.manifest;
  const ok = args.actions.every((a) => m.actions.includes(a as never)) && args.saves.every((s) => Object.hasOwn(m.saves, s)) &&
    args.feeds.every((f) => m.feeds.includes(f)) && args.triggers.every((t) => Object.hasOwn(m.triggers, t));
  if (!ok) throw new ProjectGrantError("invalid");
  const empty = !args.actions.length && !args.saves.length && !args.feeds.length && !args.triggers.length;
  const entry: ViewGrant | null = empty ? null : { project, view: "app", artifact: app.artifact, actions: args.actions as ViewGrant["actions"], saves: args.saves, feeds: args.feeds, triggers: args.triggers };
  try { return openProjectGrantStore(workspaceRoot).write(project, entry, args.ifRevision); }
  catch (error) { if (error instanceof ProjectGrantError && error.code === "conflict") throw new ProjectGrantError("stale"); throw error; }
}

/**
 * What the action route acts with, built from the store and the approved app on every call,
 * never from the request (4.5): the granted actor and the effective capability set. Null
 * when the app is not approved, not granted, or anything is in doubt.
 */
export function viewAuthority(workspaceRoot: string, project: string, workspace: string): {
  actor: Extract<ActionActor, { kind: "granted" }>;
  view: { saves: Record<string, ToolInputSchema>; feeds: string[]; triggers: Record<string, ToolInputSchema> };
} | null {
  const app = approvedApp(workspaceRoot, project);
  if (app.status !== "ok") return null;
  const grant = currentViewGrant(workspaceRoot, project, app);
  if (!grant) return null;
  const caps = viewCapabilities(workspaceRoot, project).capabilities.filter((c) => c.state === "on");
  const on = (kind: CapabilityKind) => caps.filter((c) => c.kind === kind).map((c) => c.name);
  return {
    actor: { kind: "granted", id: `view:${project}/app`, workspace, projects: [project], actions: on("action") },
    view: {
      saves: Object.fromEntries(on("save").map((n) => [n, app.manifest.saves[n].schema as ToolInputSchema])),
      feeds: on("feed"),
      triggers: Object.fromEntries(on("trigger").map((n) => [n, app.manifest.triggers[n].schema as ToolInputSchema])),
    },
  };
}
