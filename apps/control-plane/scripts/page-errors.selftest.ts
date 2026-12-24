// @selftest react-server
// Self-test: what a feedback report's "Technical details" are made of (lib/page-errors.ts, lib/data/feedback-context.ts).
// They never hold a token, a folder, a person's name or the name of a task or project (acceptance S06), and each
// of these is tried here. Also: the list of routes is the one under app/api.
// Run: node --import tsx --conditions=react-server scripts/page-errors.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { apiAddress, forgetErrors, installPageErrors, KEPT, recentErrors, recordError, recordRequest, ROUTES } from "@/lib/page-errors";
import { detailsText } from "@/lib/feedback-draft";
import { packNames, systemName } from "@/lib/data/feedback-context";

const ORIGIN = "http://127.0.0.1:38472";
const at = new Date(2030, 0, 2, 14, 2);
// Put together here: written out, a made-up token or folder reads like a real one to a scan of this repository.
const TOKEN = ["ghp", "0123456789abcdefghij0123456789abcdef"].join("_");
const SECRETS = [TOKEN, ["C:", "Users", "Robin", "work"].join("\\"), ["", "home", "robin", "work"].join("/"), "Robin", "ATLAS", "ATLAS-142", "Retry the payouts", "acme-billing", "session-9f2c"];

// An address is written as its route, so the list of routes is the whole of app/api.
const api = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "api");
const routes = fs.readdirSync(api, { recursive: true, encoding: "utf8" })
  .map((file) => file.split(path.sep).join("/"))
  .filter((file) => /\/route\.[jt]sx?$/.test(file))
  .map((file) => file.slice(0, file.lastIndexOf("/")));
const missing = routes.filter((route) => !ROUTES.includes(route));
const extra = ROUTES.filter((route, i) => !routes.includes(route) || ROUTES.indexOf(route) !== i);
assert.ok(!missing.length && !extra.length, `ROUTES (lib/page-errors.ts) is not what app/api holds. Missing: ${missing.join(", ") || "none"}. Too many: ${extra.join(", ") || "none"}.`);
assert.deepEqual(ROUTES, [...ROUTES].sort(), "ROUTES is not in sorted order");
// One route a line in the source too, so the form stays.
const source = fs.readFileSync(path.join(api, "..", "..", "lib", "page-errors.ts"), "utf8").split(/\r?\n/);
const from = source.indexOf("export const ROUTES: readonly string[] = [") + 1;
assert.deepEqual(source.slice(from, source.indexOf("];", from)), ROUTES.map((route) => `  "${route}",`), "ROUTES is not written one route a line");

assert.equal(apiAddress("/api/tasks/ATLAS-142?q=Robin", ORIGIN), "/api/tasks/:id");
assert.equal(apiAddress("/api/projects/acme-billing/assets/logo", ORIGIN), "/api/projects/:id/assets/logo");
// A project or task named like a fixed word is still a name.
assert.equal(apiAddress("/api/projects/review", ORIGIN), "/api/projects/:id");
assert.equal(apiAddress("/api/projects/search/feeds", ORIGIN), "/api/projects/:id/feeds");
assert.equal(apiAddress("/api/tasks/settings", ORIGIN), "/api/tasks/settings", "a fixed route goes first");
assert.equal(apiAddress("/api/acme-billing/logo", ORIGIN), "/api/:id", "no route: no word of it");
assert.equal(apiAddress(`${ORIGIN}/api/feedback`, ORIGIN), "/api/feedback");
assert.equal(apiAddress("https://example.com/api/tasks", ORIGIN), null, "another site");
assert.equal(apiAddress("/tasks?task=ATLAS-142", ORIGIN), null, "a page is no request to the API");
assert.equal(apiAddress("http://[", ORIGIN), null);

forgetErrors();
for (const secret of SECRETS) {
  recordError(new TypeError(`cannot read ${secret}`), at);
  recordError(Object.assign(new Error(secret), { name: secret }), at);
  recordError(secret, at);
  recordRequest("GET", `/api/tasks/${encodeURIComponent(secret)}?token=${TOKEN}`, 500, ORIGIN, at);
  recordRequest(secret, `/api/sessions/${encodeURIComponent(secret)}`, "no answer", ORIGIN, at);
  const text = recentErrors().join("\n");
  for (const other of SECRETS) assert.ok(!text.toLowerCase().includes(other.toLowerCase()), `the errors hold "${other}"`);
}
assert.equal(recentErrors().length, KEPT, "only the last ones are kept");
forgetErrors();
recordRequest("get", "/api/tasks", 500, ORIGIN, at);
recordError(new RangeError("x"), at);
assert.deepEqual(recentErrors(), ["14:02 GET /api/tasks 500", "14:02 RangeError"]);

// The whole text, from what the server and the page give.
assert.deepEqual(packNames(["github", "acme-billing", "widget"], new Set(["core", "github", "widget"])), ["github", "widget", "1 private pack"]);
assert.deepEqual(packNames(["acme", "robin"], new Set(["core"])), ["2 private packs"]);
assert.equal(systemName("win32", "10.0.26100", "26.1.0"), "Windows 11, Node 26");
assert.equal(systemName("win32", "10.0.19045", "24.0.0"), "Windows 10, Node 24");
assert.equal(systemName("linux", "6.8.0-robin-desktop", "26.0.0"), "Linux, Node 26");
const text = detailsText({ dodd: "0.66.0", system: "Windows 11, Node 26", packs: ["github", "1 private pack"] }, "Tasks", recentErrors());
assert.deepEqual(JSON.parse(text), { dodd: "0.66.0", system: "Windows 11, Node 26", page: "Tasks", packs: ["github", "1 private pack"], errors: recentErrors() });
assert.equal(detailsText(null, null, []), '{\n  "dodd": "unknown",\n  "system": "unknown",\n  "packs": "unknown",\n  "errors": []\n}');

async function watching() {
  // Watching changes nothing: the caller gets the same answer and the same failure, and only a failure is noted.
  forgetErrors();
  const listeners: Record<string, (e: unknown) => void> = {};
  const answers: Record<string, () => Promise<Response>> = {
    "/api/tasks": async () => new Response("{}", { status: 200 }),
    "/api/inbox": async () => new Response("{}", { status: 503 }),
    "/api/missions/events": async () => { throw new TypeError("offline"); },
    "/api/search": async () => { throw new DOMException("given up", "AbortError"); },
  };
  Object.assign(globalThis, { window: { location: { origin: ORIGIN }, addEventListener: (name: string, run: (e: unknown) => void) => { listeners[name] = run; }, fetch: (url: string) => answers[url]!() } });
  installPageErrors();
  installPageErrors();
  const call = (globalThis as unknown as { window: { fetch: typeof fetch } }).window.fetch;
  assert.equal((await call("/api/tasks")).status, 200);
  assert.equal((await call("/api/inbox", { method: "post" })).status, 503);
  await assert.rejects(call("/api/missions/events"), /offline/);
  await assert.rejects(call("/api/search"), /given up/);
  listeners.error!({ error: new SyntaxError("in Robin's file") });
  listeners.unhandledrejection!({ reason: "ATLAS" });
  assert.deepEqual(recentErrors().map((line) => line.slice(6)), ["POST /api/inbox 503", "GET /api/missions/events no answer", "SyntaxError", "Error"]);
}

watching().then(() => console.log("page-errors selftest: ok"), (e) => { console.error(e); process.exit(1); });
