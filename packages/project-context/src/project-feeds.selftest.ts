// Feeds, widgets and triggers (gh-contract 4.8, tests F1-F3) against a disposable
// loopback server on an ephemeral port. A feed caches only a good JSON answer; of a
// failure only the reason is kept, never a value; a removed entry is revoked with no
// value; a header secret reaches the server and nothing else.
//
//   node --import tsx src/project-feeds.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { httpProviders, parseProvider, readFeed, readWidget, refreshFeed, sendTrigger, providerFor, destinationOf } from "./project-feeds.ts";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-project-feeds-")));
const SECRET = "fixture-secret-7f3a91";
process.env.DODD_FIXTURE_FEED_TOKEN = SECRET;
const put = (relative: string, text: string) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const seen: { url: string; auth?: string; body?: string }[] = [];
let okBody = JSON.stringify({ value: 64250.5, unit: "USD", status: "ok", updatedAt: "2026-12-14T08:00:00Z" });
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => {
    seen.push({ url: req.url ?? "", auth: req.headers.authorization, body });
    const json = (status: number, text: string) => { res.writeHead(status, { "content-type": "application/json" }); res.end(text); };
    switch ((req.url ?? "").split("?")[0]) {
      case "/ok": return json(200, okBody);
      case "/redirect": res.writeHead(302, { location: "/ok" }); return res.end();
      case "/big": return json(200, JSON.stringify({ value: "x".repeat(300 * 1024) }));
      case "/slow": return setTimeout(() => json(200, okBody), 1500);
      case "/text": res.writeHead(200, { "content-type": "text/plain" }); return res.end("not json");
      case "/fail": return json(500, "{}");
      case "/hook": return json(202, JSON.stringify({ echoed: SECRET }));
      default: return json(404, "{}");
    }
  });
});
let passed = 0;
const check = async (name: string, run: () => unknown) => { await run(); passed++; console.log(`ok ${passed}: ${name}`); };

