// The owner side of a project app's grants (gh-contract 4.5): the capability list the
// App access shows, and granting or revoking. Granting is an owner click only; the frame
// of a project app can never reach it (its requests carry Origin: null, which the
// middleware refuses for writes and sameOriginBrowserRequest rejects).
import { PROJECT_KEY } from "@dodd/core-lib/project-identity";
import { grantsBusy } from "@dodd/tasks/private-store";
import { grantView, ProjectGrantError, viewCapabilities } from "@dodd/project-context/project-views";

/** What `viewCapabilities` reports: the app, the grant store revision and every capability with its state. */
export type ViewCapabilitiesResult = ReturnType<typeof viewCapabilities>;
/** With the time from before it was read. */
export type ReadCapabilities = ViewCapabilitiesResult & { readAt: string };

export function readCapabilities(workspaceRoot: string, key: string): ReadCapabilities {
  const readAt = new Date().toISOString();
  return { ...viewCapabilities(workspaceRoot, key), readAt };
}

const DIGEST = /^[0-9a-f]{64}$/;
const names = (v: unknown) => Array.isArray(v) && v.length <= 64 && v.every((x) => typeof x === "string" && x.length <= 64);
const STATUS: Record<ProjectGrantError["code"], number> = { stale: 409, conflict: 409, unavailable: 409, invalid: 422, busy: 503 };

export function capabilitiesResponse(workspaceRoot: string, key: string): { status: number; body: unknown } {
  if (!PROJECT_KEY.test(key)) return { status: 400, body: { code: "bad-request", error: "bad project key" } };
  return { status: 200, body: readCapabilities(workspaceRoot, key) };
}

/** POST { actions, saves, feeds, triggers, artifact, ifRevision, confirmed: true }. Nothing is preselected: what is sent is the grant. */
export function grantResponse(workspaceRoot: string, key: string, body: unknown, ownerClick: boolean): { status: number; body: unknown } {
  if (!ownerClick) return { status: 403, body: { code: "browser-only", error: "Granting a project app is a click in its settings, not an agent's request." } };
  if (!PROJECT_KEY.test(key)) return { status: 400, body: { code: "bad-request", error: "bad project key" } };
  const b = (body ?? {}) as Record<string, unknown>;
  const artifact = b.artifact as { algorithm?: unknown; digest?: unknown; bytes?: unknown } | undefined;
  if (b.confirmed !== true) return { status: 400, body: { code: "unconfirmed", error: "Confirm that you reviewed each capability." } };
  if (!names(b.actions) || !names(b.saves) || !names(b.feeds) || !names(b.triggers) || !artifact || artifact.algorithm !== "sha256" ||
      typeof artifact.digest !== "string" || !DIGEST.test(artifact.digest) || !Number.isSafeInteger(artifact.bytes) ||
      !(b.ifRevision === null || (typeof b.ifRevision === "string" && DIGEST.test(b.ifRevision)))) {
    return { status: 400, body: { code: "bad-request", error: "actions, saves, feeds, triggers, artifact and ifRevision are required" } };
  }
  try {
    const result = grantView(workspaceRoot, key, {
      actions: b.actions as string[], saves: b.saves as string[], feeds: b.feeds as string[], triggers: b.triggers as string[],
      artifact: { algorithm: "sha256", digest: artifact.digest, bytes: artifact.bytes as number }, ifRevision: b.ifRevision as string | null,
    });
    return { status: 200, body: { revision: result.revision, grant: result.views.find((v) => v.project === key) ?? null } };
  } catch (error) {
    if (error instanceof ProjectGrantError) return { status: STATUS[error.code], body: { code: error.code, error: error.code === "stale" ? "The app or the grants changed since the page was loaded; review them again. Nothing was granted." : error.code === "busy" ? `Nothing was granted: ${grantsBusy("project-grants.json")}.` : `Nothing was granted (${error.code}).` } };
    return { status: 500, body: { code: "internal", error: "Nothing was granted." } };
  }
}
