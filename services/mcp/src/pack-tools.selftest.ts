// Self-test for pack-contributed MCP tools through the real transports: the stdio launcher, the
// launcher in --http mode on an ephemeral port, and the loopback bridge in front of it. Disposable
// workspaces only; grants go through the real private grant store.
//
//   node --import tsx src/pack-tools.selftest.ts

import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import https from "node:https";
import net from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { moduleCandidates, moduleRootsOf } from "@dodd/core-lib/pack-commands";
import { installedTaskSubject } from "@dodd/tasks/installed-actions";
import { openInstalledTaskGrantStore } from "@dodd/tasks/installed-grants";
import { DEFAULT_MCP_PORT } from "@dodd/core-lib/mcp-ports";
import { freePort } from "../../../ops/scripts/lib/free-port.mjs";
import { startLoopbackProxy } from "./loopback.ts";
import { createDoddServer } from "./server.ts";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = ""): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${detail.slice(0, 400)})` : ""}`);
}

const CORE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const LAUNCHER = join(CORE, "services", "mcp", "bin", "dodd-mcp.mjs");
const HANDLER = `import fs from "node:fs";
const req = JSON.parse(fs.readFileSync(0, "utf8"));
if (req.tool === "fx_slow") {
  const { spawn } = await import("node:child_process");
  const g = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", detached: process.platform === "win32", windowsHide: true });
  fs.writeFileSync(process.env.DODD_PACK_ROOT + "/grandchild.pid", String(g.pid));
  await new Promise((r) => setTimeout(r, 20000));
}
if (req.tool === "fx_crash") process.exit(3);
if (req.tool === "fx_orphan") {
  const { spawn } = await import("node:child_process");
  const g = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: ["ignore", "inherit", "ignore"], windowsHide: true });
  fs.writeFileSync(process.env.DODD_PACK_ROOT + "/orphan.pid", String(g.pid));
  g.unref();
}
process.stdout.write(JSON.stringify({ request: req, cwd: process.cwd(), pack: process.env.DODD_PACK_ROOT, keys: Object.keys(process.env),
  bridge: Object.keys(process.env).filter((k) => k.startsWith("DODD_MCP_BRIDGE_")) }));
`;
const SCHEMA = { type: "object", properties: { text: { type: "string", maxLength: 20 } }, required: ["text"] };

const coreVersion = JSON.parse(readFileSync(join(CORE, "package.json"), "utf8")).version as string;

