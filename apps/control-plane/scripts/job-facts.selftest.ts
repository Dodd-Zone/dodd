// @selftest react-server
// Self-test: what System > Jobs reads about a job beyond its state (lib/data/job-facts.ts) and a run's whole log
// (lib/data/job-log.ts, GET /api/jobs/<name>/log), over a made-up workspace.
//   - failing is what the filter and the shared counter say; on since, the last run's tokens and the runner;
//   - the run history, the settings and the job definitions: missing, damaged, not allowed, then fine again;
//   - a log of 0 bytes, of 3 MB, with Windows line ends, with a cut character, deleted, refused, and a run of another job.
// Run: node --conditions=react-server --import tsx scripts/job-facts.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { JobState } from "../lib/types";

const child = process.env.FACTS_CHILD;
const root = child ?? fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-facts-")));
process.env.DODD_HOME = root;
process.env.DODD_SCHEDULER = "0";
const at = (...parts: string[]) => path.join(root, ...parts);
const load = () => import("../lib/data/job-facts").then((m) => m.loadJobFacts());

function write(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

const definition = (name: string) => at("extra", "demo", "jobs", name, "config.yaml");
function job(name: string, runner: "claude" | "node") {
  write(definition(name), [
    `name: ${name}`, "description: A made-up job.", "frequency: daily", 'time: "07:00"', "timezone: UTC",
    `display: { name: "${name}", label: "XX", color: "#000000" }`, `runner: ${runner}`, "enabled: false", "managedBy: jobs", `outputs: [.dodd/cache/${name}.json]`,
    ...(runner === "claude" ? ["model: default", "allowedTools: [Read]"] : ["model: none", 'exec: { command: node, args: ["-v"] }', "allowedTools: []"]),
  ].join("\n"));
  if (runner === "claude") write(path.join(path.dirname(definition(name)), "prompt.md"), "Say nothing.\n");
}

if (child) {
  void load().then((facts) => process.stdout.write(JSON.stringify(facts)));
} else {
  write(at("extra", "demo", "dodd.module.yaml"), "name: demo\ndescription: made-up jobs\n");
  job("agent-job", "claude");
  job("script-job", "node");
  job("idle-job", "node");
  const config = at("dodd.config.yaml");
  write(config, "moduleRoots:\n  - extra\n");
  after(async () => {
    (await import("../lib/jobs")).getJobsService().close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const preload = pathToFileURL(fileURLToPath(new URL("../../../ops/scripts/lib/fault-preload.mjs", import.meta.url))).href;
  /** loadJobFacts in a process of its own, where the given file calls are refused. */
  const fresh = (faults: { op: string; match: string }[] = []) => {
    const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", preload, fileURLToPath(import.meta.url)], {
      encoding: "utf8", env: { ...process.env, FACTS_CHILD: root, DODD_FAULTS: JSON.stringify(faults.map((f) => ({ ...f, code: "EACCES", times: 99 }))) },
    });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout) as Awaited<ReturnType<typeof load>>;
  };
  const sources = (facts: Awaited<ReturnType<typeof load>>) => facts.unread.map((u) => u.source);

  test("a run history that is damaged or may not be opened is named; a missing one is empty", () => {
    const db = at(".dodd", "jobs", "run-state.db");
    write(db, "this is no database, only words that are long enough to be refused as a header");
    let facts = fresh();
    assert.deepEqual([facts.jobs, facts.failing, sources(facts)], [{}, 0, ["run history"]]);
    fs.rmSync(db);
    fs.mkdirSync(db); // A file that can't be opened: SQLite has no code of Node's to refuse with.
    assert.deepEqual(sources(fresh()), ["run history"]);
    fs.rmSync(db, { recursive: true });
    facts = fresh();
    assert.deepEqual([facts.jobs["agent-job"], facts.unread], [{ failing: false, onSince: null, lastTokens: null, runner: "agent" }, []]);
    assert.equal(facts.jobs["script-job"]!.runner, "script");
  });

  test("failing, on since and tokens", async () => {
    const { getJobsService, setJobEnabledByName } = await import("../lib/jobs");
    const { listJobsWithState } = await import("@dodd/jobs");
    const { jobStatus } = await import("../lib/job-health");
    const { buildCounts } = await import("@dodd/tasks/counts");
    const svc = getJobsService();
    const store = svc.store;
    const run = (name: string, status: "success" | "failed", tokens: number | null, error: string | null = null) => {
      const id = store.startRun({ jobName: name, trigger: "manual" });
      store.finishRun(id, { status, tokensEstimate: tokens, error });
    };
    // On before anything recorded it: no date, and none guessed from the first run.
    write(config, "moduleRoots:\n  - extra\njobs:\n  agent-job:\n    enabled: true\n");
    run("agent-job", "success", 900);
    run("agent-job", "failed", 400_000);
    store.recordBusyRefusal({ jobName: "agent-job", trigger: "manual" });
    let facts = await load();
    assert.deepEqual(facts.jobs["agent-job"], { failing: true, onSince: null, lastTokens: 400_000, runner: "agent" });

    setJobEnabledByName("script-job", true);
    const since = (await load()).jobs["script-job"]!.onSince!;
    assert.ok(Date.now() - Date.parse(since) < 60_000);
    run("script-job", "failed", 0);
    run("idle-job", "failed", 0); // off: not failing
    facts = await load();
    assert.deepEqual([facts.jobs["script-job"], facts.jobs["idle-job"]!.failing], [{ failing: true, onSince: since, lastTokens: null, runner: "script" }, false]);

    // The filter's rule, and the shared counter's own number.
    const listed = listJobsWithState(svc);
    const filtered = listed.filter((j) => jobStatus({ state: j as JobState }, true).is.includes("failing")).map((j) => j.name).sort();
    assert.deepEqual(Object.entries(facts.jobs).filter(([, f]) => f.failing).map(([name]) => name).sort(), filtered);
    const counts = buildCounts({
      now: new Date(), zone: "UTC", tasks: { items: [] }, waiting: { items: [] },
      jobs: { items: listed.map((j) => ({ job: j.name, label: j.name, enabled: j.enabled && j.managedBy === "jobs", runs: store.recentRuns(j.name, 100).map((r) => ({ ...r, lockBusy: r.error === "refused: run lock busy" })) })) },
    });
    assert.deepEqual([facts.failing, counts.total.failingJobs.now], [2, 2]);

    // A run that reported no tokens, then a skip: the last run that ran says nothing, and an older figure isn't used.
    run("agent-job", "success", null);
    store.recordSkip({ jobName: "agent-job", trigger: "cron", reason: "paused" });
    facts = await load();
    assert.deepEqual([facts.jobs["agent-job"]!.lastTokens, facts.jobs["agent-job"]!.failing], [null, false]);
  });

  test("until a restart the facts go by the definition that runs, as the list does", async () => {
    const { getJobsService, jobsWithState, restartReasons } = await import("../lib/jobs");
    const { discoverJobDefinitions } = await import("@dodd/jobs");
    const { jobStatus } = await import("../lib/job-health");
    const { ROOT, WORKSPACE_ROOT } = await import("../lib/config");
    const failed = (name: string) => {
      const { store } = getJobsService();
      store.finishRun(store.startRun({ jobName: name, trigger: "manual" }), { status: "failed" });
    };
    const both = async () => {
      const { jobs, failing } = await load();
      const names = Object.keys(jobs).filter((name) => jobs[name]!.failing).sort();
      assert.equal(failing, names.length);
      return [names, jobsWithState().filter((j) => jobStatus({ state: j as JobState }, true).is.includes("failing")).map((j) => j.name).sort()];
    };
    failed("script-job");
    assert.deepEqual(await both(), [["script-job"], ["script-job"]]);
    const file = definition("script-job");
    const text = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, text.replace("managedBy: jobs", "managedBy: cowork"));
    const good = fs.readFileSync(config, "utf8");
    job("late-job", "node");
    fs.writeFileSync(config, `${good}  late-job:\n    enabled: true\n`);
    failed("late-job");
    const waits = restartReasons(discoverJobDefinitions(ROOT, WORKSPACE_ROOT).jobs);
    assert.deepEqual([waits.get("script-job"), waits.get("late-job")], ["changed", "added"]);
    assert.deepEqual(await both(), [["script-job"], ["script-job"]], "not the edited one, and not one that nothing runs yet");
    fs.writeFileSync(file, text);
    fs.writeFileSync(config, good);
    fs.rmSync(path.dirname(definition("late-job")), { recursive: true });
  });

  test("settings and job definitions that can't be read are named, and count again once fine", async () => {
    const good = fs.readFileSync(config, "utf8");
    fs.writeFileSync(config, "jobs: [half");
    assert.ok(sources(await load()).includes("settings"));
    fs.writeFileSync(config, good);
    assert.deepEqual(sources(await load()), []);

    const file = definition("idle-job");
    const text = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, "name: idle-job\nrunner: nobody\n");
    let facts = await load();
    assert.deepEqual([facts.unread.map((u) => u.reason), "idle-job" in facts.jobs, "script-job" in facts.jobs], [["A job definition can't be read."], false, true]);
    fs.rmSync(file); // missing: there is no such job
    facts = await load();
    assert.deepEqual([facts.unread, "idle-job" in facts.jobs], [[], false]);
    fs.writeFileSync(file, text);

    const refused = (op: string, match: string) => sources(fresh([{ op, match }]));
    assert.ok(refused("statSync", "dodd.config.yaml").includes("settings"));
    assert.ok(refused("readFileSync", "dodd.config.yaml").includes("settings"));
    assert.deepEqual(refused("readFileSync", "idle-job/config.yaml"), ["job definitions"]);
    assert.deepEqual([...new Set(refused("readdirSync", "demo/jobs"))], ["job definitions"]);
    assert.deepEqual(fresh().unread, []);
    assert.ok(!JSON.stringify(fresh([{ op: "readdirSync", match: "demo/jobs" }])).includes(path.basename(root)), "no path");

    // A file in place of a folder of jobs is damage, not a module without jobs.
    const folder = path.dirname(path.dirname(file));
    fs.renameSync(folder, `${folder}.aside`);
    fs.writeFileSync(folder, "");
    assert.deepEqual([...new Set(sources(fresh()))], ["job definitions"]);
    fs.rmSync(folder);
    fs.renameSync(`${folder}.aside`, folder);
    assert.deepEqual(fresh().unread, []);
  });

  test("a folder of definitions that may not be looked into is counted, not passed over", () => {
    const hidden = (n: string) => `${n} of job definitions can't be read, so jobs may be missing.`;
    const reasons = (facts: Awaited<ReturnType<typeof load>>) => facts.unread.map((u) => u.reason);
    // A pack's jobs folder, a module folder, a root and one job's folder; each fine again afterwards. (Discovery asks
    // with existsSync, which the fault preload can't turn into a "no": the last test does that with real rights.)
    for (const match of ["demo/jobs", "extra/demo", "/extra", "jobs/idle-job"]) {
      assert.ok(reasons(fresh([{ op: "statSync", match }])).includes(hidden("1 folder")), match);
      assert.deepEqual(fresh().unread, [], match);
    }
    assert.ok(reasons(fresh([{ op: "readdirSync", match: "demo/jobs" }])).includes(hidden("1 folder")));

    // A root that the settings name and that isn't there, and a file where a root is named.
    const good = fs.readFileSync(config, "utf8");
    fs.writeFileSync(config, good.replace("  - extra\n", "  - extra\n  - gone\n  - a-file\n"));
    write(at("a-file"), "");
    assert.ok(reasons(fresh()).includes(hidden("2 folders")), "discovery says its own about a file in place of a root");
    fs.writeFileSync(config, good);
    fs.rmSync(at("a-file"));
    // A stray file among modules or jobs is neither.
    write(at("extra", "README.md"), "");
    write(at("extra", "demo", "jobs", "README.md"), "");
    assert.deepEqual(fresh().unread, []);
    fs.rmSync(at("extra", "README.md"));
    fs.rmSync(at("extra", "demo", "jobs", "README.md"));
  });

  test("a link that leads nowhere is there: a module folder, a jobs folder and the settings file are named", () => {
    const names = (facts: Awaited<ReturnType<typeof load>>) => facts.unread.map((u) => u.source);
    const moved = at("moved");
    for (const [target, source] of [[at("extra", "demo"), "job definitions"], [at("extra", "demo", "jobs"), "job definitions"], [config, "settings"]] as const) {
      fs.renameSync(target, moved);
      fs.symlinkSync(at("nowhere"), target, "junction");
      assert.ok(names(fresh()).includes(source), path.basename(target));
      fs.rmSync(target, { recursive: true, force: true });
      fs.renameSync(moved, target);
      assert.deepEqual(fresh().unread, [], path.basename(target));
    }
  });

  const rights = process.platform === "win32" || process.getuid?.() === 0 ? "needs Linux or macOS and a user whom file rights stop" : false;
  test("real rights: a jobs folder without them is named (not on Windows)", { skip: rights }, () => {
    const folder = at("extra", "demo", "jobs");
    for (const [mode, count] of [[0o000, "1 folder"], [0o444, "3 folders"]] as const) {
      fs.chmodSync(folder, mode);
      try {
        const facts = fresh();
        const listed = ["agent-job", "script-job", "idle-job"].filter((name) => name in facts.jobs);
        assert.deepEqual([listed, facts.unread.map((u) => u.reason).includes(`${count} of job definitions can't be read, so jobs may be missing.`)], [[], true], mode.toString(8));
      } finally {
        fs.chmodSync(folder, 0o755);
      }
    }
    assert.deepEqual(fresh().unread, []);
  });

  test("a run's whole log, a part at a time", async () => {
    const { GET } = await import("../app/api/jobs/[name]/log/route");
    const { LOG_PART } = await import("../lib/data/job-log");
    const { getJobsService } = await import("../lib/jobs");
    const store = getJobsService().store;
    const logged = (name: string, content: string | Buffer | null) => {
      const id = store.startRun({ jobName: name, trigger: "manual" });
      const logPath = at("logs", `${id}.log`);
      if (content !== null) {
        write(logPath, "");
        fs.writeFileSync(logPath, content);
      }
      store.finishRun(id, { status: "success", logPath });
      return { id, logPath };
    };
    const get = async (name: string, query: string) => {
      const res = await GET(new Request(`http://localhost/api/jobs/${name}/log${query}`), { params: Promise.resolve({ name }) });
      return { status: res.status, body: await res.json() };
    };
    /** The answer without what it says about the run itself. */
    const part = ({ about: _, path: __, ...body }: Record<string, unknown>) => body;
    const whole = async (name: string, id: number) => {
      const parts: { from: number; next: number | null; size: number; text: string; state: string }[] = [];
      for (let from: number | null = 0; from !== null; ) {
        const { body } = await get(name, `?run=${id}&from=${from}`);
        parts.push(body);
        from = body.next;
      }
      return parts;
    };

    const empty = logged("script-job", "");
    assert.deepEqual(part((await get("script-job", `?run=${empty.id}`)).body), { run: String(empty.id), from: 0, next: null, size: 0, text: "", state: "ok" });

    const { about, path: file } = (await get("script-job", `?run=${empty.id}`)).body;
    assert.deepEqual([about.id, about.outcome, about.trigger, about.deniedTools, file], [empty.id, "completed", "manual", [], empty.logPath], "what the run was, and where its log is");

    // 3 MB of Windows lines with characters of several bytes, and 25 runs since: an old run still has its log.
    const text = Array.from({ length: 30_000 }, (_, i) => `line ${i} ${"é€😀".repeat(10)}\r\n`).join("");
    const big = logged("script-job", text);
    for (let i = 0; i < 25; i++) logged("script-job", "later\n");
    const parts = await whole("script-job", big.id);
    assert.ok(parts.length >= 3 && parts.every((p) => Buffer.byteLength(p.text) <= LOG_PART && p.state === "ok" && p.text.endsWith("\r\n")));
    assert.equal(parts.map((p) => p.text).join(""), text);
    assert.equal(parts[0]!.size, Buffer.byteLength(text));

    // One line longer than a part: cut between two characters, never within one.
    const line = `a${"€".repeat(500_000)}`;
    const long = logged("script-job", line);
    const cut = await whole("script-job", long.id);
    assert.ok(cut.length === 2 && !cut.some((p) => p.text.includes("�")));
    assert.equal(cut.map((p) => p.text).join(""), line);
    // A `from` inside a character moves to the next one.
    assert.deepEqual([(await get("script-job", `?run=${long.id}&from=2`)).body.from], [4]);
    // A file that ends within a character stays readable.
    const torn = logged("script-job", Buffer.from("ok\n€").subarray(0, 5));
    assert.deepEqual([(await get("script-job", `?run=${torn.id}`)).body.state, (await get("script-job", `?run=${torn.id}`)).body.next], ["ok", null]);

    // Keys and passwords are hidden where the log is shown; the file and all else in the log stay as the job wrote them.
    const key = ["gh", "p_", "aB3dE6gH9kLm4TqW".repeat(3).slice(0, 36)].join("");
    const commit = "9f8e7d6c5";
    const plain = [`12:00:01 core 0.66.2 -> 0.66.3 (${commit})`, "/srv/dodd/.dodd/logs/web.log", "GET https://example.test/a?page=2 200", "Error: ENOENT: no such file, open 'x.md'"];
    const wrote = [...plain, `remote: https://user:${key}@example.test/r.git`, `API_TOKEN=${key}`, "last line"].join("\n");
    const kept = logged("script-job", wrote);
    const shown = (await get("script-job", `?run=${kept.id}`)).body.text as string;
    assert.ok(!shown.includes(key) && shown.startsWith(plain.join("\n")) && shown.endsWith("API_TOKEN=•••\nlast line"), shown);
    assert.equal(fs.readFileSync(kept.logPath, "utf8"), wrote);
    const { GET: detail } = await import("../app/api/jobs/[name]/route");
    const { logTail } = await (await detail(new Request("http://localhost/api/jobs/script-job?tail=2"), { params: Promise.resolve({ name: "script-job" }) })).json();
    assert.equal(logTail, "API_TOKEN=•••\nlast line");
    // An answer that says why something failed hides one too.
    const { POST } = await import("../app/api/jobs/[name]/enabled/route");
    const refused = await POST(new Request("http://localhost/api/jobs/x/enabled", { method: "POST", body: JSON.stringify({ enabled: true }) }), { params: Promise.resolve({ name: key }) });
    const { error: why } = await refused.json();
    assert.ok(refused.status === 400 && why.includes("•••") && !why.includes(key), why);
    const { POST: decide } = await import("../app/api/lessons/candidates/route");
    const undecided = await decide(new Request("http://localhost/api/lessons/candidates", { method: "POST", body: JSON.stringify({ cid: key, action: "admit" }) }));
    assert.deepEqual([undecided.status, await undecided.json()], [400, { error: "no candidate •••" }]);
    // In a line longer than a part, wherever the cut falls: in the key, before it, between its name and it. No text is lost.
    for (const back of [0, 1, 5, 20, 39, 40, 41, 50, 60]) {
      const begin = "word ".repeat(300_000).slice(0, LOG_PART - back);
      const one = logged("script-job", `${begin} {"token": "${key}"} ${"word ".repeat(10)}`);
      const read = await whole("script-job", one.id);
      const all = read.map((p) => p.text).join("");
      assert.ok(read.length === 2 && all === `${begin} {"token": "•••"} ${"word ".repeat(10)}`, `${back}: ${all.slice(begin.length - 20)}`);
      // A reading of the end can begin within the key.
      const from = Buffer.byteLength(begin) + 12 + 15;
      assert.ok((await get("script-job", `?run=${one.id}&from=${from}`)).body.text.startsWith('•••"} word'), "the rest of a key is no text to show");
    }

    fs.rmSync(big.logPath);
    assert.deepEqual(part((await get("script-job", `?run=${big.id}`)).body), { run: String(big.id), from: 0, next: null, size: 0, text: "", state: "gone" });
    fs.mkdirSync(big.logPath);
    assert.equal((await get("script-job", `?run=${big.id}`)).body.state, "unreadable");

    const other = logged("agent-job", "secret of another job\n");
    assert.equal((await get("script-job", `?run=${other.id}`)).status, 404);
    assert.equal((await get("script-job", "?run=999999")).status, 404);
    assert.equal((await get("script-job", "?run=..%2Fx")).status, 404);
    assert.equal((await get("no-such-job", "")).status, 404);
    assert.equal((await get("script-job", "?from=-1")).status, 400);
    assert.equal((await get("agent-job", "")).body.text, "secret of another job\n", "without a run: the latest");
    // The history says which runs there are, also of a job whose definition is broken by now.
    const gone = logged("a-job-from-before", "it ran\n");
    assert.equal((await get("a-job-from-before", `?run=${gone.id}`)).body.text, "it ran\n");
  });
}
