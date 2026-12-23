// Who the activity log names for a tool call, over both transports: the launcher over stdio, as Claude
// Code runs it, and the shared HTTP server. The feed reads each as an agent's, never as the owner's.
//   node --import tsx src/activity-actor.selftest.ts      (from services/mcp)

import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { enterRequest, feedLogRows } from "@dodd/tasks";
import { startHttpMcpServer } from "./http.ts";

const LAUNCHER = resolve(dirname(fileURLToPath(import.meta.url)), "..", "bin", "dodd-mcp.mjs");
const ws = mkdtempSync(join(tmpdir(), "dodd-mcp-actor-"));
const contentDir = join(ws, "content"), stateDir = join(ws, ".dodd");
writeFileSync(join(ws, "dodd.config.yaml"), "instance:\n  name: fixture\n");
mkdirSync(join(contentDir, "tasks"), { recursive: true });

const env: Record<string, string> = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
env.DODD_HOME = ws;
delete env.DODD_ACTOR;
delete process.env.DODD_ACTOR;

let srv: Awaited<ReturnType<typeof startHttpMcpServer>> | null = null;
const clients: Client[] = [];
const create = async (transport: StdioClientTransport | StreamableHTTPClientTransport, title: string) => {
  const client = new Client({ name: "actor-selftest", version: "0" });
  await client.connect(transport);
  clients.push(client);
  await client.callTool({ name: "task_create", arguments: { title } });
};

try {
  await create(new StdioClientTransport({ command: process.execPath, args: [LAUNCHER], cwd: tmpdir(), env, stderr: "pipe" }), "Over stdio");
  srv = await startHttpMcpServer({ contentDir, stateDir }, { host: "127.0.0.1", port: 0 });
  // As in a dashboard that hosts the server: the request isn't the dashboard page's own.
  enterRequest(false);
  await create(new StreamableHTTPClientTransport(new URL(srv.url)), "Over HTTP");
  await create(new StreamableHTTPClientTransport(new URL(`${srv.url}?actor=reviewer`)), "Over HTTP by name");

  const dir = join(stateDir, "activity");
  const rows = feedLogRows(readdirSync(dir).map((f) => readFileSync(join(dir, f), "utf8")).join(""));
  assert.deepEqual(
    rows.map((r) => [r.title.replace(/^\S+ /, ""), r.who, r.whoLabel]).sort(),
    [["Over HTTP by name", "agent", "reviewer"], ["Over HTTP", "agent", "Claude Code"], ["Over stdio", "agent", "Claude Code"]],
  );
  console.log("[activity-actor selftest] OK   a tool call over stdio and over HTTP is an agent's, whatever name it gives");
} finally {
  for (const client of clients) await client.close().catch(() => {});
  await srv?.close();
  try {
    rmSync(ws, { recursive: true, force: true });
  } catch {
    /* a handle on Windows; the temp folder is left */
  }
}
