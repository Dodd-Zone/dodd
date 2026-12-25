// @selftest react-server
// Self-test: what the Jobs page reads of the schedules that other tools keep (lib/pages/outside.ts), over made-up homes of the three tools.
//   - their rows come after Dodd's own jobs, tool by tool, and reading writes nothing;
//   - a damaged entry or store names its tool, and the rest stays; a tool with nothing is no group and no alert;
//   - the panel's reading says the same as the row, and tells gone from "can't be read".
// How each store is read is scripts/outside-schedules.selftest.ts. Run: node --conditions=react-server --import tsx scripts/jobs-outside-read.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
// @ts-expect-error -- the fixture is plain JavaScript, shared with the browser tests
import { damage, forget, mend, ODD, outsideEnv, writeOutside, writeT3 } from "../e2e/fixtures/outside.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-jobs-outside-")));
const ws = path.join(root, "ws");
const dir = path.join(root, "tools");
Object.assign(process.env, { DODD_HOME: ws, DODD_SCHEDULER: "0", TZ: "Asia/Yerevan", ...outsideEnv(dir) });
delete process.env.DODD_SESSION_SOURCE;
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

/** Every file of the tools, with its content and its time. */
const files = () => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const f = path.join(e.parentPath, e.name); return [f, fs.readFileSync(f, "base64"), fs.statSync(f).mtimeMs]; });

