// Self-test for the dashboard's shared HTTP MCP server launcher (lib/mcp-launch.ts).
// Part 1 tests mcpPlan with a fake env and filesystem.
// Part 2 spawns a real dodd-mcp --http child via startMcpServer against a temp workspace
// and ephemeral port, checks /health, and verifies clean shutdown stops the child.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_MCP_PORT, PROD_PORT, mcpPlan, startMcpServer } from "../lib/mcp-launch.ts";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function main() {
  const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const base = {
    env: {} as NodeJS.ProcessEnv,
    coreRoot: path.join("C:", "dodd-core"),
    workspace: path.join("C:", "ws"),
    port: PROD_PORT,
    node: process.execPath,
    parentPid: 4242,
    exists: () => true,
  };

  // Part 1: mcpPlan pure logic
  const run = mcpPlan(base);
  assert.equal(run.run, true);
  if (run.run) {
    assert.equal(run.command, process.execPath);
    assert.equal(run.port, DEFAULT_MCP_PORT);
    assert.ok(run.args[0].endsWith(path.join("services", "mcp", "bin", "dodd-mcp.mjs")));
    assert.deepEqual(run.args.slice(1), ["--http", "--port", String(DEFAULT_MCP_PORT), "--parent-pid", "4242"]);
    assert.equal(run.dashboardUrl, `http://127.0.0.1:${PROD_PORT}`);
  }

  const customPort = mcpPlan({ ...base, env: { DODD_MCP_PORT: "39123" } });
  assert.equal(customPort.run, true);
  if (customPort.run) assert.equal(customPort.port, 39123);

  // An install moved with `dodd start --port 48472` (DODD_MCP_PORT derived as 48474) runs its own server.
  const moved = mcpPlan({ ...base, port: 48472, env: { DODD_MCP_PORT: "48474", DODD_MCP_PORT_FOR: "48472" } });
  assert.equal(moved.run, true);
  if (moved.run) assert.deepEqual([moved.port, moved.dashboardUrl], [48474, "http://127.0.0.1:48472"]);
  assert.equal(mcpPlan({ ...base, port: 48472, env: {} }).run, false, "a test dashboard on another port without the derived port");
  // What doctor and --plan report is what binds (mcpPortFor), for a launch that bypasses dodd.mjs too.
  const inherited = mcpPlan({ ...base, env: { DODD_MCP_PORT: "48474", DODD_MCP_PORT_FOR: "48472" } });
  assert.ok(inherited.run && inherited.port === DEFAULT_MCP_PORT, "38472 with install B's environment binds 38474");
  for (const env of [{ DODD_MCP_PORT_FOR: "48472" }, { DODD_MCP_PORT: " ", DODD_MCP_PORT_FOR: "48472" }]) {
    const bound = mcpPlan({ ...base, port: 48472, env });
    assert.ok(bound.run && bound.port === 48474 && bound.args.includes("48474"), `a moved 48472 binds 48474 (${JSON.stringify(env)})`);
  }
  assert.equal(mcpPlan({ ...base, port: 48472, env: { DODD_MCP_PORT: "48474" } }).run, false, "an MCP port not bound to this dashboard");

  for (const [label, input, pattern] of [
    ["DODD_MCP_HTTP=0", { ...base, env: { DODD_MCP_HTTP: "0" } }, /DODD_MCP_HTTP=0/],
    ["staging port", { ...base, port: 38473 }, /staging/],
    ["bad DODD_MCP_PORT", { ...base, env: { DODD_MCP_PORT: "99999" } }, /invalid DODD_MCP_PORT/],
    ["missing workspace", { ...base, workspace: "" }, /content\//],
    ["missing script", { ...base, exists: (p: string) => !p.endsWith("dodd-mcp.mjs") }, /not found/],
  ] as const) {
    const p = mcpPlan(input);
    assert.equal(p.run, false, label);
    if (!p.run) assert.match(p.reason, pattern, label);
  }
  console.log("mcp-launch selftest: plan ok");

  // Part 2: real spawn against temp workspace on an ephemeral port
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-mcp-launch-"));
  const ws = path.join(scratch, "ws");
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  const mcpPort = await freePort();

  let stop = () => {};
  try {
    stop = await startMcpServer({
      coreRoot,
      workspace: ws,
      port: PROD_PORT,
      forceProdPort: PROD_PORT,
      env: { ...process.env, DODD_MCP_PORT: String(mcpPort) },
    });

    let health: any = null;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${mcpPort}/health`, { signal: AbortSignal.timeout(500) });
        if (res.ok) {
          health = await res.json();
          break;
        }
      } catch {
        /* waiting for boot */
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.ok(health?.ok === true && health?.service === "dodd-mcp", `expected /health ok, got ${JSON.stringify(health)}`);
    assert.equal(path.resolve(health.workspace), path.resolve(ws));

    // A second startMcpServer while healthy detects it and is a no-op
    const stop2 = await startMcpServer({
      coreRoot,
      workspace: ws,
      port: PROD_PORT,
      forceProdPort: PROD_PORT,
      env: { ...process.env, DODD_MCP_PORT: String(mcpPort) },
    });
    stop2();

    stop();
    let down = false;
    for (let i = 0; i < 30; i++) {
      try {
        await fetch(`http://127.0.0.1:${mcpPort}/health`, { signal: AbortSignal.timeout(300) });
      } catch {
        down = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(down, "MCP HTTP server should stop when stop() is called");
    console.log("mcp-launch selftest: spawn/health/stop ok");
  } finally {
    stop();
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  console.log("mcp-launch selftest: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
