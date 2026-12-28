// @selftest react-server
// Every source of the feed broken once (lib/data/feed.ts). Only "missing" counts as empty. Damaged and not
// allowed are named, the other sources stay, and the next read after the repair shows everything again.
// Temp workspace only. "Not allowed" is a child process under ops/scripts/lib/fault-preload.mjs.
//
//   node --conditions=react-server --import tsx scripts/feed-sources.selftest.ts
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type { Feed, FeedQuery } from "@dodd/tasks";
// @ts-expect-error plain ESM fixture without type declarations
import { installContractPack } from "../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.join(path.dirname(SELF), "..", "..", "..");

/** What one read says: the named sources with their words, and of each row what the stores add to it. */
const said = (f: Feed) => ({ unread: f.unread.map((u) => u.source).sort(), words: f.unread.map((u) => u.reason).join(" "), rows: f.rows.map((r) => [r.event, r.ref, r.project, r.href]) });
type Said = ReturnType<typeof said>;

async function child() {
  if (process.env.FEED_CHILD === "addProject") {
    const tasks = await import("@dodd/tasks");
    const ws = process.env.DODD_HOME!;
    const store = tasks.openTaskStore({ contentDir: path.join(ws, "content"), stateDir: path.join(ws, ".dodd") });
    let out = "added";
    try {
      store.addProject({ key: "CC", name: "Cedar" });
    } catch (e) {
      out = `${(e as Error).constructor.name}: ${(e as Error).message}`;
    }
    console.log(`RESULT ${JSON.stringify(out)}`);
    return;
  }
  const { loadFeed } = await import("../lib/data/feed");
  const out: Said[] = [];
  const query = JSON.parse(process.env.FEED_QUERY!) as FeedQuery;
  for (let i = 0; i < Number(process.env.FEED_LOADS); i++) out.push(said(await loadFeed({ ...query, limit: 500 })));
  console.log(`RESULT ${JSON.stringify(out)}`);
}

