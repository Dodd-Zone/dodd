import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startLoopbackProxy, validateBridgeConfig, type LoopbackOptions } from "./loopback.ts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const auth = { Authorization: "Bearer fixture-local" };
const config = { port: 0, upstreamUrl: "https://mcp.example.test/api/mcp", localToken: "fixture-local", upstreamHeaders: { Authorization: "Bearer fixture-upstream", "CF-Access-Client-Id": "fixture-id", "CF-Access-Client-Secret": "fixture-secret" } };
const invalidConfigs: Partial<LoopbackOptions>[] = [
  { localToken: "" }, { upstreamUrl: "http://example.test/mcp" },
  { upstreamUrl: "https://user:password@localhost/mcp" }, { upstreamUrl: "https://example.test/mcp#fragment" },
  { upstreamHeaders: {} }, { upstreamHeaders: { Host: "example.test" } },
  { upstreamHeaders: { Authorization: "Bearer value\r\ninjected: true" } },
];
for (const invalid of invalidConfigs) assert.throws(() => validateBridgeConfig({ ...config, ...invalid }));

let received: { headers: Record<string, unknown>; body: string; method?: string }[] = [];
let mode = "json";
let streamClosed: (() => void) | undefined;
const upstream = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  received.push({ headers: req.headers, body, method: req.method });
  if (mode === "sdk") {
    if (req.method === "GET") { res.writeHead(405); res.end(); return; }
    const message = body ? JSON.parse(body) : {};
    if (req.method === "DELETE" || message.id === undefined) { res.writeHead(202); res.end(); return; }
    const result = message.method === "initialize"
      ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1.0.0" } }
      : { tools: [] };
    res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "fixture-session" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result })); return;
  }
  if (mode === "redirect") { res.writeHead(302, { location: "https://login.example.test/" }); res.end(); return; }
  if (mode === "empty") { res.writeHead(202); res.end(); return; }
  if (mode === "stream" || mode === "quiet-stream") {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.flushHeaders();
    if (mode === "stream") res.write("id: event-1\ndata: {}\n\n");
    res.on("close", () => streamClosed?.()); return;
  }
  const payload = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } });
  res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "fixture-session", "set-cookie": "upstream-cookie=hidden", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
});
upstream.listen(0, "127.0.0.1");
await once(upstream, "listening");
const upstreamPort = (upstream.address() as { port: number }).port;
const proxy = await startLoopbackProxy({ ...config, fetchUpstream: (url, init) => {
  assert.equal(String(url), config.upstreamUrl);
  assert.equal(init?.redirect, "manual");
  return fetch(`http://127.0.0.1:${upstreamPort}/api/mcp`, init);
} });
try {
  assert.notEqual(new URL(proxy.url).port, "0");
  assert.equal((await fetch(proxy.url)).status, 401);
  assert.equal((await fetch(proxy.url.replace("/mcp", "/health"))).status, 401);
  assert.equal((await fetch(proxy.url, { headers: { ...auth, Origin: "https://untrusted.example" } })).status, 403);
  const badHost = await new Promise<number>((resolve, reject) => {
    request(proxy.url, { headers: { ...auth, Host: "untrusted.example" } }, (res) => { res.resume(); resolve(res.statusCode!); }).on("error", reject).end();
  });
  assert.equal(badHost, 403);
  assert.equal((await fetch(proxy.url, { method: "PUT", headers: auth })).status, 405);
  assert.equal((await fetch(proxy.url + "?url=https://untrusted.example", { headers: auth })).status, 404);
  assert.equal(received.length, 0);
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  const reply = await fetch(proxy.url, { method: "POST", headers: { ...auth, "content-type": "application/json", "mcp-session-id": "prior-session", "mcp-protocol-version": "2025-03-26", "last-event-id": "event-0", Cookie: "local=hidden", "CF-Access-Client-Secret": "untrusted" }, body });
  assert.equal(reply.status, 200);
  assert.deepEqual(await reply.json(), { jsonrpc: "2.0", id: 1, result: { tools: [] } });
  assert.equal(reply.headers.get("mcp-session-id"), "fixture-session");
  assert.equal(reply.headers.get("set-cookie"), null);
  assert.equal(reply.headers.get("cache-control"), "no-store");
  assert.equal(received[0].headers.authorization, "Bearer fixture-upstream");
  assert.equal(received[0].headers["cf-access-client-secret"], "fixture-secret");
  assert.equal(received[0].headers["cf-access-client-id"], "fixture-id");
  assert.equal(received[0].headers["mcp-session-id"], "prior-session");
  assert.equal(received[0].headers["mcp-protocol-version"], "2025-03-26");
  assert.equal(received[0].headers["last-event-id"], "event-0");
  assert.equal(received[0].headers.cookie, undefined);
  assert.equal(received[0].body, body);
  mode = "empty";
  assert.equal((await fetch(proxy.url, { method: "POST", headers: auth, body: '{"jsonrpc":"2.0","method":"notifications/initialized"}' })).status, 202);
  assert.equal((await fetch(proxy.url, { method: "DELETE", headers: auth })).status, 202);
  assert.equal(received.at(-1)?.method, "DELETE");
  mode = "redirect";
  assert.equal((await fetch(proxy.url, { headers: auth })).status, 502);
  const count = received.length;
  assert.equal((await fetch(proxy.url, { method: "POST", headers: auth, body: "x".repeat(1024 * 1024 + 1) })).status, 413);
  assert.equal(received.length, count);
  mode = "stream";
  const closed = new Promise<void>((resolve) => { streamClosed = resolve; });
  const stream = await fetch(proxy.url, { headers: auth });
  const reader = stream.body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /event-1/);
  await reader.cancel();
  await Promise.race([closed, new Promise((_, reject) => setTimeout(() => reject(new Error("upstream stream was not cancelled")), 3000).unref())]);
  mode = "quiet-stream";
  const quiet = await fetch(proxy.url, { headers: auth, signal: AbortSignal.timeout(1500) });
  assert.equal(quiet.status, 200, "quiet SSE headers must arrive before its first event");
  await quiet.body!.cancel();
  mode = "sdk";
  const transport = new StreamableHTTPClientTransport(new URL(proxy.url), { requestInit: { headers: auth } });
  const client = new Client({ name: "bridge-test", version: "1.0.0" });
  try {
    await client.connect(transport);
    assert.deepEqual(await client.listTools(), { tools: [] });
    assert.equal(transport.sessionId, "fixture-session");
    await transport.terminateSession();
  } finally { await client.close(); }
} finally {
  await proxy.close();
  await proxy.close();
  upstream.closeAllConnections();
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
}
const bridgeScript = fileURLToPath(new URL("../bin/mcp-bridge.mjs", import.meta.url));
const bridgeEnv = {
  ...process.env, DODD_MCP_PORT: " ", DODD_MCP_BRIDGE_PORT: "38475",
  DODD_MCP_BRIDGE_URL: config.upstreamUrl, DODD_MCP_BRIDGE_TOKEN: config.localToken,
  DODD_MCP_BRIDGE_HEADERS: JSON.stringify(config.upstreamHeaders),
};
// Prove the standalone CLI rejects the collision before attempting to bind,
// even on a machine where the default built-in port is already in use.
const listenGuard = "import { Server } from 'node:net'; Server.prototype.listen = () => { console.error('listen attempted'); throw new Error(); }";
const collision = spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(listenGuard)}`, bridgeScript], {
  env: { ...bridgeEnv, DODD_MCP_BRIDGE_PORT: "38474" }, timeout: 6000, encoding: "utf8", windowsHide: true,
});
assert.equal(collision.status, 2);
assert.match(collision.stderr, /startup failed/);
assert.doesNotMatch(collision.stderr, /listen attempted/);
// The actual launcher must reject malformed credentials without echoing them.
const badChild = spawn(process.execPath, [bridgeScript], {
  env: { ...bridgeEnv, DODD_MCP_BRIDGE_HEADERS: "secret-marker-invalid-json" },
  stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
});
let output = "";
badChild.stderr.on("data", (data) => { output += data; });
assert.equal((await once(badChild, "close"))[0], 2);
assert.doesNotMatch(output, /secret-marker/);
const deadParent = spawn(process.execPath, ["--version"], { stdio: "ignore", windowsHide: true });
const deadPid = deadParent.pid!;
await once(deadParent, "close");
const reservation = createServer();
await new Promise<void>((resolve) => reservation.listen(0, "127.0.0.1", resolve));
const childPort = (reservation.address() as { port: number }).port;
await new Promise<void>((resolve) => reservation.close(() => resolve()));
const orphan = spawn(process.execPath, [bridgeScript], {
  env: { ...bridgeEnv, DODD_MCP_BRIDGE_PORT: String(childPort), DODD_MCP_BRIDGE_PARENT_PID: String(deadPid) },
  stdio: ["ignore", "ignore", "pipe"], windowsHide: true,
});
let orphanOutput = "";
orphan.stderr.on("data", (data) => { orphanOutput += data; });
const orphanDeadline = setTimeout(() => orphan.kill(), 6000);
try {
  const [code] = await once(orphan, "close");
  assert.equal(code, 0, "launcher must exit naturally when its parent disappears");
  assert.match(orphanOutput, /serving http:\/\/127\.0\.0\.1:/);
} finally { clearTimeout(orphanDeadline); orphan.kill(); }
console.log("mcp bridge selftest: authenticated forwarding, session headers, streams, cancellation, rejection and launcher redaction passed");
