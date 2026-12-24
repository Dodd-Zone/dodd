// What the lists need of each document stays across starts (lib/data/kept.ts), in the built dashboard:
// the startup code reads ahead and writes the file, and the next start lists what is on disk now.
// scripts/kept-documents.selftest.ts holds the cases; this one is that the build does it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, freePort, nextBin, stopTree, waitForHealth } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { eventually } from "../lib/page.mjs";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

let tmp;
let workspace;
let port;
let server;
let log = "";

const note = (name, title) => {
  const file = path.join(workspace, "content", "vault", "learnings", name, "README.md");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `---\ntitle: ${title}\n---\n\n# ${title}\n\nA made-up note.\n`);
};

async function start() {
  server = spawn(process.execPath, [nextBin(APP), "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: APP,
    env: dashboardEnv({ home: workspace, dist: ".next-e2e", extra: { DODD_WIDGET: "0", DODD_MCP_BRIDGE: "0" } }),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  for (const stream of [server.stdout, server.stderr]) stream.on("data", (d) => (log += d));
  await waitForHealth(`http://127.0.0.1:${port}`, () => log);
}

async function stop() {
  if (!server) return;
  const gone = server.exitCode !== null ? null : new Promise((resolve) => server.once("exit", resolve));
  stopTree(server);
  await gone;
  server = undefined;
}

const titles = async () => {
  const res = await fetch(`http://127.0.0.1:${port}/api/items`);
  assert.equal(res.status, 200);
  const body = await res.json();
  return body.items.map((item) => item.title).sort();
};

before(async () => {
  tmp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "dodd-kept-documents-"));
  workspace = path.join(tmp, "workspace");
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), "moduleRoots: []\n");
  note("stays", "Stays as it is");
  note("changes", "Before the change");
  // A file changed less than 2 seconds before it was read is not kept.
  await new Promise((resolve) => setTimeout(resolve, 2100));
  port = await freePort();
});

after(async () => {
  await stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test("a start writes what it read, and the next one shows what is on disk", async () => {
  const kept = () => path.join(workspace, ".dodd", "cache", "kept", `documents-${port}.json`);
  await start();
  await eventually(() => {
    const text = fs.readFileSync(kept(), "utf8");
    assert.ok(text.includes("Stays as it is") && text.includes("Before the change"), "both notes are kept");
  }, { timeout: 30_000 });
  assert.ok((await titles()).includes("Before the change"));
  await stop();

  note("changes", "After the change");
  await start();
  const now = await titles();
  assert.ok(now.includes("After the change") && now.includes("Stays as it is") && !now.includes("Before the change"), now.join(", "));
  assert.ok(!/are not kept across starts|could not be kept|reading ahead stopped/.test(log), log.slice(-2000));
});
