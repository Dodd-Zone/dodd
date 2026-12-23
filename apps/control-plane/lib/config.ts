import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveWorkspace } from "@dodd/core-lib";
import { WORKSPACE_CONTENT_DIRS } from "@dodd/core-lib/content-model-defaults";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DASHBOARD_DIR: string = path.resolve(__dirname, "..");
/** Reads Claude Code's session transcripts (~/.claude/projects); spawned by /api/sessions and /api/pulse. */
export const SESSIONS_SCRIPT: string = path.join(DASHBOARD_DIR, "scripts", "claude-sessions.cjs");
/** Reads Codex's session transcripts (~/.codex/sessions); spawned by /api/sessions?agent=codex. */
export const CODEX_SESSIONS_SCRIPT: string = path.join(DASHBOARD_DIR, "scripts", "codex-sessions.cjs");
/** Reads Antigravity's session transcripts (~/.gemini/antigravity/brain); spawned by /api/sessions?agent=antigravity. */
export const AGY_SESSIONS_SCRIPT: string = path.join(DASHBOARD_DIR, "scripts", "agy-sessions.cjs");
/** Reads one home for the Providers page; spawned by lib/data/sessions.ts. */
export const HOME_SCRIPT: string = path.join(DASHBOARD_DIR, "scripts", "read-home.cjs");
/** Builds the search index over the sessions; started by /api/sessions/list (lib/data/session-index.ts). */
export const SESSIONS_INDEX_SCRIPT: string = path.join(DASHBOARD_DIR, "scripts", "sessions-index.cjs");
// Code root: services/, job definitions, the dashboard itself.
export const ROOT: string = path.resolve(DASHBOARD_DIR, "..", "..");
// Workspace: content/ and .dodd/ (state + caches). Same folder as ROOT unless
// DODD_HOME points elsewhere (see packages/core-lib/src/workspace.ts).
const WORKSPACE = resolveWorkspace(ROOT);
export const WORKSPACE_ROOT: string = WORKSPACE.root;
/** Rebuildable caches written by jobs (e.g. inbound/, ci/, oauth/, upstream/). */
export const CACHE_ROOT: string = WORKSPACE.cacheDir;
/** Workspace machine state that is NOT rebuildable (.dodd/), e.g. the Inbound archive. */
export const STATE_ROOT: string = WORKSPACE.stateDir;
// The markdown content tier lives under content/. Item IDs stay LOGICAL
// (e.g. "missions/foo/README.md") so the classifier, routes, and frontend
// are unchanged; only physical resolution knows about content/.
export const CONTENT_ROOT: string = WORKSPACE.contentDir;

/** True when `p` is inside the code root or the content root (path-escape guard). */
export function isUnderAllowedRoot(p: string): boolean {
  return [ROOT, CONTENT_ROOT].some((base) => p === base || p.startsWith(base + path.sep));
}
// Scheduled jobs split in the platform reorg: definitions (prompt.md +
// config.yaml) live with the service that runs them; run *outputs* live in the
// content tier so the dashboard renders them like any other md.
export const JOBS_DEFS_DIR: string = path.join(ROOT, "services", "jobs", "definitions");
export const OPS_RUNS_DIR: string = path.join(CONTENT_ROOT, "ops-runs");
export const VIEWS_CONFIG_FILE: string = path.join(DASHBOARD_DIR, "views.yaml");
export const STATE_FILE: string = path.join(DASHBOARD_DIR, ".dashboard-state.json");

// Logical top-level folders whose physical home is CONTENT_ROOT/<dir>.
// (ops-runs is the relocated job-output tier, content/ops-runs/<job>/...)
export const CONTENT_DIRS = new Set(WORKSPACE_CONTENT_DIRS);

// Map a logical item id (or top-level dir name) to its physical base dir:
// content dirs resolve under CONTENT_ROOT, everything else (services/...) under ROOT.
export function itemRoot(id: string): string {
  const top = String(id).split(/[\\/]/)[0];
  return CONTENT_DIRS.has(top) ? CONTENT_ROOT : ROOT;
}

// Folders that contain real Dodd items worth surfacing. New top-level folders
// can be added here; the classifier decides what kind each file becomes.
export const VAULT_DIRS = [...WORKSPACE_CONTENT_DIRS, "modules", "packs"];

export const PORT: number = Number(process.env.PORT) || 38472;
export const HOST: string = process.env.HOST || "127.0.0.1";
export const NOTIFY_WEBHOOK_URL: string = process.env.NOTIFY_WEBHOOK_URL || "";
export const NOTIFY_TIME: string = process.env.NOTIFY_TIME || "22:45"; // HH:MM local
export const TZ_OFFSET_HOURS: number = Number(process.env.NOTIFY_TIMEZONE_OFFSET || "0");
export const DASHBOARD_PUBLIC_URL: string =
  process.env.DASHBOARD_PUBLIC_URL || `http://localhost:${PORT}`;
