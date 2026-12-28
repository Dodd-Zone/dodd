// The workspace that DODD_HOME names, or why it can't be used: for the MCP server and for `dodd log write`.

import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveWorkspace } from "@dodd/core-lib/workspace";
import type { Workspace } from "./server.ts";

export const CODE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

export function workspaceFromEnv(env: NodeJS.ProcessEnv): Workspace | string {
  if (!env.DODD_HOME?.trim()) {
    return "DODD_HOME is not set. Register the server with -e DODD_HOME=<your Dodd workspace folder> (the folder with content/ and dodd.config.yaml).";
  }
  const ws = resolveWorkspace(CODE_ROOT, env);
  if (!existsSync(ws.contentDir)) {
    return `DODD_HOME=${ws.root} has no content/ folder; point it at your Dodd workspace.`;
  }
  if (resolve(ws.root) === resolve(CODE_ROOT)) {
    return `DODD_HOME points at the code checkout (${CODE_ROOT}); point it at your Dodd workspace instead.`;
  }
  return { contentDir: ws.contentDir, stateDir: ws.stateDir };
}