function createFixtureWorkspace() {
  const ws = mkdtempSync(join(tmpdir(), "dodd pack mcp "));
  mkdirSync(join(ws, "content"), { recursive: true });
  mkdirSync(join(ws, ".dodd"), { recursive: true });
  const packDir = (id: string) => join(ws, "packs", id);
  function pack(id: string, tools: [string, string, Record<string, unknown>?][], core = ">=0.41.0 <1.0.0", secrets: string[] = []) {
    const dir = packDir(id);
    mkdirSync(join(dir, "modules", `${id}-mod`), { recursive: true });
    mkdirSync(join(dir, "tools"), { recursive: true });
    writeFileSync(join(dir, "modules", `${id}-mod`, "dodd.module.yaml"), `name: ${id}-mod\n`);
    writeFileSync(join(dir, "tools", "handler.mjs"), HANDLER);
    writeFileSync(join(dir, "tools", "helper.mjs"), "export const helper = 1;\n");
    const lines = tools.map(([cid, name, extra = {}]) => {
      writeFileSync(join(dir, "tools", `${cid}.json`), JSON.stringify({ schema: "dodd.tool/1", name, description: `Fixture ${name}.`, inputSchema: SCHEMA, grants: ["task.get"], handler: "tools/handler.mjs", ...extra }));
      return `  - { id: ${cid}, type: tool, entry: tools/${cid}.json, files: [tools/] }`;
    });
    writeFileSync(join(dir, "dodd.pack.yaml"), ["schema: dodd.pack/1", `id: ${id}`, "version: 1.0.0", "packApi: 1", "host:", `  core: "${core}"`, ...(secrets.length ? [`requires: { secrets: [${secrets.join(", ")}] }`] : []), "contributions:", ...lines, ""].join("\n"));
  }
  pack("fx-tools", [["echo", "fx_echo"], ["slow", "fx_slow", { timeoutMs: 3000 }], ["orphan", "fx_orphan", { timeoutMs: 20000 }], ["crash", "fx_crash"], ["clash", "task_get"], ["land", "wt_land"],
    ["bad", "fx_bad", { inputSchema: { type: "object", properties: { o: { type: "object" } } } }], ["dup", "fx_dup"],
    ["plain", "fx_plain", { grants: [] }], ["nogrant", "fx_nogrant"]], undefined, ["FX_DECLARED", "FX_API_TOKEN", "DODD_MCP_BRIDGE_TOKEN"]);
  pack("fx-other", [["dup", "fx_dup"], ["other", "fx_other"]]);
  pack("fx-off", [["offtool", "fx_offtool"]]);
  pack("fx-held", [["heldtool", "fx_heldtool"]], ">=99.0.0");
  pack("fx-twin", [["twin", "fx_twin"]]);
  const roots = ["fx-tools", "fx-other", "fx-off", "fx-held", "fx-twin"].map((id) => join(packDir(id), "modules"));
  const config = (extra: string[] = []) => writeFileSync(join(ws, "dodd.config.yaml"), `moduleRoots:\n${[...roots, ...extra].map((r) => `  - ${JSON.stringify(r)}`).join("\n")}\n`);
  config();

  const host = { workspaceRoot: ws, coreRoot: CORE, coreVersion, readCandidates: (root: string) => moduleCandidates(moduleRootsOf(root, CORE)) };
  const store = openInstalledTaskGrantStore(ws);
  function grant(packId: string) {
    const subject = installedTaskSubject(host, packId);
    if (!subject) throw new Error(`no subject for ${packId}`);
    store.write({ packId, grant: { ...subject, action: "task.get", projects: ["ORBIT"] }, ifRevision: store.snapshot().revision });
  }
  const revoke = (packId: string) => store.write({ packId, grant: null, ifRevision: store.snapshot().revision });
  /** Q36: each tool is exposed only by its own grant. */
  function grantTool(packId: string, tool: string) {
    const subject = installedTaskSubject(host, packId);
    if (!subject) throw new Error(`no subject for ${packId}`);
    store.writeToolGrant({ packId, tool, grant: { ...subject, tool }, ifRevision: store.snapshot().revision });
  }
  const revokeTool = (packId: string, tool: string) => store.writeToolGrant({ packId, tool, grant: null, ifRevision: store.snapshot().revision });
  const machine = join(ws, ".dodd", "machine.yaml");
  // fx_nogrant and fx_other get no tool grant: the pack's task.get grant alone must not expose them.
  for (const p of ["fx-tools", "fx-other", "fx-off", "fx-twin"]) grant(p);
  grantTool("fx-twin", "fx_twin");
  for (const t of ["fx_echo", "fx_slow", "fx_orphan", "fx_crash", "fx_plain", "fx_dup", "fx_bad", "wt_land", "task_get"]) grantTool("fx-tools", t);
  grantTool("fx-other", "fx_dup");
  grantTool("fx-off", "fx_offtool");
  writeFileSync(machine, "packOverrides:\n  fx-off: { enabled: false }\n");

  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== "DODD_HOME") env[k] = v;
  Object.assign(env, { DODD_HOME: ws, DODD_NO_BROWSER: "1", DODD_MCP_BRIDGE_TOKEN: "fixture-not-for-tools",
    FIXTURE_SECRET_TOKEN: "fixture-secret", ANTHROPIC_AUTH_TOKEN: "fixture-not-a-key", FX_DECLARED: "declared", FX_API_TOKEN: "declared" });

  return { ws, packDir, config, grant, revoke, grantTool, revokeTool, machine, env };
}

type Fixture = ReturnType<typeof createFixtureWorkspace>;

