// Starts and supervises the shared Dodd Streamable HTTP MCP server (`services/mcp/bin/dodd-mcp.mjs --http`)
// when the prod dashboard boots (`instrumentation.ts`).
//
// Like the health widget, only the prod dashboard (PORT === 38472) manages the shared
// MCP daemon; the staging copy (38473) leaves port 38474 alone. An install moved with
// `dodd start --port <n>` manages its own, on the MCP port dodd.mjs derived (<n> + 2). Unlike the widget,
// the MCP child is attached to the dashboard lifecycle: stopping or upgrading the
// dashboard stops the MCP server cleanly (and `--parent-pid` guarantees it exits even
// if the dashboard is killed abruptly), while agent sessions keep working seamlessly
// across restarts because the HTTP server is stateless.

import type { ChildProcess } from "node:child_process";
import { childEnv, packToolNeeds, settingsNotes, spawn } from "@dodd/core-lib/child-process";
import fs from "node:fs";
import path from "node:path";
import { isManagedMcpPort, mcpPortFor, runsMcpServer } from "@dodd/core-lib/mcp-ports";

export { DEFAULT_MCP_PORT } from "@dodd/core-lib/mcp-ports";

export const PROD_PORT = 38472;

export type McpPlan =
  | {
      run: true;
      command: string;
      args: string[];
      port: number;
      workspace: string;
      dashboardUrl: string;
    }
  | { run: false; reason: string };

export interface McpPlanInput {
  env: NodeJS.ProcessEnv;
  coreRoot: string;
  workspace: string;
  port: number;
  node?: string;
  parentPid?: number;
  exists?: (p: string) => boolean;
}

/** Decide whether and how to launch the shared HTTP MCP server. Pure for unit tests. */
export function mcpPlan(input: McpPlanInput): McpPlan {
  const { env, coreRoot, workspace, port } = input;
  if (env.DODD_MCP_HTTP === "0") return { run: false, reason: "DODD_MCP_HTTP=0" };
  // The port doctor and `dodd start --plan` report: an inherited port bound to another dashboard never binds here.
  const mcpPort = mcpPortFor(env, port);
  if (mcpPort === port) return { run: false, reason: `the MCP server and the dashboard want the same port ${port}: unset DODD_MCP_PORT or set it to a free port` };
  if (!runsMcpServer(port, env)) {
    return { run: false, reason: `port ${port} is not the prod dashboard (${PROD_PORT}) or an install moved with dodd start --port; the staging copy does not start it` };
  }
  if (mcpPort === null || !isManagedMcpPort(mcpPort)) {
    return { run: false, reason: `invalid DODD_MCP_PORT (${env.DODD_MCP_PORT?.trim() ?? "none for this port"})` };
  }
  const exists = input.exists ?? fs.existsSync;
  if (!workspace || !exists(path.join(workspace, "content"))) {
    return { run: false, reason: "workspace has no content/ folder" };
  }
  const script = path.join(coreRoot, "services", "mcp", "bin", "dodd-mcp.mjs");
  if (!exists(script)) return { run: false, reason: `${script} not found` };

  const args = [script, "--http", "--port", String(mcpPort)];
  if (input.parentPid && Number.isInteger(input.parentPid) && input.parentPid > 0) {
    args.push("--parent-pid", String(input.parentPid));
  }
  return {
    run: true,
    command: input.node ?? process.execPath,
    args,
    port: mcpPort,
    workspace,
    dashboardUrl: `http://127.0.0.1:${port}`,
  };
}

function sameDir(a: string, b: string): boolean {
  const norm = (p: string) => path.resolve(p).replace(/[\\/]+$/, "").toLowerCase();
  return norm(a) === norm(b);
}

async function probeMcpHealth(mcpPort: number): Promise<{ healthy: boolean; workspace?: string; codeRoot?: string; service?: string }> {
  try {
    const res = await fetch(`http://127.0.0.1:${mcpPort}/health`, { signal: AbortSignal.timeout(800) });
    if (!res.ok) return { healthy: false };
    const body = (await res.json().catch(() => null)) as { ok?: boolean; service?: string; workspace?: string; codeRoot?: string } | null;
    if (body?.ok === true && body?.service === "dodd-mcp") {
      return { healthy: true, service: body.service, workspace: body.workspace, codeRoot: body.codeRoot };
    }
    return { healthy: false };
  } catch {
    return { healthy: false };
  }
}

type McpGlobal = typeof globalThis & {
  __doddMcpStarted?: boolean;
  __doddMcpStop?: () => void;
};

