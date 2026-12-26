// @selftest react-server
// Self-test: what the panel of one job reads and changes (lib/pages/jobs.ts loadJob, app/api/jobs/record), over a made-up workspace.
//   - its row and its panel say the same, and so do Run now and the switch, also after an edit that waits for a restart;
//   - the last 20 runs, newest first, since when it is on and what an agent's last run took;
//   - a definition that can't be used, a run history that can't be read and a damaged dodd.config.yaml each say so, and none of them is "gone";
//   - with a damaged dodd.config.yaml Run now refuses an agent job, in the words of the page, and still runs a node job;
//   - a later reading without the state keeps the earlier one, and says that it is from before;
//   - a note is not saved over one that nobody here has seen;
//   - a request to the switch or the note that can't be read, or names nothing, changes nothing. Only null clears.
// Run: node --conditions=react-server --import tsx scripts/job-record.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
// @ts-expect-error -- the fixture is plain JavaScript, shared with the browser tests
import { outsideEnv } from "../e2e/fixtures/outside.mjs";
import type { JobRecord, ListedJob } from "../lib/pages/jobs";
import type { RecordView } from "../lib/pages/record-view";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-job-record-")));
// The list reads the schedules of other tools too: here they have none.
Object.assign(process.env, { DODD_HOME: root, DODD_SCHEDULER: "0", DODD_CLAUDE_BIN: path.join(root, "no-claude"), ...outsideEnv(path.join(root, "tools")) });
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

