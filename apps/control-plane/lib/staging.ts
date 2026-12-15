import "server-only";

// Is this dashboard serving a staging copy of the workspace (ops/scripts/staging.mjs
// refresh)? Then what would reach outside the copy is refused: opening an issue,
// moving a Claude memory file, and Run now without an explicit yes. The marker
// file is written by refresh; instance.staging in dodd.config.yaml says the same.

import fs from "node:fs";
import path from "node:path";
import { loadWorkspaceConfig } from "@dodd/jobs";
import { WORKSPACE_ROOT } from "@/lib/config";

export function isStaging(): boolean {
  if (fs.existsSync(path.join(WORKSPACE_ROOT, ".dodd", "staging.json"))) return true;
  try {
    const ws = loadWorkspaceConfig(WORKSPACE_ROOT);
    return !ws.error && (ws.config.instance as { staging?: boolean } | undefined)?.staging === true;
  } catch {
    return false;
  }
}

/** What the staging copy was made from and when, for the banner. */
export function stagingInfo(): { from: string; refreshedAt: string } | null {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(WORKSPACE_ROOT, ".dodd", "staging.json"), "utf8")) as { from?: string; refreshedAt?: string };
    return { from: m.from ?? "", refreshedAt: m.refreshedAt ?? "" };
  } catch {
    return isStaging() ? { from: "", refreshedAt: "" } : null;
  }
}

export const STAGING_REFUSED =
  "This is the staging dashboard (a copy of the workspace, from staging.mjs refresh): it does not do things that reach outside the copy. Do it on the prod dashboard.";
