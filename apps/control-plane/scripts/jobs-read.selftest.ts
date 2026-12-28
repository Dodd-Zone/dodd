// @selftest react-server
// Self-test: what the Jobs page reads (lib/pages/jobs.ts), over a made-up workspace.
//   - every job of the core and the packs, with its state, by source, purpose and name; nothing is written;
//   - a definition that can't be used is named, without a path of this PC, and the rest stays, as it does without dodd.config.yaml;
//   - without the run history the jobs stay in their groups with what their definitions say, and what is not known is not said;
//   - folders that can't be read are an error, not an empty page;
//   - a definition that takes effect only after a restart says so, and nothing else does.
// Run: node --conditions=react-server --import tsx scripts/jobs-read.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, mock, test } from "node:test";
// @ts-expect-error -- the fixture is plain JavaScript, shared with the browser tests
import { outsideEnv } from "../e2e/fixtures/outside.mjs";
import type { JobsView, ListedJob } from "../lib/pages/jobs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-jobs-read-")));
// The page reads the schedules of other tools too: here they have none (scripts/jobs-outside-read.selftest.ts has some).
Object.assign(process.env, { DODD_HOME: root, DODD_SCHEDULER: "0", ...outsideEnv(path.join(root, "tools")) });
// Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
/** Every file with its content, but for SQLite's own bookkeeping beside the history. */
const files = () => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !/-(shm|wal)$/.test(e.name)).map((e) => { const f = path.join(e.parentPath, e.name); return [f, fs.readFileSync(f, "base64")]; });

