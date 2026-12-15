// Entry point: resolve the workspace, then serve Dodd MCP tools over either
// Streamable HTTP (`--http`, shared local daemon) or stdio (default fallback).
//
// The workspace must be named by DODD_HOME (or `--ws <dir>`); without it the
// server refuses to start rather than writing tasks into the code checkout.
//
// In stdio mode, stdout carries the protocol; console.log is redirected to
// stderr in both modes so stdout is never polluted unexpectedly.

import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { resolveWorkspace } from "@dodd/core-lib/workspace";
import { aliasLegacyEnv } from "@dodd/core-lib/legacy-names";
import { parseMcpPort } from "@dodd/core-lib/mcp-ports";
import { DEFAULT_MCP_HOST, startHttpMcpServer } from "./http.ts";
import { createDoddServer, type Workspace } from "./server.ts";

console.log = (...args: unknown[]) => console.error(...args);

// Pre-rename JARVIS_* variables (core 0.2.0) still apply, e.g. JARVIS_HOME in an old registration.
aliasLegacyEnv();

// The activity log names who made each change; stdio defaults to claude unless DODD_ACTOR says otherwise.
process.env.DODD_ACTOR ??= "claude";

const CODE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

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

interface CliArgs {
  transport: "stdio" | "http";
  host: string;
  port: number;
  parentPid: number | null;
  wsDir?: string;
}

function parseCliArgs(argv: string[], env: NodeJS.ProcessEnv): CliArgs {
  const opt = (name: string): string | undefined => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : undefined;
  };
  const hasHttp = argv.includes("--http");
  const hasStdio = argv.includes("--stdio");
  if (hasHttp && hasStdio) {
    throw new Error("pass either --http or --stdio, not both");
  }
  const transport = hasHttp ? "http" : "stdio";
  const host = opt("--host") ?? env.DODD_MCP_HOST ?? DEFAULT_MCP_HOST;
  const rawPort = opt("--port") ?? env.DODD_MCP_PORT;
  const port = parseMcpPort(rawPort);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`invalid --port value: ${rawPort}`);
  }
  const rawParent = opt("--parent-pid");
  let parentPid: number | null = null;
  if (rawParent !== undefined) {
    parentPid = Number(rawParent);
    if (!Number.isInteger(parentPid) || parentPid <= 0) {
      throw new Error(`invalid --parent-pid value: ${rawParent}`);
    }
  }
  const wsDir = opt("--ws");
  return { transport, host, port, parentPid, wsDir };
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

let cli: CliArgs;
try {
  cli = parseCliArgs(process.argv.slice(2), process.env);
} catch (err) {
  console.error(`[dodd-mcp] ${(err as Error).message}`);
  process.exit(2);
}

const effectiveEnv = cli.wsDir ? { ...process.env, DODD_HOME: cli.wsDir } : process.env;
const ws = workspaceFromEnv(effectiveEnv);
if (typeof ws === "string") {
  console.error(`[dodd-mcp] not starting: ${ws}`);
  process.exit(1);
}

// The versions layout (ops/scripts/lib/versions.mjs): when this server runs from a release
// folder (<org>/versions/<name>@<version>), record that in <org>/versions/leases/<pid>.json,
// so an update's cleanup keeps the folder while this process runs. Removed at exit; a lease
// left by a crash is pruned once its pid is gone. A smoke test's server records none.
function leaseVersionFolder(codeRoot: string, kind: string): void {
  if (!/@\d+\.\d+\.\d+$/.test(basename(codeRoot)) || process.env.DODD_VERSIONS_SMOKE) return;
  const root = dirname(codeRoot);
  if (!existsSync(join(root, "state.json"))) return;
  try {
    const file = join(root, "leases", `${process.pid}.json`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ pid: process.pid, kind, dir: codeRoot, startedAt: new Date().toISOString() }) + "\n");
    process.on("exit", () => rmSync(file, { force: true }));
    for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => process.exit(0));
  } catch {
    /* best effort: without a lease the folder is still kept as current or previous */
  }
}

if (cli.transport === "http") {
  leaseVersionFolder(CODE_ROOT, "dodd-mcp-http");
  const handle = await startHttpMcpServer(ws, {
    codeRoot: CODE_ROOT,
    host: cli.host,
    port: cli.port,
  });
  let stopping = false;
  const shutdown = (reason: string) => {
    if (stopping) return;
    stopping = true;
    console.error(`[dodd-mcp] stopping HTTP server (${reason})`);
    void handle
      .close()
      .catch(() => {})
      .finally(() => process.exit(0));
  };
  process.removeAllListeners("SIGINT");
  process.removeAllListeners("SIGTERM");
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  if (cli.parentPid !== null) {
    const parentPid = cli.parentPid;
    const timer = setInterval(() => {
      if (!isPidAlive(parentPid)) {
        clearInterval(timer);
        shutdown(`parent pid ${parentPid} exited`);
      }
    }, 2000);
    timer.unref();
  }
  console.error(`[dodd-mcp] HTTP serving ${join(ws.contentDir, "..")} at ${handle.url}`);
} else {
  leaseVersionFolder(CODE_ROOT, "dodd-mcp");
  const server = createDoddServer(ws, { codeRoot: CODE_ROOT });
  await server.connect(new StdioServerTransport());
  console.error(`[dodd-mcp] serving ${join(ws.contentDir, "..")}`);
}