test("the schedules of other tools on the Jobs page", async () => {
  // @ts-expect-error -- the fixture is plain JavaScript, shared with the browser tests
  const { writeJobs, writeRuns, configFile } = await import("../e2e/fixtures/jobs.mjs");
  writeJobs(ws);
  writeRuns(ws);
  const { loadJobsPage } = await import("../lib/pages/jobs");
  const { getJobsService } = await import("../lib/jobs");
  const { isOutside } = await import("../lib/outside-rows");
  const { GET } = await import("../app/api/jobs/record/route");
  after(() => {
    getJobsService().close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const ids = (view: Awaited<ReturnType<typeof loadJobsPage>>) => view.rows.filter(isOutside).map((r) => r.id);
  const unread = async () => { const view = await loadJobsPage(); return [ids(view).length, view.unread.map((u) => u.tool), view.partial, view.rows.filter((r) => !isOutside(r)).length]; };
  const one = async (id: string) => (await (await GET(new Request(`http://localhost/api/jobs/record?id=${encodeURIComponent(id)}`))).json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

  assert.deepEqual(await unread(), [0, [], [], 18], "none of the tools has one");

  writeOutside(dir);
  const before = files();
  const view = await loadJobsPage();
  assert.deepEqual(view.unread, []);
  assert.deepEqual(view.rows.slice(18).map((r) => isOutside(r) && [r.tool, r.id, r.name, r.words, r.on, r.editIn]), [
    ["claude-code", "claude-code:morning-brief", "Morning brief", "Daily at 07:00", true, "Edit in Claude Code"],
    ["claude-code", "claude-code:weekly-tidy", "Weekly tidy", "Weekdays at 09:30", false, "Edit in Claude Code"],
    ["codex", "codex:log-watch", "Log watch", "Every 30 minutes", false, "Edit in Codex"],
    ["codex", "codex:nightly", "Nightly triage", "Mondays at 09:05", true, "Edit in Codex"],
    ["t3", "t3:dependency-check", "Dependency check", "Mondays at 02:00", true, "Edit in T3 Code"],
    ["t3", "t3:watch-tests", "Watch the tests", "Every 15 minutes", false, "Edit in T3 Code"],
  ]);
  assert.ok(!JSON.stringify(view.rows.slice(18)).includes("Then stop"), "of a prompt only its first line");

  // The panel: the same as the row, one that was never there, and a job of Dodd as before.
  for (const row of view.rows.slice(18)) {
    const { partial, counts, asOf, ...panel } = await one(row.id);
    assert.deepEqual([panel, partial, counts, Date.parse(asOf) > 0], [row, [], {}, true], row.id);
  }
  assert.deepEqual([(await one("codex:never-there")).missing, (await one("content-review")).name], [true, "content-review"]);
  assert.deepEqual(files(), before, "nothing is written");

  // One damaged entry among good ones.
  writeT3(dir, [["good", "Still good", "Go on.", 1, { type: "interval", everyMs: 3_600_000 }, 30], ODD]);
  const odd = await loadJobsPage();
  assert.deepEqual([ids(odd).filter((id) => id.startsWith("t3:")), odd.unread], [["t3:good"], [{ tool: "t3", reason: "A schedule of T3 Code isn't in a form Dodd knows." }]]);
  assert.deepEqual([(await one("t3:good")).name, (await one("t3:good")).partial], ["Still good", []], "the reason is not about this one");

  // Only a prompt can't be read: nothing is missing, so one that isn't there is gone.
  writeT3(dir, [["good", "Still good", new Uint8Array([1]), 1, { type: "interval", everyMs: 3_600_000 }, 30]]);
  const blind = await loadJobsPage();
  assert.deepEqual([ids(blind).filter((id) => id.startsWith("t3:")), blind.unread], [["t3:good"], [{ tool: "t3", reason: "A prompt of T3 Code can't be read.", whole: true }]]);
  assert.deepEqual([(await one("t3:good")).partial.length, (await one("t3:never-there")).missing], [1, true]);

  // Each tool can't be read for once: what could be read stays, and one that is missing is then not called gone.
  mend.t3(dir);
  for (const [tool, left] of [["claude-code", 6], ["codex", 6], ["t3", 4]] as const) {
    damage[tool](dir);
    assert.deepEqual(await unread(), [left, [tool], [], 18], tool);
    const lost = await one(`${tool}:never-there`);
    assert.deepEqual([lost.missing, lost.error.name], [undefined, "This job"], tool);
    assert.match(lost.error.reason, /^It is not known whether this one is still there\. ./);
    assert.ok(!JSON.stringify([(await loadJobsPage()).unread, lost]).includes(path.basename(root)), "no folder of this computer");
    mend[tool](dir);
    assert.deepEqual(await unread(), [6, [], [], 18], `${tool} again`);
  }
  damage["claude-code"](dir);
  assert.deepEqual((await one("claude-code:weekly-tidy")).partial.map((p: { name: string }) => p.name), ["Scheduled in Claude Code"], "it has no prompt, and that may be why");
  mend["claude-code"](dir);

  for (const [tool, left] of [["claude-code", 4], ["codex", 2], ["t3", 0]] as const) {
    forget[tool](dir);
    assert.deepEqual(await unread(), [left, [], [], 18], `${tool} has none`);
  }

  // A shared workspace shows nothing of this computer, and with a damaged file nobody knows whether it is one.
  writeOutside(dir);
  const config = fs.readFileSync(configFile(ws), "utf8");
  fs.writeFileSync(configFile(ws), `${config}instance: { kind: shared }\n`);
  assert.deepEqual((await unread()).slice(0, 2), [0, []]);
  assert.equal((await one("codex:nightly")).error.reason, "It is not known whether this one is there. This workspace doesn't read the agent tools of this computer.");
  fs.writeFileSync(configFile(ws), "jobs: [\n  broken: {");
  assert.deepEqual((await unread()).slice(0, 2), [0, ["claude-code", "codex", "t3"]]);
  fs.writeFileSync(configFile(ws), config);
});

test("the dashboard of a test looks for these tools in its own workspace", async () => {
  // @ts-expect-error -- plain JavaScript, shared by every test that starts a dashboard
  const { dashboardEnv } = await import("../../../ops/scripts/lib/dashboard-harness.mjs");
  const { HOME: _, USERPROFILE: __, AGY_HOME: ___, ANTIGRAVITY_HOME: ____, ...places } = outsideEnv(dir) as Record<string, string>;
  const env = dashboardEnv({ home: ws });
  for (const [name, own] of Object.entries(places)) {
    assert.ok(env[name].startsWith(ws + path.sep), name);
    assert.equal(dashboardEnv({ home: ws, extra: { [name]: own } })[name], own, `${name} of the caller`);
  }
});
