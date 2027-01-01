import type { ChildProcess } from "node:child_process";
import { spawn } from "@dodd/core-lib/child-process";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { mcpBridgePortSentence, resolveMcpBridgePort } from "@dodd/core-lib/mcp-ports";

export function mcpBridgePlan(input: {
  env: NodeJS.ProcessEnv; coreRoot: string; workspace: string; dashboardPort: number;
  exists?: (file: string) => boolean;
}): { run: true; script: string; port: number } | { run: false; reason: string } {
  const { env, coreRoot, workspace, dashboardPort } = input;
  if (env.DODD_MCP_BRIDGE !== "1") return { run: false, reason: "disabled" };
  if (dashboardPort !== 38472) return { run: false, reason: "only the production dashboard manages the bridge" };
  const exists = input.exists ?? fs.existsSync;
  const script = path.join(coreRoot, "services", "mcp", "bin", "mcp-bridge.mjs");
  if (!workspace || !exists(path.join(workspace, "content")) || !exists(script)) return { run: false, reason: "workspace or bridge launcher is missing" };
  const port = resolveMcpBridgePort(env);
  if (port === undefined) return { run: false, reason: mcpBridgePortSentence(env) };
  if (!env.DODD_MCP_BRIDGE_URL?.trim() || !env.DODD_MCP_BRIDGE_TOKEN?.trim() || !env.DODD_MCP_BRIDGE_HEADERS?.trim()) return { run: false, reason: "bridge URL, token or authentication headers are missing" };
  return { run: true, script, port };
}

export async function startMcpBridge(opts: {
  coreRoot: string; workspace: string; dashboardPort: number; env?: NodeJS.ProcessEnv;
}): Promise<() => void> {
  const env = opts.env ?? process.env;
  const plan = mcpBridgePlan({ ...opts, env });
  if (!plan.run) {
    if (env.DODD_MCP_BRIDGE === "1") console.log(`[dodd] MCP bridge not started: ${plan.reason}`);
    return () => {};
  }
  const globalState = globalThis as typeof globalThis & { __doddBridgeStop?: () => void };
  if (globalState.__doddBridgeStop) return globalState.__doddBridgeStop;
  let child: ChildProcess | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopping = false;
  let failures = 0;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    if (timer) clearTimeout(timer);
    child?.kill();
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
    process.removeListener("exit", stop);
    if (globalState.__doddBridgeStop === stop) delete globalState.__doddBridgeStop;
  };
  const launch = () => {
    if (stopping) return;
    const started = Date.now();
    const proc = spawn(process.execPath, [plan.script], {
      program: "mcp-bridge", needs: ["DODD_MCP_BRIDGE_TOKEN", "DODD_MCP_BRIDGE_HEADERS"], cwd: opts.workspace, windowsHide: true, stdio: ["ignore", "ignore", "pipe"],
      env: { ...env, DODD_MCP_BRIDGE_PARENT_PID: String(process.pid), DODD_HOME: opts.workspace },
    });
    child = proc;
    // Whole lines: a key that a chunk cuts in two would be two lines, and no mask knows it then.
    if (proc.stderr) createInterface({ input: proc.stderr }).on("line", (line) => console.error(line));
    proc.on("error", () => console.error("[dodd] MCP bridge process failed to start"));
    proc.on("close", () => {
      if (child === proc) child = undefined;
      if (stopping) return;
      if (Date.now() - started > 30_000) failures = 0;
      failures++;
      if (failures > 5) { console.error("[dodd] MCP bridge exited repeatedly; restart the dashboard after fixing configuration"); return; }
      timer = setTimeout(launch, Math.min(15_000, 1000 * 2 ** (failures - 1)));
      timer.unref();
    });
  };
  globalState.__doddBridgeStop = stop;
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  process.once("exit", stop);
  launch();
  return stop;
}