type Result = { isError?: boolean; content: { type: string; text?: string }[] };
const text = (r: unknown) => (r as Result).content.map((c) => c.text ?? "").join("");
const json = (r: unknown) => { try { return JSON.parse(text(r)); } catch { return null; } };
const call = (c: Client, name: string, args: Record<string, unknown> = { text: "hi" }) => c.callTool({ name, arguments: args }) as Promise<Result>;
/** A refused pack tool answers exactly like a tool that does not exist. */
async function missing(c: Client, name: string) {
  const [r, unknown] = [await call(c, name), await call(c, "fx_never_installed")];
  return r.isError === true && text(r) === text(unknown).replace("fx_never_installed", name);
}
const listed = async (c: Client) => (await c.listTools()).tools.map((t) => t.name);

async function exercise(c: Client, fx: Fixture, label: string, full: boolean) {
  const { ws, packDir, config, grant, revoke, grantTool, revokeTool, machine } = fx;
  const names = await listed(c);
  check(`${label}: an active, granted tool is listed with its descriptor`, names.includes("fx_echo") &&
    JSON.stringify((await c.listTools()).tools.find((t) => t.name === "fx_echo")?.inputSchema) === JSON.stringify({ ...SCHEMA, additionalProperties: false }));
  check(`${label}: ungranted, off, held, colliding, invalid and CLI-only tools are not listed`,
    !["fx_other", "fx_nogrant", "fx_offtool", "fx_heldtool", "fx_dup", "fx_bad", "wt_land"].some((n) => names.includes(n)), names.join(","));
  const plain = json(await call(c, "fx_plain"));
  check(`${label}: a tool that declares no host action runs with an empty scope`, names.includes("fx_plain") &&
    JSON.stringify(plain?.request?.grant) === JSON.stringify({ actions: [], projects: [] }), JSON.stringify(plain));
  check(`${label}: a pack cannot shadow a core tool`, names.filter((n) => n === "task_get").length === 1);
  const echo = json(await call(c, "fx_echo"));
  check(`${label}: tools/call runs the handler in the pack with the granted scope`, echo?.request?.protocol === "dodd.tool-call/1" &&
    echo.request.arguments.text === "hi" && JSON.stringify(echo.request.grant) === JSON.stringify({ actions: ["task.get"], projects: ["ORBIT"] }) &&
    basename(echo.pack) === "fx-tools" && basename(echo.cwd) === "fx-tools" && echo.bridge.length === 0, JSON.stringify(echo));
  const keys = new Set((echo?.keys ?? []).map((k: string) => k.toUpperCase()));
  check(`${label}: the handler gets a minimal environment and its declared names, never secrets or core's own (even declared)`, keys.has("PATH") && keys.has("FX_DECLARED") && keys.has("FX_API_TOKEN") && keys.has("DODD_PACK_ROOT") &&
    !["FIXTURE_SECRET_TOKEN", "ANTHROPIC_AUTH_TOKEN", "DODD_MCP_BRIDGE_TOKEN", "DODD_NO_BROWSER"].some((k) => keys.has(k)), [...keys].join(","));
  check(`${label}: what the handler starts finds its programs as without Dodd`, keys.size > 0 && !keys.has("NODEFAULTCURRENTDIRECTORYINEXEPATH"));
  const bad = await call(c, "fx_echo", { text: "x".repeat(30) });
  check(`${label}: invalid arguments are refused before the handler runs`, bad.isError === true && json(bad)?.error === "invalid arguments");
  for (const n of ["fx_other", "fx_nogrant", "fx_offtool", "fx_heldtool", "fx_dup", "fx_bad", "wt_land"]) check(`${label}: ${n} is refused like a missing tool`, await missing(c, n));
  check(`${label}: the core tool keeps its own handler`, (await call(c, "task_get", { id: "T-9999" })).isError === true && !text(await call(c, "task_get", { id: "T-9999" })).includes("tool-call"));
  if (!full) return;
  const pidFile = join(packDir("fx-tools"), "grandchild.pid");
  rmSync(pidFile, { force: true });
  const slow = await call(c, "fx_slow");
  check(`${label}: a handler past its timeout is stopped`, slow.isError === true && json(slow)?.error === "the tool timed out");
  const grandchild = Number(existsSync(pidFile) ? readFileSync(pidFile, "utf8") : 0);
  let gone = false;
  for (let i = 0; i < 40 && grandchild && !gone; i++) {
    try { process.kill(grandchild, 0); await new Promise((r) => setTimeout(r, 250)); } catch { gone = true; }
  }
  if (!gone && grandchild) try { process.kill(grandchild); } catch { /* already gone */ }
  check(`${label}: the process a handler started is stopped with it`, grandchild > 0 && gone, String(grandchild));
  const orphanFile = join(packDir("fx-tools"), "orphan.pid");
  const started = Date.now();
  const orphan = json(await call(c, "fx_orphan"));
  check(`${label}: a handler that exits answers at once, though a process it left holds stdout`, orphan?.request?.tool === "fx_orphan" && Date.now() - started < 10_000, String(Date.now() - started));
  const orphanPid = Number(existsSync(orphanFile) ? readFileSync(orphanFile, "utf8") : 0);
  if (process.platform !== "win32") {
    let ended = false;
    for (let i = 0; i < 20 && !ended; i++) { try { process.kill(orphanPid, 0); await new Promise((r) => setTimeout(r, 250)); } catch { ended = true; } }
    check(`${label}: on POSIX the process group it left is stopped`, ended);
  }
  try { process.kill(orphanPid); } catch { /* already gone */ }
  check(`${label}: a failing handler is a tool error`, json(await call(c, "fx_crash"))?.exitCode === 3);

  // A client that listed earlier keeps calling: every call rechecks current authority.
  const ok = async () => json(await call(c, "fx_echo"))?.request?.tool === "fx_echo";
  revokeTool("fx-tools", "fx_echo");
  check(`${label}: a cached call after the tool grant is revoked is refused`, await missing(c, "fx_echo") && !(await listed(c)).includes("fx_echo"));
  check(`${label}: revoking one tool leaves the pack's other tools`, json(await call(c, "fx_plain"))?.request?.tool === "fx_plain");
  grantTool("fx-tools", "fx_echo");
  check(`${label}: a fresh tool grant restores the tool`, await ok());
  revoke("fx-tools");
  check(`${label}: a tool that needs task.get is refused once that grant is revoked`, await missing(c, "fx_echo"));
  grant("fx-tools");
  check(`${label}: restoring task.get restores the tool`, await ok());
  const grantFile = readFileSync(join(ws, ".dodd", "pack-grants.json"), "utf8");
  writeFileSync(machine, "packOverrides:\n  fx-off: { enabled: false }\n  fx-tools: { enabled: false }\n");
  check(`${label}: a cached call after disable is refused`, await missing(c, "fx_echo"));
  writeFileSync(machine, "packOverrides:\n  fx-off: { enabled: false }\n");
  // Held with unchanged bytes: a second copy of the pack makes its identity uncertain.
  const twin = async () => json(await call(c, "fx_twin"))?.request?.tool === "fx_twin";
  check(`${label}: a granted pack is served before it is held`, await twin());
  const copy = join(ws, "packs", "fx-twin-copy");
  cpSync(packDir("fx-twin"), copy, { recursive: true });
  config([join(copy, "modules")]);
  check(`${label}: a cached call after the granted pack is held (bytes unchanged) is refused`, await missing(c, "fx_twin") && !(await listed(c)).includes("fx_twin"));
  config();
  rmSync(copy, { recursive: true, force: true });
  check(`${label}: the pack serves again once it is no longer held`, await twin());
  check(`${label}: turning the pack back on keeps its files and grant`, await ok() && readFileSync(join(ws, ".dodd", "pack-grants.json"), "utf8") === grantFile &&
    existsSync(join(packDir("fx-tools"), "tools", "handler.mjs")));
  const handler = join(packDir("fx-tools"), "tools", "handler.mjs");
  appendFileSync(handler, "// upgraded\n");
  check(`${label}: changed handler bytes void the grant`, await missing(c, "fx_echo"));
  writeFileSync(handler, HANDLER);
  check(`${label}: the granted bytes are accepted again`, await ok());
  const helper = join(packDir("fx-tools"), "tools", "helper.mjs");
  writeFileSync(helper, "export const helper = 2;\n");
  check(`${label}: a helper swapped beside the handler voids the grant`, await missing(c, "fx_echo"));
  writeFileSync(helper, "export const helper = 1;\n");
  check(`${label}: the granted helper is accepted again`, await ok());
  renameSync(packDir("fx-tools"), `${packDir("fx-tools")}-aside`);
  check(`${label}: a cached call after removal is refused`, await missing(c, "fx_echo"));
  renameSync(`${packDir("fx-tools")}-aside`, packDir("fx-tools"));
  check(`${label}: the reinstalled bytes match the grant`, await ok());
}