try {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const feed = (url: string, extra: Record<string, unknown> = {}) => ({ kind: "feed", url: `${base}${url}`, projects: ["ATLAS"], allowLoopback: true, timeoutMs: 500, ...extra });
  const machine = (http: Record<string, unknown>) => put(".dodd/machine.yaml", JSON.stringify({ version: 1, providers: { http } }));
  put("content/projects/atlas/project.yaml", "version: 1\nkey: ATLAS\nname: Atlas\n");
  put("content/projects/orbit/project.yaml", "version: 1\nkey: ORBIT\nname: Orbit\n");
  const cacheOf = (project: string, name: string) => path.join(root, ".dodd", "cache", "project-feeds", project, `${name}.json`);

  await check("a provider entry is refused whole: plain http off loopback, loopback without allowLoopback, unknown keys, no effect on a trigger", () => {
    for (const [raw, problem] of [
      [{ kind: "feed", url: "http://example.test/p.json", projects: ["ATLAS"], allowLoopback: true }, "http-not-allowed"],
      [{ kind: "feed", url: `${base}/ok`, projects: ["ATLAS"] }, "http-not-allowed"],
      [{ kind: "feed", url: "ftp://example.test/p", projects: ["ATLAS"] }, "bad-url"],
      // A URL with credentials in it (built so the leak scan does not read it as an address).
      [{ kind: "feed", url: `https://fixture:${"x"}@example.test/p`, projects: ["ATLAS"] }, "bad-url"],
      [{ kind: "feed", url: "https://example.test/p", projects: ["ATLAS"], script: "x" }, "unknown-key"],
      [{ kind: "feed", url: "https://example.test/p", projects: ["ATLAS"], timeoutMs: 60_000 }, "bad-timeout"],
      [{ kind: "trigger", url: "https://example.test/h", projects: ["ATLAS"] }, "effect-required"],
      [{ kind: "trigger", url: "https://example.test/h", projects: ["ATLAS"], effect: "x", headers: { Authorization: "literal" } }, "bad-headers"],
    ] as const) assert.equal((parseProvider("x", raw) as { problem?: string }).problem, problem, JSON.stringify(raw));
    assert.ok(!("problem" in parseProvider("btc", { kind: "feed", url: "https://example.test/p.json", projects: ["ATLAS"] })));
  });

  await check("F1 a good feed is fetched once, cached for refreshSec, and read from the cache", async () => {
    machine({ btc: feed("/ok", { headers: { Authorization: { env: "DODD_FIXTURE_FEED_TOKEN" } } }) });
    assert.deepEqual(readFeed(root, "ATLAS", "btc"), { state: "pending" });
    const first = await refreshFeed(root, "ATLAS", "btc");
    assert.equal(first.state, "ok");
    const calls = seen.length;
    assert.equal((await refreshFeed(root, "ATLAS", "btc")).state, "ok");
    assert.equal(seen.length, calls, "the second read came from the cache");
    assert.deepEqual(readFeed(root, "ATLAS", "btc"), first);
    assert.equal(seen.at(-1)!.auth, SECRET, "the header reached the server");
  });

  await check("F1 redirect, oversized, slow, non-JSON and failing answers are errors that keep only their reason, not an older value", async () => {
    for (const [url, reason] of [["/redirect", "redirect"], ["/big", "too-large"], ["/slow", "timeout"], ["/text", "not-json"], ["/fail", "http-500"]] as const) {
      machine({ btc: feed("/ok") });
      assert.equal((await refreshFeed(root, "ATLAS", "btc", { force: true })).state, "ok");
      machine({ btc: feed(url) });
      const state = await refreshFeed(root, "ATLAS", "btc", { force: true });
      assert.deepEqual(state, { state: "error", reason }, url);
      assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(cacheOf("ATLAS", "btc"), "utf8"))).sort(), ["error", "url"], `${url}: no value is kept`);
      assert.deepEqual(readFeed(root, "ATLAS", "btc"), state, `${url}: a later reading still knows`);
    }
    machine({ btc: feed("/ok", { headers: { Authorization: { env: "DODD_FIXTURE_UNSET_VARIABLE" } } }) });
    assert.deepEqual(await refreshFeed(root, "ATLAS", "btc", { force: true }), { state: "error", reason: "credential-missing" });
    assert.deepEqual(readFeed(root, "ATLAS", "btc"), { state: "error", reason: "credential-missing" });
    // Named by an entry that was added after the start: this Dodd kept the variable back and says what helps.
    process.env.DODD_WITHHELD_NAMES = "OTHER_TOKEN,DODD_FIXTURE_UNSET_VARIABLE";
    try {
      assert.deepEqual(await refreshFeed(root, "ATLAS", "btc", { force: true }), { state: "error", reason: "restart-dodd-for-credential" });
    } finally { delete process.env.DODD_WITHHELD_NAMES; }
    // It belongs to the address that failed, holds nobody back from asking again, and goes with the next good answer.
    machine({ btc: feed("/ok?v=3") });
    assert.deepEqual(readFeed(root, "ATLAS", "btc"), { state: "pending" });
    machine({ btc: feed("/fail") });
    assert.equal((await refreshFeed(root, "ATLAS", "btc")).state, "error");
    const asked = seen.length;
    assert.equal((await refreshFeed(root, "ATLAS", "btc")).state, "error");
    assert.equal(seen.length, asked + 1, "a failed fetch is not kept for refreshSec");
    machine({ btc: feed("/ok") });
    assert.equal((await refreshFeed(root, "ATLAS", "btc")).state, "ok");
    assert.equal(readFeed(root, "ATLAS", "btc").state, "ok");
  });

  await check("F2 a feed scoped to ATLAS is revoked for ORBIT; removing the entry or the project revokes at once with no cached value", async () => {
    machine({ btc: feed("/ok") });
    assert.equal((await refreshFeed(root, "ATLAS", "btc", { force: true })).state, "ok");
    assert.deepEqual(readFeed(root, "ORBIT", "btc"), { state: "revoked" });
    assert.deepEqual(await refreshFeed(root, "ORBIT", "btc"), { state: "revoked" });
    assert(!fs.existsSync(cacheOf("ORBIT", "btc")));
    machine({ btc: feed("/ok", { projects: ["ORBIT"] }) });
    assert.deepEqual(readFeed(root, "ATLAS", "btc"), { state: "revoked" }, "the project was removed from the entry");
    machine({});
    assert.deepEqual(readFeed(root, "ATLAS", "btc"), { state: "revoked" }, "the entry was removed");
    assert(!fs.existsSync(cacheOf("ATLAS", "btc")), "reading a revoked feed deletes its value");
    // A widget's feed name is text from project.yaml: a path in it reaches no file.
    const victim = path.join(root, ".dodd", "cache", "victim.json");
    fs.writeFileSync(victim, "{}");
    assert.equal(path.resolve(path.dirname(cacheOf("ATLAS", "x")), "../../victim.json"), victim);
    for (const name of ["../../victim", "..\\..\\victim"]) {
      assert.deepEqual(readFeed(root, "ATLAS", name), { state: "revoked" });
      assert.deepEqual(await refreshFeed(root, "ATLAS", name, { force: true }), { state: "revoked" });
      assert(fs.existsSync(victim), `${name}: a file outside the project's cache folder is never deleted`);
    }
    // Adding the entry back never serves the value from before the revocation.
    machine({ btc: feed("/ok") });
    assert.deepEqual(readFeed(root, "ATLAS", "btc"), { state: "pending" });
    machine({});
    assert.deepEqual(await refreshFeed(root, "ATLAS", "btc"), { state: "revoked" });
    assert(!fs.existsSync(cacheOf("ATLAS", "btc")), "the cached value is gone");
    // A changed URL never serves the old URL's value.
    machine({ btc: feed("/ok") });
    assert.equal((await refreshFeed(root, "ATLAS", "btc", { force: true })).state, "ok");
    machine({ btc: feed("/ok?v=2") });
    assert.deepEqual(readFeed(root, "ATLAS", "btc"), { state: "pending" });
  });

  await check("widgets: a project file, a feed, an invalid value, a missing file and a linked _local folder", async () => {
    machine({ btc: feed("/ok") });
    await refreshFeed(root, "ATLAS", "btc", { force: true });
    const value = { value: 12, label: "Open tasks", status: "warn", updatedAt: "2026-12-14T08:00:00Z" };
    put("content/projects/atlas/_local/widgets/open.json", JSON.stringify(value));
    put("content/projects/atlas/_local/widgets/bad.json", JSON.stringify({ value: { nested: true }, updatedAt: "2026-12-14T08:00:00Z" }));
    assert.deepEqual(readWidget(root, "ATLAS", { id: "open", label: "Open", source: { file: "open.json" } }), { state: "ok", value });
    assert.equal(readWidget(root, "ATLAS", { id: "btc", label: "BTC", source: { feed: "btc" } }).state, "ok");
    assert.deepEqual(readWidget(root, "ATLAS", { id: "bad", label: "Bad", source: { file: "bad.json" } }), { state: "invalid", reason: "bad-value" });
    assert.deepEqual(readWidget(root, "ATLAS", { id: "none", label: "None", source: { file: "none.json" } }), { state: "missing" });
    assert.deepEqual(readWidget(root, "ATLAS", { id: "open", label: "Open", source: { file: "../open.json" } }), { state: "invalid", reason: "bad-source" });
    assert.deepEqual(readWidget(root, "ORBIT", { id: "btc", label: "BTC", source: { feed: "btc" } }), { state: "revoked" });
    // A _local folder that is a link to another project's data is refused.
    put("content/projects/orbit/elsewhere/widgets/open.json", JSON.stringify(value));
    fs.symlinkSync(path.join(root, "content/projects/orbit/elsewhere"), path.join(root, "content/projects/orbit/_local"), process.platform === "win32" ? "junction" : "dir");
    assert.deepEqual(readWidget(root, "ORBIT", { id: "open", label: "Open", source: { file: "open.json" } }), { state: "invalid", reason: "linked" });
  });

  await check("F3 a trigger posts its body with the header secret, and the secret is in no result, cache or provider listing", async () => {
    machine({ deploy: { kind: "trigger", url: `${base}/hook?token=query-secret`, projects: ["ATLAS"], allowLoopback: true, effect: "Starts the staging deploy", headers: { Authorization: { env: "DODD_FIXTURE_FEED_TOKEN" } } } });
    const provider = providerFor(root, "ATLAS", "trigger", "deploy")!;
    assert.equal(destinationOf(provider), `${base}/hook`, "the dialog shows origin and path, never the query");
    const result = await sendTrigger(provider, { project: "ATLAS", trigger: "deploy", input: { ref: "main" } });
    assert.deepEqual(result, { ok: true, status: 202 }, "the answer's body is not read");
    assert.equal(seen.at(-1)!.auth, SECRET);
    assert.deepEqual(JSON.parse(seen.at(-1)!.body!), { project: "ATLAS", trigger: "deploy", input: { ref: "main" } });
    assert.deepEqual(await sendTrigger(provider, { project: "ATLAS", trigger: "deploy", input: { blob: "x".repeat(17 * 1024) } }), { ok: false, status: null, reason: "too-large" });
    const everything = JSON.stringify([result, httpProviders(root).providers.get("deploy"), provider.headers]);
    assert(!everything.includes(SECRET));
    const cache = path.join(root, ".dodd", "cache");
    const cached = fs.existsSync(cache) ? fs.readdirSync(cache, { recursive: true }).map(String).filter((f) => f.endsWith(".json")).map((f) => fs.readFileSync(path.join(cache, f), "utf8")).join("\n") : "";
    assert(!cached.includes(SECRET));
  });

  console.log(`Project feed checks passed (${passed}).`);
} finally {
  server.close();
  const link = path.join(root, "content/projects/orbit/_local");
  try { if (process.platform === "win32") fs.rmdirSync(link); else fs.unlinkSync(link); } catch { /* not created */ }
  fs.rmSync(root, { recursive: true, force: true });
}