test("one job", async () => {
  // @ts-expect-error -- the fixture is plain JavaScript, shared with the browser tests
  const { configFile, definition, modulesOf, openRuns, writeJobs, writeRuns } = await import("../e2e/fixtures/jobs.mjs");
  writeJobs(root);
  writeRuns(root);
  const { loadJob, loadJobsPage } = await import("../lib/pages/jobs");
  const { GET } = await import("../app/api/jobs/record/route");
  const { getJobsService, setJobEnabledByName, setJobNoteByName, triggerJobByName } = await import("../lib/jobs");
  const { followJob } = await import("../components/jobs/follow-job");
  const runs = openRuns(root);
  after(() => {
    runs.close();
    getJobsService().close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const names = (view: RecordView<JobRecord>) => view.partial.map((p) => p.name);
  /** What stands in the row and in the panel. */
  const agree = async (id: string) => {
    const row = (await loadJobsPage()).rows.find((j) => j.id === id) as ListedJob;
    const { runs: _, onSince: __, lastTokens: ___, paused: ____, scheduler: _____, partial: ______, asOf: _______, counts: ________, ...panel } = await loadJob(id);
    assert.deepEqual(panel, row, id);
    return row;
  };

  // As the browser gets it.
  const answer = (await (await GET(new Request("http://localhost/api/jobs/record?id=content-review"))).json()) as RecordView<JobRecord>;
  assert.deepEqual([answer.name, answer.state!.enabled, answer.runs!.length, answer.runs![0]!.outcome, answer.partial, answer.scheduler.running], ["content-review", true, 12, "failed", [], false]);
  assert.match(answer.runs![0]!.error!, /the lesson index is locked/);
  assert.ok(!("logPath" in answer.runs![0]!), "a run in the list has no path");
  for (let i = 0; i < 25; i++) runs.run("session-index", 0);
  const many = (await loadJob("session-index")).runs!;
  assert.deepEqual([many.length, many.every((r, i) => i === 0 || r.id < many[i - 1]!.id)], [20, true], "the last 20, newest first");
  assert.equal((await loadJob("never-there")).missing, true);
  for (const id of ["content-review", "cloud-digest", "release-check"]) await agree(id);

  // Since when it is on, and what an agent took.
  setJobEnabledByName("daily-brief", false);
  assert.deepEqual([(await agree("daily-brief")).state!.enabled, (await loadJob("daily-brief")).onSince], [false, null]);
  setJobEnabledByName("daily-brief", true);
  assert.ok(Date.now() - Date.parse((await loadJob("daily-brief")).onSince!) < 60_000);

  // A definition that is broken while the dashboard runs.
  const file = definition(root, "lessons-digest");
  const good = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, good.replace("runner: node", "runner: nobody"));
  const broken = await loadJob("lessons-digest");
  assert.deepEqual([broken.missing, broken.partial, broken.runs!.length], [undefined, [], 12], "its runs stay, and the reason stands in `invalid`");
  assert.match(broken.invalid!, /config\.yaml/);
  assert.ok(!broken.invalid!.includes(path.basename(root)), "no path of this PC");

  assert.equal(broken.held, true, "no definition of it can be used, so the scheduler leaves its starts out");

  // Defined twice, and one of them can be used: its starts go on.
  fs.writeFileSync(file, good);
  const twin = path.join(modulesOf(root, "studio-tools"), "a-twin");
  fs.cpSync(path.dirname(file), path.join(twin, "jobs", "lessons-digest"), { recursive: true });
  fs.writeFileSync(path.join(twin, "dodd.module.yaml"), "name: a-twin\ndescription: Made-up jobs.\n");
  for (const second of [good, good.replace("runner: node", "runner: nobody")]) {
    fs.writeFileSync(path.join(twin, "jobs", "lessons-digest", "config.yaml"), second);
    const twice = await agree("lessons-digest");
    assert.deepEqual([Boolean(twice.invalid), twice.held], [true, false]);
  }
  fs.rmSync(twin, { recursive: true });

  // An edited one: until the restart everything goes by the definition that runs.
  fs.writeFileSync(file, good.replace('cron: "30 6 * * *"', 'cron: "0 5 * * *"'));
  const edited = await agree("lessons-digest");
  assert.deepEqual([edited.restart, edited.state!.cron], ["changed", "30 6 * * *"]);
  const other = path.join(path.dirname(path.dirname(file)), "a-new-one");
  fs.cpSync(path.dirname(file), other, { recursive: true });
  fs.writeFileSync(path.join(other, "config.yaml"), good.replace(/^name: .*$/m, "name: a-new-one"));
  assert.deepEqual([(await agree("a-new-one")).restart, (await loadJob("a-new-one")).state], ["added", null]);
  await assert.rejects(triggerJobByName("a-new-one"), "nothing runs it yet");
  fs.rmSync(other, { recursive: true });
  fs.writeFileSync(file, good);

  // Run now says which run it was.
  const done = await triggerJobByName("lessons-digest");
  assert.deepEqual([done.ran, done.run], [true, (await loadJob("lessons-digest")).runs![0]!.id]);

  // Without the state of the jobs the definition is left.
  const seen = await loadJob("content-review");
  runs.raw.exec("ALTER TABLE jobs_state RENAME TO jobs_away");
  const blind = await loadJob("content-review");
  runs.raw.exec("ALTER TABLE jobs_away RENAME TO jobs_state");
  assert.deepEqual([blind.missing, blind.error, blind.state, blind.about!.runner, names(blind).includes("Job states and runs")], [undefined, undefined, null, "claude", true]);
  const kept = followJob(seen, blind);
  assert.deepEqual([kept.before, kept.state, kept.partial], [true, seen.state, blind.partial]);
  assert.deepEqual([followJob(kept, seen).before, followJob(seen, { ...blind, missing: true }).missing], [undefined, true]);
  assert.equal(followJob(seen, { ...blind, restart: "added" }).state, null, "one that is new since the restart has no state");
  runs.raw.exec("ALTER TABLE job_runs RENAME TO runs_away");
  const noRuns = await loadJob("content-review");
  runs.raw.exec("ALTER TABLE runs_away RENAME TO job_runs");
  assert.deepEqual([noRuns.missing, noRuns.runs, names(noRuns).includes("Runs")], [undefined, null, true]);
  assert.deepEqual(followJob(seen, noRuns).runs, seen.runs);

  // A note that was changed elsewhere since.
  setJobNoteByName("content-review", "First", "");
  assert.throws(() => setJobNoteByName("content-review", "Second", ""), /changed elsewhere/);
  setJobNoteByName("content-review", "Second", "First");
  assert.equal((await loadJob("content-review")).state!.note, "Second");
  setJobNoteByName("content-review", null);

  // A broken request leaves the switch and the note as they are.
  const { POST: switchJob } = await import("../app/api/jobs/[name]/enabled/route");
  const { POST: noteJob } = await import("../app/api/jobs/[name]/note/route");
  const post = async (to: typeof switchJob, body: string) =>
    (await to(new Request("http://localhost/api/jobs/content-review", { method: "POST", body }), { params: Promise.resolve({ name: "content-review" }) })).status;
  const settings = () => fs.readFileSync(configFile(root), "utf8");
  assert.deepEqual([await post(switchJob, '{"enabled":false}'), await post(noteJob, '{"note":"Off for now"}')], [200, 200]);
  const set = settings();
  assert.match(set, /Off for now/);
  for (const body of ["", "{bad", "null", "[]", "{}", '{"enabled":"yes","note":7}']) {
    assert.deepEqual([await post(switchJob, body), await post(noteJob, body), settings()], [400, 400, set], `body ${body || "(empty)"}`);
  }
  for (const body of ['{"note":"Mine","before":null}', '{"note":"Mine","before":7}', '{"note":null,"before":["Off for now"]}']) {
    assert.deepEqual([await post(noteJob, body), settings()], [400, set], `${body} is no way past the check`);
  }
  assert.deepEqual([await post(noteJob, '{"note":"Mine","before":"Something else"}'), settings()], [400, set]);
  assert.deepEqual([await post(noteJob, '{"note":null}'), await post(switchJob, '{"enabled":null}')], [200, 200], "null still clears both");
  const cleared = (await loadJob("content-review")).state!;
  assert.deepEqual([cleared.note, cleared.enabled], [null, true]);

  // The system refuses the write: a sentence, without its code and without a path.
  const open = fs.openSync;
  fs.openSync = ((file: fs.PathLike, ...rest: [fs.OpenMode]) => {
    if (String(file).includes("dodd.config.yaml.")) throw Object.assign(new Error(`EACCES: permission denied, open '${file}'`), { code: "EACCES" });
    return open(file, ...rest);
  }) as typeof fs.openSync;
  syncBuiltinESMExports();
  try {
    for (const change of [() => setJobEnabledByName("content-review", true), () => setJobNoteByName("content-review", "Why")]) {
      assert.throws(change, { message: "The settings of this workspace can't be written: Dodd isn't allowed to write there. Check that their folder can be written to, then try again." });
    }
  } finally {
    fs.openSync = open;
    syncBuiltinESMExports();
  }
  assert.equal((await loadJob("content-review")).state!.note, null);

  // dodd.config.yaml names the packs. While it can't be used, a job of a pack is not gone, and what is set for the others is not known.
  const config = fs.readFileSync(configFile(root), "utf8");
  setJobEnabledByName("release-check", false);
  setJobNoteByName("release-check", "Off for now");
  const ofCoreBefore = await loadJob("release-check");
  fs.writeFileSync(configFile(root), "jobs: [\n  broken: {");
  const [ofPack, ofCore] = [await loadJob("content-review"), await loadJob("release-check")];
  assert.equal(ofCoreBefore.state!.note, "Off for now");
  assert.deepEqual([ofCore.state, names(ofCore), ofCore.about!.runner], [null, ["dodd.config.yaml"], "node"], "no defaults in the place of what the owner has set");
  assert.match(ofCore.partial[0]!.reason, /the switch, the schedule and the note of this job are not known/);
  const held = followJob(ofCoreBefore, ofCore);
  assert.deepEqual([held.before, held.state], [true, ofCoreBefore.state]);
  assert.equal(followJob(ofCoreBefore, { ...ofCore, restart: "changed" }).state, ofCoreBefore.state, "also with a definition that was edited since the start");
  // Run now refuses an agent job then, and says why as the page does. A node job costs nothing.
  const { POST: runNow } = await import("../app/api/jobs/[name]/trigger/route");
  const byHand = async (name: string) => {
    const done = await runNow(new Request(`http://localhost/api/jobs/${name}/trigger`, { method: "POST", body: "{}" }), { params: Promise.resolve({ name }) });
    return [done.status, (await done.json() as { error?: string }).error];
  };
  const agentRuns = runs.raw.prepare("SELECT count(*) AS n FROM job_runs WHERE job_name = 'content-review'");
  const before = agentRuns.get();
  assert.deepEqual(await byHand("content-review"), [409, "dodd.config.yaml can't be used, so no agent job starts: It is not valid YAML at line 2, column 12."]);
  fs.rmSync(configFile(root));
  fs.mkdirSync(configFile(root)); // a file that can't be opened, on every system
  assert.deepEqual(await byHand("content-review"), [409, "dodd.config.yaml can't be used, so no agent job starts: the system says EISDIR"], "no path of this PC");
  fs.rmdirSync(configFile(root));
  fs.writeFileSync(configFile(root), "jobs: [\n  broken: {");
  assert.deepEqual(agentRuns.get(), before, "nothing was started");
  assert.deepEqual(await byHand("lessons-digest"), [200, undefined]);
  fs.writeFileSync(configFile(root), config);
  assert.equal((await byHand("content-review"))[0], 200, "at once after the repair");
  assert.equal(followJob(held, await loadJob("release-check")).before, undefined);
  assert.deepEqual([ofPack.missing, ofCore.name], [undefined, "Release Check"]);
  assert.match(ofPack.error!.reason, /^dodd\.config\.yaml can't be used/);
});