test("the Jobs page reads what is there", async () => {
  // @ts-expect-error -- the fixture is plain JavaScript, shared with the browser tests
  const { configFile, definition, modulesOf, openRuns, writeJobs, writeRuns } = await import("../e2e/fixtures/jobs.mjs");
  writeJobs(root);
  writeRuns(root);
  const pages = await import("../lib/pages/jobs");
  const loadJobsPage = async () => (await pages.loadJobsPage()) as Omit<JobsView, "rows"> & { rows: ListedJob[] };
  const { getJobsService } = await import("../lib/jobs");
  const { jobRunner, jobStatus, jobSummary } = await import("../lib/job-health");
  const { purposeOf } = await import("../lib/job-groups");
  after(() => {
    getJobsService().close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const before = files();
  const view = await loadJobsPage();
  assert.deepEqual(files(), before, "nothing is written");
  assert.deepEqual([view.error, view.partial, view.paused, view.configError, view.scheduler.running, view.scheduler.reason], [undefined, [], false, null, false, "DODD_SCHEDULER=0"]);
  assert.deepEqual(view.rows.map((j) => `${j.source.label}/${j.state?.display.category}/${j.name}`), [
    "Core/Learning loop/Dodd Improve", "Core/Learning loop/Lessons Intake", "Core/Learning loop/Maintenance Review", "Core/Learning loop/Proposals Intake", "Core/Maintenance/Release Check",
    "inbound-mail/Reports/cloud-digest", "inbound-mail/Sources/billing-alerts-read", "inbound-mail/Sources/github-issues-read", "inbound-mail/Sources/support-mail-read",
    "studio-tools/Housekeeping/backup-nightly", "studio-tools/Housekeeping/session-index", "studio-tools/Knowledge/content-health", "studio-tools/Knowledge/content-review", "studio-tools/Knowledge/lessons-digest", "studio-tools/Reports/daily-brief", "studio-tools/Reports/weekly-review",
  ]);
  const answers = view.rows.map((j) => jobStatus(j, true).is);
  assert.deepEqual(["on", "off", "failing"].map((a) => answers.filter((is) => (is as string[]).includes(a)).length), [14, 1, 1]);

  // A definition that breaks while the dashboard runs.
  const file = definition(root, "lessons-digest");
  const good = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, good.replace("runner: node", "runner: nobody"));
  const broken = await loadJobsPage();
  assert.equal(broken.rows.length, 16);
  assert.deepEqual(broken.partial.map((p) => [p.name, p.item]), [["lessons-digest", true]]);
  assert.match(broken.partial[0]!.reason, /packs.studio-tools.modules.studio-tools.jobs.lessons-digest.config\.yaml/);
  assert.ok(!JSON.stringify([broken.partial, broken.rows.map((j) => j.invalid)]).includes(path.basename(root)), "no path of this PC");
  // The reason names the file and the place, and nothing that stands in the file: not in the list, the panel, the answer of the API or the log.
  const { GET } = await import("../app/api/jobs/route");
  const jobs = await import("../lib/jobs");
  const settings = fs.readFileSync(configFile(root), "utf8");
  const logged: string[] = [];
  const outputs = (["log", "warn", "error"] as const).map((name) => mock.method(console, name, (...said: unknown[]) => void logged.push(said.map(String).join(" "))));
  const written = mock.method(process.stderr, "write", (said: unknown) => { logged.push(String(said)); return true; });
  try {
    for (const [to, junk, says] of [
      [file, "name: lessons-digest\nexec:\n  token: *made-up-value\n", /can't be used\. It is not valid YAML\.$/],
      [file, 'name: lessons-digest\nexec:\n  token: "\\qmade-up-value"\n', /can't be used\. It is not valid YAML at line 3, column \d+\.$/],
      [file, good.replace(/^exec:/m, "exec:\n  token:made-up-value: 1"), /can't be used\. /],
      [configFile(root), 'modules:\n  a:\n    token: "\\qmade-up-value"\n', /^It is not valid YAML at line 3, column \d+\.$/],
      [configFile(root), "modules:\n  a:\n    token: *made-up-value\n", /^It is not valid YAML\.$/],
      [configFile(root), "identity: { token:made-up-value }\n", /^"token" is no setting that this core knows\. A space may be missing after the colon\.$/],
    ] as const) {
      fs.writeFileSync(to, junk);
      const page = await loadJobsPage();
      const said = [page, await pages.loadJob("lessons-digest"), await (await GET()).json(), logged];
      assert.ok(!JSON.stringify(said).includes("made-up-value"), `${junk}: ${JSON.stringify(said)}`);
      assert.match(to === file ? page.rows.find((j) => j.id === "lessons-digest")!.invalid! : page.configError!, says);
      if (to !== file) for (const change of [() => jobs.setJobEnabledByName("release-check", false), () => jobs.setJobNoteByName("release-check", "why"), () => jobs.setAllJobsPaused(true)]) {
        assert.throws(change, (err: Error) => { assert.match(err.message, /^dodd\.config\.yaml is not changed, because it can't be used\. Correct it first\. (It is not valid YAML|"token")/); assert.ok(!err.message.includes("made-up-value")); return true; });
        assert.equal(fs.readFileSync(to, "utf8"), junk, "and the file stays as it is");
      }
      fs.writeFileSync(to, to === file ? good : settings);
    }
  } finally {
    for (const m of [...outputs, written]) m.mock.restore();
  }
  // A page that its pack doesn't name has a row here. An id that is none is not said, and two of them stay two rows.
  const { loadJobsConfig } = await import("../lib/scan");
  const gone = ["start", "made-up-value x", "a/made-up-value"].map((id) => ({ job: `module:studio-tools page '${id}'`, configPath: path.join(root, "dodd.pack.yaml"), message: `module 'studio-tools' in pack 'studio-tools': page '${id}' is not a page contribution in dodd.pack.yaml; it is not loaded` }));
  const rows = loadJobsConfig({ jobs: [], errors: gone } as unknown as Parameters<typeof loadJobsConfig>[0]);
  assert.deepEqual(Object.keys(rows), ["module:studio-tools page 'start'", "module:studio-tools: a page whose id can't be shown", "module:studio-tools: a page whose id can't be shown (2)"]);
  assert.deepEqual(Object.entries(rows).map(([id, row]) => row.name === id && !/value/.test(JSON.stringify({ ...row, defDir: null }))), [true, true, true]);
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.deepEqual((await loadJobsPage()).partial.map((p) => [p.name, p.reason.slice(0, 6)]), [["lessons-digest", "EISDIR"]], "not allowed to read it");
  fs.rmdirSync(file);
  fs.writeFileSync(file, good);

  // It names the folders of the packs, so without it the core's jobs are left, and the page says why.
  const config = fs.readFileSync(configFile(root), "utf8");
  fs.writeFileSync(configFile(root), "jobs: [\n  broken: {");
  const damaged = await loadJobsPage();
  fs.rmSync(configFile(root));
  fs.mkdirSync(configFile(root));
  const refused = await loadJobsPage();
  fs.rmdirSync(configFile(root));
  assert.deepEqual([damaged, refused].map((v) => [v.rows.length, v.configError?.split(/ at line |:/)[0]]), [[5, "It is not valid YAML"], [5, "EISDIR"]]);

  // Read while another program writes it, the file is empty. The reading after that knows the packs again, however soon it comes.
  const clock = Date.now;
  Date.now = () => clock() + 60_000; // what was read of the packs before is old by now
  try {
    fs.writeFileSync(configFile(root), "");
    assert.equal((await loadJobsPage()).rows.length, 5);
    fs.writeFileSync(configFile(root), config);
    assert.deepEqual((await loadJobsPage()).rows.map((j) => [j.id, j.source.id]), view.rows.map((j) => [j.id, j.source.id]), "every job stands under its pack");
  } finally {
    Date.now = clock;
  }

  // Only the reading of a pack fails, once: the same.
  const real = fs.readFileSync;
  let locked = 0;
  const stop = mock.method(fs, "readFileSync", (...args: Parameters<typeof real>) => {
    if (!locked && /studio-tools.dodd\.module\.yaml$/.test(String(args[0])) && /loadManifest/.test(new Error().stack ?? "")) { locked++; throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); }
    return real(...args);
  });
  syncBuiltinESMExports();
  try {
    fs.writeFileSync(configFile(root), `${config}\n`);
    assert.deepEqual([(await loadJobsPage()).rows.map((j) => [j.id, j.source.id]), locked], [view.rows.map((j) => [j.id, j.source.id]), 1]);
  } finally {
    stop.mock.restore();
    syncBuiltinESMExports();
  }

  // What the workspace sets for a job.
  fs.writeFileSync(configFile(root), `${config}jobs:\n  daily-brief: { category: Mornings }\n  weekly-review: { timezone: Mars/Base }\n`);
  const set = await loadJobsPage();
  const job = (view: typeof set, id: string) => view.rows.find((j) => j.id === id)!;
  assert.equal(purposeOf(job(set, "daily-brief")), "Mornings");
  assert.match(job(set, "weekly-review").state!.scheduleError!, /Mars\/Base/);
  assert.equal(jobStatus(job(set, "weekly-review"), true).label, "Not scheduled");

  // A job for the maintainers of Dodd: not here, until the settings say something about it. Then it is one like the others, also switched off.
  const { loadJobFacts } = await import("../lib/data/job-facts");
  const everywhere = async (id: string) => [(await loadJobsPage()).rows.find((j) => j.id === id)?.state?.enabled, (await pages.loadJob(id))?.missing ? "missing" : "there",
    ((await (await GET()).json()) as { id: string }[]).some((j) => j.id === id), id in (await loadJobFacts()).jobs];
  for (const id of ["council-queue-reporter", "scratch-sweep"]) {
    assert.deepEqual(await everywhere(id), [undefined, "missing", false, false], id);
    for (const enabled of [true, false]) {
      fs.writeFileSync(configFile(root), `${config}jobs:\n  ${id}: { enabled: ${enabled} }\n`);
      assert.deepEqual(await everywhere(id), [enabled, "there", true, true], `${id}, ${enabled}`);
    }
    fs.writeFileSync(configFile(root), `${config}jobs:\n  daily-brief: { category: Mornings }\n  weekly-review: { timezone: Mars/Base }\n`);
  }

  const runs = openRuns(root);
  runs.raw.exec("ALTER TABLE jobs_state RENAME TO jobs_away");
  const blind = await loadJobsPage();
  assert.deepEqual([blind.rows.length, blind.paused, blind.partial.map((p) => p.name)], [16, null, ["Job states and runs"]]);
  assert.ok(blind.rows.every((j) => j.state === null && jobStatus(j, true).label === "State unknown"));
  const known = (view: typeof set) => view.rows.map((j) => [j.id, purposeOf(j), jobSummary(j.about), jobRunner(j.about!)]);
  assert.deepEqual(known(blind), known(set), "what a job is for, what it does and what runs it are known without its state");
  fs.writeFileSync(configFile(root), config);
  runs.raw.exec("ALTER TABLE jobs_away RENAME TO jobs_state");
  runs.close();

  const modules = modulesOf(root, "studio-tools");
  fs.renameSync(modules, `${modules}-away`);
  fs.writeFileSync(modules, "");
  const failed = await loadJobsPage();
  assert.deepEqual([failed.rows, failed.paused, failed.error?.name], [[], null, "Jobs"]);
  assert.match(failed.error!.reason, /^The folders of the jobs can't be read: ENOTDIR/);
  assert.ok(!failed.error!.reason.includes(path.basename(root)));
  fs.rmSync(modules);
  fs.renameSync(`${modules}-away`, modules);
  assert.equal((await loadJobsPage()).rows.length, 16);

  // What waits for a restart. All that came before is as it was, and what the workspace sets needs none.
  const waiting = async () => (await loadJobsPage()).rows.filter((j) => j.restart).map((j) => [j.id, j.restart, j.state?.cron ?? null]);
  assert.deepEqual([[view, set].map((v) => v.rows.filter((j) => j.restart).length), await waiting()], [[0, 0], []]);
  assert.ok(blind.rows.every((j) => j.restart === null), "not known without the run history");
  assert.equal(broken.rows.find((j) => j.invalid)!.restart, null, "one that can't be used has its reason instead");
  const cron = view.rows.find((j) => j.id === "lessons-digest")!.state!.cron;
  const folder = path.dirname(file);
  fs.writeFileSync(path.join(path.dirname(definition(root, "content-review")), "prompt.md"), "Another text.\n");
  assert.deepEqual(await waiting(), [], "a prompt is read at each run");
  fs.writeFileSync(file, `${good}\nmaxTurns: 7\n`);
  assert.deepEqual(await waiting(), [["lessons-digest", "changed", cron]], "the state is still the one that runs");
  const other = path.join(path.dirname(folder), "a-new-one");
  fs.cpSync(folder, other, { recursive: true });
  fs.writeFileSync(path.join(other, "config.yaml"), good.replace(/^name: .*$/m, "name: a-new-one"));
  fs.writeFileSync(file, `# A comment changes nothing.\n${good}`);
  assert.deepEqual(await waiting(), [["a-new-one", "added", null]]);
  fs.rmSync(other, { recursive: true });
  assert.deepEqual(await waiting(), []);

  // The page opened its service after an edit: what it has read is on the disk, and the scheduler of this process runs what was there before.
  const { noteScheduledJobs } = await import("../../../services/jobs/src/service");
  const svc = getJobsService();
  const old = "7 3 * * *";
  noteScheduledJobs({ workspaceRoot: svc.workspaceRoot, jobs: svc.jobs.filter((j) => j.name !== "content-review").map((j) => (j.name === "lessons-digest" ? { ...j, cron: old } : j)) });
  assert.deepEqual((await waiting()).sort(), [["content-review", "added", null], ["lessons-digest", "changed", old]], "the state is the one the scheduler runs");
  noteScheduledJobs(null);
  assert.deepEqual(await waiting(), [], "without a scheduler here the page's own reading counts");
  // The same name a second time, in another module: the row has its reason, not a word about a restart.
  const twin = path.join(path.dirname(path.dirname(definition(root, "cloud-digest"))), "lessons-digest");
  fs.cpSync(folder, twin, { recursive: true });
  fs.writeFileSync(file, `${good}\nmaxTurns: 7\n`);
  const twice = (await loadJobsPage()).rows.find((j) => j.id === "lessons-digest")!;
  assert.deepEqual([Boolean(twice.invalid), twice.restart], [true, null]);
  fs.rmSync(twin, { recursive: true });
  fs.writeFileSync(file, good);
});