/** bin/mcp-bridge.mjs in front of the HTTP server, through a TLS front; null without openssl. */
async function realBridge(upstream: string, env: Record<string, string>): Promise<{ url: string; close: () => Promise<void> } | null> {
  const dir = mkdtempSync(join(tmpdir(), "dodd bridge tls "));
  const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
  const made = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1",
    "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { windowsHide: true, encoding: "utf8" });
  if (made.status !== 0) { rmSync(dir, { recursive: true, force: true }); return null; }
  const front = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers: Record<string, string> = {};
    for (const k of ["content-type", "accept", "mcp-protocol-version", "mcp-session-id"]) if (typeof req.headers[k] === "string") headers[k] = req.headers[k] as string;
    const r = await fetch(upstream, { method: req.method, headers, body: req.method === "POST" ? Buffer.concat(chunks) : undefined });
    res.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "application/json" });
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((ok) => front.listen(0, "127.0.0.1", ok));
  const port = await freePort();
  const child = spawn(process.execPath, [join(CORE, "services", "mcp", "bin", "mcp-bridge.mjs")], {
    env: { ...env, DODD_MCP_BRIDGE_URL: `https://127.0.0.1:${(front.address() as net.AddressInfo).port}/mcp`, DODD_MCP_BRIDGE_TOKEN: "fixture-local",
      DODD_MCP_BRIDGE_HEADERS: JSON.stringify({ Authorization: "Bearer fixture-upstream" }), DODD_MCP_BRIDGE_PORT: String(port), NODE_EXTRA_CA_CERTS: cert },
    stdio: ["ignore", "ignore", "pipe"], windowsHide: true,
  });
  const url = await new Promise<string>((ok, fail) => {
    let err = "";
    const timer = setTimeout(() => fail(new Error(`bridge did not start: ${err}`)), 30_000);
    child.stderr!.on("data", (d: Buffer) => {
      err += d;
      const m = /serving (http:\/\/127\.0\.0\.1:\d+\/mcp)/.exec(err);
      if (m) { clearTimeout(timer); ok(m[1]); }
    });
  });
  check("bridge: the real launcher serves through its fixture token", true);
  return { url, close: async () => { child.kill(); front.close(); rmSync(dir, { recursive: true, force: true }); } };
}