async function main() {
  const fx = installContractPack("dodd-feed-sources-");
  const workspace: string = fx.ws;
  Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0", DODD_SESSION_SOURCE: "workspace" });
  for (const key of ["DODD_ACTOR", "DODD_STAGING", "DODD_WORKSPACE", "DODD_FAULTS"]) delete process.env[key];
  const at = (rel: string) => path.join(workspace, rel);
  const put = (rel: string, text: string | object) => {
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), typeof text === "string" ? text : JSON.stringify(text), { mode: rel.startsWith(".dodd/") ? 0o600 : 0o666 });
  };
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  put("dodd.config.yaml", `moduleRoots:\n  - ${String(fx.moduleRoot).replace(/\\/g, "/")}\njobs:\n  notes-digest:\n    enabled: true\n`);
  // "shipped" is closed only because the settings say so.
  put("content/tasks/settings.yaml", "projects:\n  - {key: BB, name: Beacon}\nstatuses:\n  - {id: todo, label: To do, category: open}\n  - {id: shipped, label: Shipped, category: closed}\n");
  put("content/projects/atlas/project.yaml", "version: 1\nkey: AA\nname: Atlas\n");
  put("content/missions/2026-12-01-launch/README.md", "---\ntype: mission\ntitle: Launch\nstatus: active\nproject: BB\n---\n\nPlan.\n");
  put("content/roadmaps/plan/roadmap.yaml", "title: Plan\nproject: AA\nstreams:\n  - id: core\n    title: Core\n    phases:\n      - title: Now\n        items:\n          - { id: S-1, title: Build, status: todo }\n");
  const SESSION = "11111111-2222-4333-8444-555555555555";
  const TRANSCRIPT = `.dodd/provider-homes/claude/projects/p/${SESSION}.jsonl`;
  put(TRANSCRIPT, `${JSON.stringify({ type: "user", sessionId: SESSION, cwd: workspace, timestamp: ago(30), message: { role: "user", content: "Plan the launch of the feed, with every source it has" } })}\n`);
  put("content/missions/2026-12-02-m1/README.md", "---\ntype: mission\ntitle: One\nstatus: active\nproject: BB\n---\n\nPlan.\n");
  put("content/roadmaps/shared/roadmap.yaml", "title: Shared\nmissions: [2026-12-02-m1]\n");
  put("content/roadmaps/shared/streams/a.yaml", "title: A\nphases:\n  - title: Now\n    items:\n      - { id: A-1, title: Do, status: todo }\n");
  const LOGGED = "66666666-7777-4888-9999-aaaaaaaaaaaa";
  put(`.dodd/provider-homes/claude/projects/p/${LOGGED}.jsonl`, `${JSON.stringify({ type: "user", sessionId: LOGGED, cwd: workspace, timestamp: ago(20), message: { role: "user", content: "Write down what the launch needs before it starts" } })}\n`);
  const SESSION_LOG = "content/missions/2026-12-01-launch/sessions/s1/summary.md";
  put(SESSION_LOG, `---\nsession_id: ${LOGGED}\n---\n\nDone.\n`);
  put(".dodd/updates/history/a.json", { schema: 1, source: "updater", attempt: "a1", state: "updated", startedAt: ago(50), at: ago(45), what: ["core 0.1.0 -> 0.2.0"] });

  const tasks = await import("@dodd/tasks");
  const { updateRoadmapStep } = await import("@dodd/roadmaps");
  const { loadFeed } = await import("../lib/data/feed");
  const { getJobsService } = await import("../lib/jobs");
  const stateDir = at(".dodd"), contentDir = at("content");
  const store = tasks.openTaskStore({ contentDir, stateDir });
  const task = store.create({ title: "Work", project: "AA" });
  store.update(task.id, { status: "shipped" });
  store.linkSession(task.id, SESSION);
  const question = tasks.askDecision(stateDir, { question: "Keep it?", options: ["Yes", "No"], asked_by: { kind: "task", ref: task.id } });
  const note = tasks.captureNote(contentDir, "A thought");
  updateRoadmapStep({ contentDir, stateDir, slug: "plan", streamId: "core", stepId: "S-1", status: "in-progress" });
  updateRoadmapStep({ contentDir, stateDir, slug: "shared", streamId: "a", stepId: "A-1", status: "in-progress" });
  tasks.recordActivity(stateDir, { kind: "mission.status", ref: "2026-12-01-launch", title: "Launch", detail: "draft -> active" });
  tasks.recordActivity(stateDir, { kind: "session.started", ref: SESSION, title: "Session 11111111 started (claude-code) in p", actor: "hook" });
  const jobs = getJobsService();
  jobs.store.recordSkip({ jobName: "notes-digest", trigger: "manual", reason: "paused" });

  const LOG = `.dodd/activity/${fs.readdirSync(at(".dodd/activity"))[0]}`;
  const TASK = `content/tasks/${fs.readdirSync(at("content/tasks")).find((f) => f.startsWith(task.id))}`;
  const wrong: string[] = [];
  const expect = (name: string, ok: boolean, got: unknown) => {
    console.log(`[feed sources selftest] ${ok ? "OK  " : `FAIL (${JSON.stringify(got)})`} ${name}`);
    if (!ok) wrong.push(`${name}: ${JSON.stringify(got)}`);
  };
  const read = async (query: FeedQuery = {}) => said(await loadFeed({ ...query, limit: 500 }));
  const bases = new Map<string, Said>();
  const SESSIONS: FeedQuery = { type: ["session"] }, ROADMAPS: FeedQuery = { type: ["roadmap"] };
  for (const query of [{}, { project: ["BB"] }, SESSIONS, { ...SESSIONS, project: ["AA"] }, { ...SESSIONS, project: ["BB"] }, ROADMAPS] as FeedQuery[]) {
    const base = await read(query);
    assert.deepEqual(base.unread, []);
    assert.ok(base.rows.length, JSON.stringify(query));
    bases.set(JSON.stringify(query), base);
  }
  const whole = bases.get("{}")!;
  assert.ok(whole.rows.some((r) => r[0] === "task.closed" && r[2] === "AA"), JSON.stringify(whole.rows));
  assert.ok(whole.rows.some((r) => r[1] === "shared#a" && r[2] === "BB"), JSON.stringify(whole.rows));
  assert.deepEqual(bases.get(JSON.stringify(SESSIONS))!.rows.map((r) => r[2]).sort(), ["AA", "BB"]);
  const same = (got: Said, query: FeedQuery = {}) => got.unread.length === 0 && JSON.stringify(got.rows) === JSON.stringify(bases.get(JSON.stringify(query))!.rows);
  /** The source is named in words without a path; unfiltered, the other sources still give their rows. */
  const named = (got: Said, source: string, query: FeedQuery = {}) =>
    got.unread.includes(source) && !got.words.includes(workspace) && (Object.keys(query).length > 0 || got.rows.some((r) => r[0] === (source === "releases" ? "job.skipped" : "release.installed")));

  interface Source { source: string; file: string; damaged?: string; folders: string[]; query?: FeedQuery }
  const SOURCES: Source[] = [
    { source: "activity", file: LOG, damaged: "not a line of the log\n", folders: [".dodd/activity"] },
    { source: "settings", file: "content/tasks/settings.yaml", damaged: "projects: [\n", folders: ["content/tasks"] },
    { source: "projects", file: "content/projects/atlas/project.yaml", damaged: "version: [\n", folders: ["content/projects", "content/projects/atlas"] },
    { source: "tasks", file: TASK, damaged: "---\ntitle: [\n---\n", folders: ["content/tasks"] },
    { source: "missions", file: "content/missions/2026-12-01-launch/README.md", damaged: "---\nproject: [\n---\n", folders: ["content/missions/2026-12-01-launch", "content/missions"] },
    { source: "roadmaps", file: "content/roadmaps/plan/roadmap.yaml", damaged: "title: [\n", folders: ["content/roadmaps/plan", "content/roadmaps"] },
    { source: "questions", file: `.dodd/decisions/${question.id}.json`, damaged: "{", folders: [".dodd/decisions"] },
    { source: "releases", file: ".dodd/updates/history/a.json", damaged: "{", folders: [".dodd/updates/history"] },
    { source: "inbox", file: note.id.replace(/^inbox\//, "content/inbox/"), damaged: "---\ncaptured: [\n---\n", folders: ["content/inbox"] },
    { source: "sessions", file: TRANSCRIPT, folders: [".dodd/provider-homes/claude/projects"] },
  ];
  // What gives a row its project without being the row's own record.
  const BEHIND: Source[] = [
    { source: "roadmaps", file: "content/missions/2026-12-02-m1/README.md", damaged: "---\nproject: [\n---\n", folders: ["content/missions/2026-12-02-m1"] },
    { source: "roadmaps", file: "content/roadmaps/shared/streams/a.yaml", damaged: "phases: [\n", folders: ["content/roadmaps/shared/streams"] },
  ];
  for (const s of BEHIND) SOURCES.push(s, { ...s, query: { project: ["BB"] } });
  const tasked: Source = { source: "tasks", file: TASK, damaged: "---\ntitle: [\n---\n", folders: ["content/tasks"] };
  SOURCES.push({ ...tasked, query: SESSIONS }, { ...tasked, query: { ...SESSIONS, project: ["AA"] } });
  const logged: Source = { source: "sessions", file: SESSION_LOG, folders: ["content/missions/2026-12-01-launch/sessions", "content/missions/2026-12-01-launch/sessions/s1"] };
  SOURCES.push(logged, { ...logged, query: SESSIONS }, { ...logged, query: { ...SESSIONS, project: ["BB"] } });
  // No other kind of row reads the settings here.
  SOURCES.push({ ...SOURCES.find((s) => s.source === "settings")!, query: ROADMAPS });
  const of = (s: Source) => `${s.source}${s.query ? ` ${JSON.stringify(s.query)}` : ""}, ${path.posix.basename(s.file)}`;

  for (const s of SOURCES) {
    const { source, file, damaged, query } = s;
    const bytes = fs.readFileSync(at(file));
    fs.renameSync(at(file), at(`${file}.kept`));
    const gone = await read(query);
    expect(`${of(s)}: a missing file is no fault`, gone.unread.length === 0, gone.unread);
    fs.renameSync(at(`${file}.kept`), at(file));
    if (damaged === undefined) continue;
    fs.writeFileSync(at(file), damaged);
    const got = await read(query);
    expect(`${of(s)}: a damaged file is named`, named(got, source, query), got.unread);
    fs.writeFileSync(at(file), bytes);
    const after = await read(query);
    expect(`${of(s)}: and read again once repaired`, same(after, query), after.unread);
  }

  // Two faults at once are two names.
  const BOTH = ["content/tasks/settings.yaml", "content/projects/atlas/project.yaml"];
  const kepts = BOTH.map((file) => fs.readFileSync(at(file)));
  for (const file of BOTH) fs.writeFileSync(at(file), "version: [\n");
  const two = await read();
  expect("settings and a project file damaged together are both named", ["settings", "projects"].every((s) => named(two, s)), two.unread);
  BOTH.forEach((file, i) => fs.writeFileSync(at(file), kepts[i]!));

  const preload = pathToFileURL(path.join(ROOT, "ops", "scripts", "lib", "fault-preload.mjs")).href;
  const log = at("faults.log");
  const childArgs = ["--import", preload, "--conditions=react-server", "--import", "tsx", SELF];
  const childOptions = (faults: object[], loads: number, query: FeedQuery, mode: string, faultLog: string) => {
    fs.rmSync(faultLog, { force: true });
    return {
      cwd: path.join(ROOT, "apps", "control-plane"),
      env: { ...process.env, FEED_CHILD: mode, FEED_LOADS: String(loads), FEED_QUERY: JSON.stringify(query), DODD_FAULTS: JSON.stringify(faults), DODD_FAULT_LOG: faultLog },
      encoding: "utf8" as const,
      timeout: 60_000,
    };
  };
  const result = <T>(r: { stdout: string; stderr: string }): T => {
    const line = r.stdout.split("\n").find((l) => l.startsWith("RESULT "));
    assert.ok(line, `the child gave no result: ${r.stderr.slice(-2000)}`);
    return JSON.parse(line.slice(7)) as T;
  };
  // The preload is an argument, not NODE_OPTIONS: the session reader the feed starts would count its own calls.
  // This one holds this process still: its watchers must not see a folder that a case below has put a file in place of.
  const spawn = <T = Said[]>(faults: object[], loads: number, query: FeedQuery = {}, mode = "1"): T =>
    result<T>(spawnSync(process.execPath, childArgs, childOptions(faults, loads, query, mode, log)));
  const spawnAside = async (faults: object[], loads: number, query: FeedQuery | undefined, faultLog: string) =>
    result<Said[]>(await promisify(execFile)(process.execPath, childArgs, childOptions(faults, loads, query ?? {}, "1", faultLog)).catch((e) => e as { stdout: string; stderr: string }));
  // A refused call changes no file, so these cases run side by side, each with a log of its own. What they find is said
  // in the order they were asked for.
  const width = Math.min(6, os.availableParallelism());
  const lanes: Promise<unknown>[] = Array.from({ length: width }, () => Promise.resolve());
  const cases: Promise<() => void>[] = [];
  /** Once to count the refused calls, then again with just as many, so that the second read finds all allowed. */
  /** `hides`: false when the refused call is one the feed has no use for, so that nothing is missing. */
  const refused = (name: string, s: Source, faults: { op: string; match: string }[], hides = true) => {
    const n = cases.length;
    const run = lanes[n % width]!.then(async () => {
      const own = at(`faults-${n}.log`);
      await spawnAside(faults.map((f) => ({ ...f, code: "EACCES", times: 1e6 })), 1, s.query, own);
      const lines = fs.existsSync(own) ? fs.readFileSync(own, "utf8").split("\n") : [];
      const [first, second] = await spawnAside(faults.map((f) => ({ ...f, code: "EACCES", times: lines.filter((l) => l.startsWith(`${f.op} `)).length })), 2, s.query, own);
      return () => {
        expect(`${of(s)}: ${name} that is not allowed ${hides ? "is named" : "takes nothing away"}`, hides ? named(first!, s.source, s.query) : same(first!, s.query), first!.unread);
        expect(`${of(s)}: ${name} is read again once allowed`, same(second!, s.query), second!.unread);
      };
    });
    lanes[n % width] = run.catch(() => {});
    cases.push(run);
  };
  const notListed = (folder: string) => [{ op: "readdirSync", match: folder }];
  const notEntered = (folder: string) => ["statSync", "lstatSync", "readFileSync"].map((op) => ({ op, match: `${folder}/` }));
  for (const s of SOURCES) {
    // A transcript is read by the session reader's own process, as a stream: no file call here to refuse.
    if (s.file !== TRANSCRIPT) refused("a file", s, [{ op: "readFileSync", match: s.file }]);
    for (const folder of s.folders) refused(`the folder ${folder}`, s, [...notListed(folder), ...notEntered(folder)]);
  }
  // A folder that can be entered and not listed, and one that can be listed and not entered. A fault matches what is
  // below too: "content/roadmaps" also takes a roadmap's streams folder, which the feed does list.
  for (const [source, folder, listing] of [["tasks", "content/tasks", true], ["roadmaps", "content/roadmaps", true], ["roadmaps", "content/roadmaps/plan", false]] as const) {
    const s = SOURCES.find((x) => x.source === source)!;
    refused(`the folder ${folder}, not listed,`, s, notListed(folder), listing);
    refused(`the folder ${folder}, not entered,`, s, notEntered(folder));
  }
  refused("the folder of session logs, not listed,", logged, notListed(logged.folders[0]!));
  // Every child has ended before the first failure is thrown, and before the workspace is changed again.
  for (const done of await Promise.allSettled(cases)) {
    if (done.status === "rejected") throw done.reason;
    done.value();
  }

  // A name that can't be read is asked for once in an answer, however many rows and spans of time need it.
  for (const [type, file, words] of [["mission", "content/missions/2026-12-01-launch/README.md", "an old name or no project"], ["inbox", note.id.replace(/^inbox\//, "content/inbox/"), "an old name"]] as const) {
    const [got] = spawn([{ op: "readFileSync", match: file, code: "EACCES", times: 1e6 }], 1, { type: [type] });
    const reads = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).length;
    expect(`${type}: a file that can't be read is tried once, and the words say what is missing`, reads === 1 && got!.words.includes(words), [reads, got!.words]);
  }

  // A file in the place of a folder of session logs is damage, not "none". A process of its own: the logs are reused for a moment.
  const logs = at(path.posix.dirname(path.posix.dirname(SESSION_LOG)));
  fs.renameSync(logs, `${logs}.kept`);
  fs.writeFileSync(logs, "");
  const [filed] = spawn([], 1);
  expect("a file in the place of the session logs' folder is named", named(filed!, "sessions"), filed!.unread);
  fs.rmSync(logs);
  fs.renameSync(`${logs}.kept`, logs);
  const [unfiled] = spawn([], 1);
  expect("and the logs are read again once the folder is back", same(unfiled!), unfiled!.unread);

  // A settings file that can't be read is not written over by "Add project".
  const before = fs.readFileSync(at("content/tasks/settings.yaml"), "utf8");
  const added = spawn<string>(["statSync", "readFileSync"].map((op) => ({ op, match: "content/tasks/settings.yaml", code: "EACCES", times: 1e6 })), 0, {}, "addProject");
  expect("addProject refuses settings it can't read", added.startsWith("TaskSettingsInvalidError: ") && added.includes("settings.yaml can't be read") && fs.readFileSync(at("content/tasks/settings.yaml"), "utf8") === before, added);

  // The run history is a database the library opens itself: no file call to refuse, so it is damaged only.
  jobs.store.close();
  const db = String((fs.readdirSync(workspace, { recursive: true }) as string[]).find((f) => String(f).endsWith("run-state.db")));
  const kept = fs.readFileSync(at(db));
  for (const f of [db, `${db}-wal`, `${db}-shm`]) fs.rmSync(at(f), { force: true });
  fs.writeFileSync(at(db), "not a database ".repeat(400));
  const [broken] = spawn([], 1);
  expect("jobs: a damaged run history is named", named(broken!, "jobs"), broken!.unread);
  fs.writeFileSync(at(db), kept);
  const [repaired] = spawn([], 1);
  expect("jobs: and read again once repaired", same(repaired!), repaired!.unread);

  assert.deepEqual(wrong, []);
  console.log("[feed sources selftest] passed");
  return fx;
}

(process.env.FEED_CHILD ? child() : main().then((fx) => fx.cleanup()))
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
