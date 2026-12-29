import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { register } from "../instrumentation.ts";
import { mcpBridgePlan, startMcpBridge } from "../lib/mcp-bridge-launch.ts";
import { mcpPlan } from "../lib/mcp-launch.ts";
import { checkMcpBridge } from "../../../ops/scripts/lib/doctor-mcp-bridge.mjs";
import { startupEnvironments, prepareStartup } from "../../../ops/scripts/start-dashboard.mjs";
import { freePort } from "../../../ops/scripts/lib/free-port.mjs";

async function main() {
  const coreRoot = path.resolve(__dirname, "../../..");
  const env = {
    ...process.env, DODD_MCP_BRIDGE: "1", DODD_MCP_BRIDGE_URL: "https://mcp.example.test/api/mcp",
    DODD_MCP_PORT: " ", DODD_MCP_BRIDGE_PORT: "38475",
    DODD_MCP_BRIDGE_TOKEN: "fixture-local", DODD_MCP_BRIDGE_HEADERS: JSON.stringify({ Authorization: "Bearer fixture-upstream" }),
  };
  const base = { env, coreRoot, workspace: coreRoot, dashboardPort: 38472, exists: () => true };
  // Startup helpers run before Next instrumentation. The dependency install and
  // native helper children must be filtered. Instrumentation also scrubs stale keys.
  const startup = startupEnvironments({ ...env, DODD_MCP_BRIDGE_TOKEN: "fixture-current", JARVIS_MCP_BRIDGE_HEADERS: "fixture-legacy" });
  const childProbe = (childEnv: NodeJS.ProcessEnv) => {
    const result = spawnSync(process.execPath, ["-e", "console.log(JSON.stringify(Object.keys(process.env).filter((key) => /^(DODD|JARVIS)_MCP_BRIDGE_(TOKEN|HEADERS)$/i.test(key))))"], { env: childEnv, encoding: "utf8" });
    return JSON.parse(result.stdout.trim()) as string[];
  };
  assert.deepEqual(childProbe(startup.helperEnv), [], "dependency and native-helper children receive no bridge credentials");
  assert.deepEqual(childProbe(startup.dashboardEnv).sort(), ["DODD_MCP_BRIDGE_HEADERS", "DODD_MCP_BRIDGE_TOKEN"]);
  const helpers: string[] = [];
  const prepared = prepareStartup({
    env: { ...env, JARVIS_MCP_BRIDGE_TOKEN: "fixture-legacy" },
    root: coreRoot,
    pnpmRunner: (args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) => {
      assert.deepEqual(args, ["install"]);
      assert.equal(opts.cwd, coreRoot);
      assert.deepEqual(childProbe(opts.env), [], "actual install call receives filtered environment");
      helpers.push("install");
      return 0;
    },
    nativeRunner: (command: string, args: string[], opts: { env: NodeJS.ProcessEnv }) => {
      assert.equal(command, process.execPath);
      assert.equal(args[0], path.join(coreRoot, "ops", "scripts", "ensure-native.mjs"));
      assert.deepEqual(childProbe(opts.env), [], "actual native-helper call receives filtered environment");
      helpers.push("native");
    },
  });
  assert.deepEqual(helpers, ["install", "native"]);
  assert.ok(childProbe(prepared.dashboardEnv).includes("DODD_MCP_BRIDGE_TOKEN"), "dashboard still receives bridge credentials");
  assert.equal(mcpBridgePlan(base).run, true);
  assert.equal(mcpBridgePlan({ ...base, dashboardPort: 38473 }).run, false);
  assert.equal(mcpBridgePlan({ ...base, env: { ...env, DODD_MCP_BRIDGE: "0" } }).run, false);
  for (const port of ["0", "38472", "38473", "38474", "65536", "NaN"]) {
    assert.equal(mcpBridgePlan({ ...base, env: { ...env, DODD_MCP_BRIDGE_PORT: port } }).run, false);
  }
  assert.equal(mcpBridgePlan({ ...base, env: { ...env, DODD_MCP_PORT: "40000", DODD_MCP_BRIDGE_PORT: "40000" } }).run, false);
  for (const builtinPort of ["", " \t "]) {
    const collision = { ...env, DODD_MCP_HTTP: "1", DODD_MCP_PORT: builtinPort, DODD_MCP_BRIDGE_PORT: "38474" };
    const builtin = mcpPlan({ ...base, port: 38472, env: collision });
    assert.ok(builtin.run);
    assert.equal(builtin.port, 38474);
    const why = "invalid or reserved bridge port: the MCP bridge and the MCP server (DODD_MCP_PORT) want the same port; set DODD_MCP_BRIDGE_PORT to a free port";
    assert.deepEqual(mcpBridgePlan({ ...base, env: collision }), { run: false, reason: why });
    const result = await checkMcpBridge({
      env: collision,
      fetch: () => { throw new Error("doctor must reject the port before probing"); },
    });
    assert.deepEqual(result, { result: "fail", detail: why });
  }
  assert.equal(mcpBridgePlan({ ...base, env: { ...env, DODD_MCP_BRIDGE_TOKEN: "" } }).run, false);
  assert.equal(mcpBridgePlan({ ...base, exists: () => false }).run, false);
  // A real subprocess, with a temporary workspace and ephemeral port, proves lifecycle wiring.
  const fs = await import("node:fs");
  const os = await import("node:os");
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-bridge-test-"));
  fs.mkdirSync(path.join(workspace, "content"));
  // A bridge that writes a key in two pieces: the log gets one line, or no mask would know the halves.
  const madeUp = ["gh", "p_", "aB3dE6gH9kLm4TqW".repeat(3).slice(0, 36)].join("");
  const fakeCore = path.join(workspace, "core");
  fs.mkdirSync(path.join(fakeCore, "services", "mcp", "bin"), { recursive: true });
  fs.writeFileSync(path.join(fakeCore, "services", "mcp", "bin", "mcp-bridge.mjs"),
    `const w = (at) => Buffer.from(at, "base64"); process.stderr.write(w("${Buffer.from(`key ${madeUp.slice(0, 20)}`).toString("base64")}")); setTimeout(() => process.stderr.write(w("${Buffer.from(`${madeUp.slice(20)} é\n`).toString("base64")}")), 300); setInterval(() => {}, 1000);`);
  const said: string[] = [];
  const realError = console.error;
  console.error = (line: string) => void said.push(line);
  const stopFake = await startMcpBridge({ ...base, coreRoot: fakeCore, workspace, env: { ...env, DODD_MCP_BRIDGE_PORT: String(await freePort()) } });
  try {
    for (let i = 0; i < 100 && !said.join("").includes("é"); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  } finally {
    console.error = realError;
    stopFake();
  }
  assert.ok(said.length === 1 && said[0] === `key ${madeUp} é`, "a line that came in two pieces is one line of the log");

  const port = await freePort();
  const options = { coreRoot, workspace, dashboardPort: 38472, env: { ...env, DODD_MCP_BRIDGE_PORT: String(port) } };
  const health = async () => {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, { headers: { Authorization: "Bearer fixture-local" }, signal: AbortSignal.timeout(300) });
      return res.ok ? await res.json() as { parentPid: number; pid: number; service: string } : null;
    } catch { return null; }
  };
  const until = async (predicate: () => Promise<boolean>) => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      if (await predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("bridge lifecycle deadline exceeded");
  };
  Object.assign(process.env, options.env, {
    PORT: "38472", DODD_HOME: workspace, NEXT_RUNTIME: "nodejs",
    DODD_WIDGET: "0", DODD_MCP_HTTP: "0", DODD_SCHEDULER: "0",
    JARVIS_MCP_BRIDGE_TOKEN: "fixture-stale",
    JARVIS_MCP_BRIDGE_HEADERS: "fixture-ignored-in-favor-of-current-key",
  });
  assert.equal((await checkMcpBridge({ env: { JARVIS_MCP_BRIDGE: "1" } })).result, "skip");
  let stop: (() => void) | undefined;
  try {
    await register();
    assert.equal(Object.keys(process.env).some((key) => /^(DODD|JARVIS)_MCP_BRIDGE_(TOKEN|HEADERS)$/i.test(key)), false);
    await until(async () => (await health())?.service === "dodd-mcp-bridge");
    stop = await startMcpBridge(options);
    assert.equal((await health())?.parentPid, process.pid);
    assert.equal((await checkMcpBridge({ env: options.env })).result, "ok");
    assert.equal((await checkMcpBridge({ env: { ...options.env, DODD_MCP_BRIDGE_TOKEN: "incorrect" } })).result, "fail");
    assert.equal((await checkMcpBridge({ env: {} })).result, "skip");
    const pid = (await health())!.pid;
    await register();
    assert.equal(await startMcpBridge(options), stop);
    assert.equal((await health())?.pid, pid, "duplicate instrumentation must reuse its supervisor");
    process.kill(pid);
    await until(async () => { const h = await health(); return !!h && h.pid !== pid; });
    assert.equal((await checkMcpBridge({ env: options.env })).result, "ok");
    stop(); stop();
    await until(async () => (await health()) === null);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(await health(), null, "stop must cancel restart timers");
  } finally {
    (stop ?? await startMcpBridge(options))();
    await until(async () => (await health()) === null);
    fs.rmSync(workspace, { recursive: true, force: true });
  }
  console.log("mcp bridge launcher selftest: port reservations, dashboard credential isolation, doctor auth, child restart, singleton and stop passed");
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