const cleanups: (() => Promise<unknown> | void)[] = [];
const fxStdio = createFixtureWorkspace();
const fxHttp = createFixtureWorkspace();
cleanups.push(() => rmSync(fxStdio.ws, { recursive: true, force: true }));
cleanups.push(() => rmSync(fxHttp.ws, { recursive: true, force: true }));
try {
  // Core alone: a workspace without packs lists exactly the core tools and still serves them.
  const bare = mkdtempSync(join(tmpdir(), "dodd core only "));
  mkdirSync(join(bare, "content"), { recursive: true });
  cleanups.push(() => rmSync(bare, { recursive: true, force: true }));
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await createDoddServer({ contentDir: join(bare, "content"), stateDir: join(bare, ".dodd") }).connect(st);
  const coreOnly = new Client({ name: "core-only", version: "0" });
  await coreOnly.connect(ct);
  const coreNames = await listed(coreOnly);
  check("core alone: tools list and core calls work without packs", coreNames.includes("task_list") && !coreNames.some((n) => n.startsWith("fx_")) &&
    json(await coreOnly.callTool({ name: "task_list", arguments: {} }))?.total === 0);
  await coreOnly.close();

  const runStdio = async () => {
    const stdio = new Client({ name: "pack-tools-stdio", version: "0" });
    await stdio.connect(new StdioClientTransport({ command: process.execPath, args: [LAUNCHER], cwd: tmpdir(), env: fxStdio.env, stderr: "pipe" }));
    cleanups.push(() => stdio.close());
    await exercise(stdio, fxStdio, "stdio", true);
  };

  const runHttpAndBridge = async () => {
    // The configured port is one this test holds: a launcher that ignored `--port 0` could not listen,
    // and the OS never hands out a port in use. Comparing with fixed port numbers would fail by chance.
    // Another program on the machine may look at a new listening port: hang up, or close() waits for its connection.
    const held = net.createServer((s) => { s.destroy(); });
    await new Promise<void>((ok, fail) => { held.once("error", fail); held.listen(0, "127.0.0.1", ok); });
    cleanups.push(() => new Promise<void>((ok) => { held.close(() => ok()); }));
    const heldPort = String((held.address() as net.AddressInfo).port);
    const startHttp = async (): Promise<string> => {
      const child = spawn(process.execPath, [LAUNCHER, "--http", "--host", "127.0.0.1", "--port", "0"], { env: { ...fxHttp.env, DODD_MCP_PORT: heldPort }, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
      cleanups.push(() => { child.kill(); });
      return new Promise<string>((ok, fail) => {
        let err = "";
        const timer = setTimeout(() => fail(new Error(`HTTP server did not start: ${err}`)), 30_000);
        child.stderr.on("data", (d: Buffer) => {
          err += d;
          const m = /at (http:\/\/127\.0\.0\.1:(\d+)\/mcp)/.exec(err);
          if (m) { clearTimeout(timer); ok(m[1]); }
        });
      });
    };
    // The OS may hand out the default port. Then a second server, started while the first one holds it, must get another.
    let url = await startHttp();
    if (Number(new URL(url).port) === DEFAULT_MCP_PORT) url = await startHttp();
    check("http: `--port 0` beats DODD_MCP_PORT and the default port", ![0, Number(heldPort), DEFAULT_MCP_PORT].includes(Number(new URL(url).port)), url);
    const httpClient = new Client({ name: "pack-tools-http", version: "0" });
    await httpClient.connect(new StreamableHTTPClientTransport(new URL(url)));
    cleanups.push(() => httpClient.close());
    await exercise(httpClient, fxHttp, "http", true);

    // The real bridge launcher (bin/mcp-bridge.mjs) forwards only to HTTPS: a TLS front with a
    // throwaway self-signed certificate stands in for the remote server. Without openssl, the
    // in-process proxy is used and the test says so.
    const bridge = (await realBridge(url, fxHttp.env)) ?? await (async () => {
      console.log("SKIP real bridge launcher: openssl is not available; using the in-process proxy");
      return startLoopbackProxy({
        port: 0, upstreamUrl: "https://mcp.fixture.test/mcp", localToken: "fixture-local", upstreamHeaders: { Authorization: "Bearer fixture-upstream" },
        fetchUpstream: (_u, init) => fetch(url, init),
      });
    })();
    cleanups.push(() => bridge.close());
    const bridged = new Client({ name: "pack-tools-bridge", version: "0" });
    await bridged.connect(new StreamableHTTPClientTransport(new URL(bridge.url), { requestInit: { headers: { Authorization: "Bearer fixture-local" } } }));
    cleanups.push(() => bridged.close());
    await exercise(bridged, fxHttp, "bridge", false);
    fxHttp.revokeTool("fx-tools", "fx_echo");
    check("bridge: a cached call after the tool grant is revoked is refused", await missing(bridged, "fx_echo"));
  };

  await Promise.all([runStdio(), runHttpAndBridge()]);
} catch (err) {
  check("pack tool transports ran to completion", false, String((err as Error)?.stack ?? err));
} finally {
  for (const c of cleanups.reverse()) await Promise.resolve(c()).catch(() => {});
}

console.log(`\n${pass}/${total} pack tool checks passed`);
process.exit(pass === total ? 0 : 1);