function forwardLines(stream: NodeJS.ReadableStream | null, logFn: (msg: string) => void): void {
  if (!stream) return;
  let buf = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    buf += chunk;
    for (;;) {
      const nl = buf.indexOf("\n");
      if (nl < 0) break;
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (line) logFn(line.startsWith("[dodd-mcp]") ? line : `[dodd-mcp] ${line}`);
    }
  });
  stream.on("end", () => {
    const tail = buf.replace(/\r$/, "").trim();
    if (tail) logFn(tail.startsWith("[dodd-mcp]") ? tail : `[dodd-mcp] ${tail}`);
  });
}

/**
 * Start and supervise the shared HTTP MCP server. Fire-and-forget; never throws.
 * Exported with optional overrides so mcp-launch.selftest.ts can exercise real spawn/restart/stop.
 */
export async function startMcpServer(opts: {
  coreRoot: string;
  workspace: string;
  port: number;
  env?: NodeJS.ProcessEnv;
  forceProdPort?: number;
}): Promise<() => void> {
  const g = globalThis as McpGlobal;
  if (!opts.forceProdPort && g.__doddMcpStarted) return g.__doddMcpStop ?? (() => {});
  if (!opts.forceProdPort) g.__doddMcpStarted = true;

  const env = opts.env ?? process.env;
  const plan = mcpPlan({
    env,
    coreRoot: opts.coreRoot,
    workspace: opts.workspace,
    port: opts.forceProdPort ?? opts.port,
    node: process.execPath,
    parentPid: process.pid,
  });
  if (!plan.run) {
    console.log(`[dodd] MCP HTTP server not started: ${plan.reason}`);
    return () => {};
  }

  const existing = await probeMcpHealth(plan.port);
  if (existing.healthy) {
    if (existing.workspace && !sameDir(existing.workspace, plan.workspace)) {
      console.error(
        `[dodd] MCP HTTP port ${plan.port} is already serving ${existing.workspace}, not ${plan.workspace}; refusing to start a second server. Set DODD_MCP_PORT to a free port.`,
      );
    } else if (existing.codeRoot && !sameDir(existing.codeRoot, opts.coreRoot)) {
      console.warn(
        `[dodd] MCP HTTP server already listening on http://127.0.0.1:${plan.port}/mcp from ${existing.codeRoot} (current core is ${opts.coreRoot}).`,
      );
    } else {
      console.log(`[dodd] MCP HTTP server already listening on http://127.0.0.1:${plan.port}/mcp`);
    }
    return () => {};
  }

  let child: ChildProcess | null = null;
  let restartTimer: NodeJS.Timeout | null = null;
  let stopping = false;
  let failures = 0;

  const stop = () => {
    if (stopping) return;
    stopping = true;
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }
  };

  const launch = () => {
    if (stopping) return;
    const spawnedAt = Date.now();
    // It hands a pack's tool the names the pack declares; git and gh are its own calls.
    const made = childEnv({ env: { ...env, DODD_HOME: plan.workspace, DODD_DASHBOARD_URL: plan.dashboardUrl }, program: "dodd", needs: packToolNeeds(plan.workspace, opts.coreRoot, { env }) });
    for (const line of settingsNotes("the MCP server", { ...made, removed: [] })) console.warn(`[dodd] ${line}`);
    const proc = spawn(plan.command, plan.args, {
      cwd: plan.workspace,
      env: made.env,
      detached: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child = proc;
    forwardLines(proc.stdout, (line) => console.log(line));
    forwardLines(proc.stderr, (line) => console.error(line));

    proc.on("error", (err) => {
      console.error("[dodd] MCP HTTP server failed to start:", err.message);
    });
    proc.on("exit", (code, signal) => {
      if (child === proc) child = null;
      if (stopping) return;
      const livedMs = Date.now() - spawnedAt;
      if (livedMs > 30_000) failures = 0;
      else failures++;

      if (failures > 5) {
        console.error(`[dodd] MCP HTTP server exited (${signal ?? code ?? "?"}) too many times; giving up (DODD_MCP_HTTP=0 turns it off)`);
        return;
      }
      const delayMs = Math.min(15_000, 1000 * 2 ** (failures - 1));
      console.error(`[dodd] MCP HTTP server exited (${signal ?? code ?? "?"}); restarting in ${delayMs}ms...`);
      restartTimer = setTimeout(() => {
        restartTimer = null;
        void probeMcpHealth(plan.port).then((h) => {
          if (stopping) return;
          if (h.healthy) {
            console.log(`[dodd] MCP HTTP server recovered on http://127.0.0.1:${plan.port}/mcp`);
            return;
          }
          launch();
        });
      }, delayMs);
      restartTimer.unref();
    });
  };

  launch();
  console.log(`[dodd] MCP HTTP server starting on http://127.0.0.1:${plan.port}/mcp (DODD_MCP_HTTP=0 turns it off)`);

  if (!opts.forceProdPort) {
    g.__doddMcpStop = stop;
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    process.once("exit", stop);
  }
  return stop;
}
