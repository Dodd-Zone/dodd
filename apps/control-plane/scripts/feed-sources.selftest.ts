// @selftest react-server
// Every source of the feed broken once (lib/data/feed.ts). Only "missing" counts as empty. Damaged and not
// allowed are named, the other sources stay, and the next read after the repair shows everything again.
// Temp workspace only. "Not allowed" is a child process under ops/scripts/lib/fault-preload.mjs.
//
//   node --conditions=react-server --import tsx scripts/feed-sources.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Feed } from "@dodd/tasks";
// @ts-expect-error plain ESM fixture without type declarations
import { installContractPack } from "../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.join(path.dirname(SELF), "..", "..", "..");

/** What one read says: the named sources with their words, and of each row what the stores add to it. */
const said = (f: Feed) => ({ unread: f.unread.map((u) => u.source).sort(), words: f.unread.map((u) => u.reason).join(" "), rows: f.rows.map((r) => [r.event, r.ref, r.project, r.href]) });
type Said = ReturnType<typeof said>;

async function child() {
  const { loadFeed } = await import("../lib/data/feed");
  const out: Said[] = [];
  for (let i = 0; i < Number(process.env.FEED_LOADS); i++) out.push(said(await loadFeed({ limit: 500 })));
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
  const read = async () => said(await loadFeed({ limit: 500 }));
  const base = await read();
  assert.deepEqual(base.unread, []);
  assert.ok(base.rows.some((r) => r[0] === "task.closed" && r[2] === "AA"), JSON.stringify(base.rows));
  const same = (got: Said) => got.unread.length === 0 && JSON.stringify(got.rows) === JSON.stringify(base.rows);
  /** The source is named in words without a path, and the other sources still give their rows. */
  const named = (got: Said, source: string) =>
    got.unread.includes(source) && !got.words.includes(workspace) && got.rows.some((r) => r[0] === (source === "releases" ? "job.skipped" : "release.installed"));

  const SOURCES: { source: string; file: string; damaged?: string; folders: string[] }[] = [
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

  for (const { source, file, damaged } of SOURCES) {
    const bytes = fs.readFileSync(at(file));
    fs.renameSync(at(file), at(`${file}.kept`));
    const gone = await read();
    expect(`${source}: a missing file is no fault`, gone.unread.length === 0, gone.unread);
    fs.renameSync(at(`${file}.kept`), at(file));
    if (damaged === undefined) continue;
    fs.writeFileSync(at(file), damaged);
    const got = await read();
    expect(`${source}: a damaged file is named`, named(got, source), got.unread);
    fs.writeFileSync(at(file), bytes);
    const after = await read();
    expect(`${source}: and read again once repaired`, same(after), after.unread);
  }

  const preload = pathToFileURL(path.join(ROOT, "ops", "scripts", "lib", "fault-preload.mjs")).href;
  const log = at("faults.log");
  const spawn = (faults: object[], loads: number): Said[] => {
    fs.rmSync(log, { force: true });
    // The preload is an argument, not NODE_OPTIONS: the session reader the feed starts would count its own calls.
    const r = spawnSync(process.execPath, ["--import", preload, "--conditions=react-server", "--import", "tsx", SELF], {
      cwd: path.join(ROOT, "apps", "control-plane"),
      env: { ...process.env, FEED_CHILD: "1", FEED_LOADS: String(loads), DODD_FAULTS: JSON.stringify(faults), DODD_FAULT_LOG: log },
      encoding: "utf8",
      timeout: 60_000,
    });
    const line = r.stdout.split("\n").find((l) => l.startsWith("RESULT "));
    assert.ok(line, `the child gave no result: ${r.stderr.slice(-2000)}`);
    return JSON.parse(line.slice(7)) as Said[];
  };
  /** Once to count the refused calls, then again with just as many, so that the second read finds all allowed. */
  const refused = (name: string, source: string, faults: { op: string; match: string }[]) => {
    spawn(faults.map((f) => ({ ...f, code: "EACCES", times: 1e6 })), 1);
    const lines = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n") : [];
    const [first, second] = spawn(faults.map((f) => ({ ...f, code: "EACCES", times: lines.filter((l) => l.startsWith(`${f.op} `)).length })), 2);
    expect(`${source}: ${name} that is not allowed is named`, named(first!, source), first!.unread);
    expect(`${source}: ${name} is read again once allowed`, same(second!), second!.unread);
  };
  for (const { source, file, folders } of SOURCES) {
    // A transcript is read by the session reader's own process, as a stream: no file call here to refuse.
    if (source !== "sessions") refused("a file", source, [{ op: "readFileSync", match: file }]);
    for (const folder of folders) {
      refused(`the folder ${folder}`, source, [{ op: "readdirSync", match: folder }, ...["statSync", "lstatSync", "readFileSync"].map((op) => ({ op, match: `${folder}/` }))]);
    }
  }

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
