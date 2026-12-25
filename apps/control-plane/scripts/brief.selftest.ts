// @selftest react-server
// GET /api/brief and the loader behind it and Needs you (lib/data/needs-you.ts) on made-up workspaces: a job
// history or a question that can't be read is named as not checked, and nothing is then called fine. So are the
// check of the sessions, the check of the releases and a session log. Only what is missing is empty; damaged and
// not allowed are said. Temp folders only. Each workspace is read in its own
// process, as a fresh dashboard would: the run history is opened once per process.
//
//   node --conditions=react-server --import tsx scripts/brief.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);

async function readOne() {
  const { SLOW_READER: slow } = process.env;
  if (slow) process.env.NODE_OPTIONS = `--require ${JSON.stringify(slow)}`; // for the processes this one starts
  const { GET } = await import("../app/api/brief/route");
  const { loadNeedsYou } = await import("../lib/data/needs-you");
  const brief = await (await GET(new Request("http://localhost/api/brief"))).text();
  const { unchecked, jobList } = await loadNeedsYou();
  process.stdout.write(`\nBRIEF ${JSON.stringify({ brief, unchecked, jobs: jobList.length })}\n`);
  process.exit(0);
}

const made: string[] = [];
const temp = (name: string) => { const dir = fs.mkdtempSync(path.join(tmpdir(), `dodd-brief-${name}-`)); made.push(dir); return dir; };
const put = (ws: string, rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const workspace = (files: Record<string, string> = {}) => {
  const ws = temp("ws");
  put(ws, "dodd.config.yaml", "moduleRoots: []\n");
  fs.mkdirSync(path.join(ws, "content"));
  for (const [rel, text] of Object.entries(files)) put(ws, rel, text);
  return ws;
};
const home = temp("home");
const gh = path.join(home, "fake-gh.mjs");
fs.writeFileSync(gh, 'console.log("[]");\n');

const read = (ws: string, more: NodeJS.ProcessEnv = {}): { brief: string; unchecked: string[]; jobs: number } => {
  const env: NodeJS.ProcessEnv = {
    ...process.env, DODD_HOME: ws, DODD_SCHEDULER: "0", DODD_GH_BIN: gh,
    HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), CODEX_HOME: path.join(home, ".codex"), AGY_HOME: path.join(home, ".agy"), ANTIGRAVITY_HOME: path.join(home, ".antigravity"),
  };
  for (const key of ["DODD_STAGING", "DODD_WORKSPACE", "DODD_GH_ACCOUNTS"]) delete env[key];
  Object.assign(env, more);
  const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", SELF, "read"], { env, encoding: "utf8" });
  const line = run.stdout.split("\n").find((l) => l.startsWith("BRIEF "));
  assert.ok(line, `no answer: ${run.stderr.slice(-800)}`);
  return JSON.parse(line.slice(6));
};

let passed = 0;
let failed = 0;
const check = async (name: string, fn: () => unknown) => {
  try {
    await fn();
    passed += 1;
    console.log(`OK   ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}\n${String((err as Error)?.stack ?? err).split("\n").slice(0, 8).join("\n")}`);
  }
};
/** `fn` while the file or folder may not be opened. Where that can't be arranged (root, Windows), nothing is checked. */
const shut = (file: string, fn: () => void) => {
  const mode = fs.statSync(file).mode;
  fs.chmodSync(file, 0);
  try {
    let open = true;
    try { if (fs.statSync(file).isDirectory()) fs.readdirSync(file); else fs.readFileSync(file); } catch { open = false; }
    if (open) console.log(`  --  ${path.basename(file)} can't be shut here`);
    else fn();
  } finally {
    fs.chmodSync(file, mode);
  }
};

async function main() {
  const { askDecision } = await import("@dodd/tasks");
  const asked = (ws: string, question: string) => askDecision(path.join(ws, ".dodd"), { question, options: ["yes", "no"], asked_by: { kind: "session", ref: "made-up-session" } });
  const said = (brief: string, name: string) => new RegExp(`^Not checked: .*\\b${name}\\b`, "m").test(brief) && new RegExp(`could not read: .*\\b${name}\\b`).test(brief);

  await check("missing is empty: no questions folder and no run history yet", () => {
    const { brief, unchecked } = read(workspace());
    assert.deepEqual(unchecked.filter((n) => n === "jobs" || n === "questions"), []);
    assert.doesNotMatch(brief, /Health unknown|Questions waiting|Not checked: .*(jobs|questions)/);
  });

  await check("a damaged question is named as not checked, and the others are still listed", () => {
    const ws = workspace({ ".dodd/decisions/Q-damaged1.json": "{" });
    const alone = read(ws);
    assert.ok(alone.unchecked.includes("questions") && said(alone.brief, "questions"), alone.brief);
    assert.match(alone.brief, /^Questions waiting for an answer: unknown/m);
    assert.doesNotMatch(alone.brief, /^Nothing\.$/m);
    asked(ws, "Ship on Friday?");
    const both = read(ws);
    assert.match(both.brief, /^Questions waiting for an answer: at least 1 \(not all could be read\)$/m);
    assert.match(both.brief, /Ship on Friday\?/);
    assert.ok(said(both.brief, "questions"), both.brief);
  });

  await check("a round of questions that waits is one line; a damaged one is named as not checked", async () => {
    const { askRound } = await import("@dodd/tasks/rounds"), ws = workspace();
    const { id } = askRound(path.join(ws, ".dodd"), { title: "How version 2 starts", settles: "What comes first.", asked_by: { kind: "session", ref: "made-up-session" }, questions: [{ question: "Ship it?", kind: "text" }] });
    const waits = read(ws);
    assert.match(waits.brief, new RegExp(`^Rounds of questions: 1\n- ${id} How version 2 starts \\(0 of 1 answered\\)$`, "m"));
    assert.deepEqual(waits.unchecked.filter((n) => n.includes("questions")), []);
    put(ws, `.dodd/decisions/${id}.json`, "{");
    const damaged = read(ws);
    assert.deepEqual(damaged.unchecked.filter((n) => n.includes("questions")), ["rounds of questions"]);
    assert.ok(said(damaged.brief, "rounds of questions"), damaged.brief);
    assert.match(damaged.brief, /^Rounds of questions: unknown/m);
    assert.doesNotMatch(damaged.brief, /^Nothing\.$|^Questions waiting/m);
  });

  await check("a question, or the questions folder, that may not be opened is named the same way", () => {
    const ws = workspace();
    const q = asked(ws, "Which port?");
    for (const rel of [`.dodd/decisions/${q.id}.json`, ".dodd/decisions"]) {
      shut(path.join(ws, rel), () => {
        const { brief, unchecked } = read(ws);
        assert.ok(unchecked.includes("questions") && said(brief, "questions"), brief);
        assert.match(brief, /^Questions waiting for an answer: unknown/m);
        assert.doesNotMatch(brief, /^Nothing\.$/m);
      });
    }
  });

  await check("a run history that is damaged or may not be opened: job health is unknown, never all healthy", () => {
    const history = ".dodd/jobs/run-state.db";
    const damaged = workspace({ [history]: "this is not a database, and long enough to be read as one\n".repeat(20) });
    const ws = workspace({ [history]: "" });
    const answers = [read(damaged)];
    shut(path.join(ws, history), () => { answers.push(read(ws)); });
    for (const { brief, unchecked, jobs } of answers) {
      assert.ok(unchecked.includes("jobs") && said(brief, "jobs"), brief);
      assert.match(brief, /^Health unknown: job data could not be read\.$/m);
      assert.doesNotMatch(brief, /all healthy|^Nothing\.$/m);
      assert.equal(jobs, 0);
    }
  });

  const sources = (names: string[]) => names.filter((n) => n === "sessions" || n === "releases" || n.startsWith("content/"));
  /** A home of its own for Claude Code, with a transcript folder, so the session reader runs. */
  const claude = () => {
    const dir = temp("claude");
    fs.mkdirSync(path.join(dir, "projects"));
    return dir;
  };
  const script = (name: string, text: string) => {
    const file = path.join(temp("script"), name);
    fs.writeFileSync(file, text);
    return file;
  };

  await check("a session log that can't be read is named, and neither the sessions nor the releases count as failed", () => {
    const log = "content/missions/general/sessions/2026-12-14-broken/summary.md";
    const ws = workspace();
    fs.mkdirSync(path.join(ws, path.dirname(log)), { recursive: true });
    assert.deepEqual(sources(read(ws, { CLAUDE_CONFIG_DIR: claude() }).unchecked), [], "a folder without a summary is nothing to say");
    fs.mkdirSync(path.join(ws, log)); // a folder where the file should be fails on every system
    const damaged = read(ws, { CLAUDE_CONFIG_DIR: claude() });
    assert.deepEqual(sources(damaged.unchecked), [log]);
    assert.ok(damaged.brief.includes(log), damaged.brief);
    fs.rmdirSync(path.join(ws, log));
    put(ws, log, "---\nsession_id: 11111111-2222-4333-8444-555555555555\n---\n");
    shut(path.join(ws, log), () => { assert.deepEqual(sources(read(ws, { CLAUDE_CONFIG_DIR: claude() }).unchecked), [log], "not allowed"); });
  });

  await check("many session logs that can't be read: three are named, the rest are counted, and the brief stays whole", () => {
    const ws = workspace({ "content/missions/2026-12-01-harbour/README.md": '---\ntype: mission\nstatus: active\n---\n\n# Mission: Rebuild the harbour page\n' });
    asked(ws, "Ship on Friday?");
    const log = (n: number) => `content/missions/general/sessions/2026-12-14-a-session-with-quite-a-long-name-of-its-own-${100 + n}/summary.md`;
    for (let n = 0; n < 45; n++) fs.mkdirSync(path.join(ws, log(n)), { recursive: true });
    const { brief, unchecked } = read(ws, { CLAUDE_CONFIG_DIR: claude() });
    assert.deepEqual([sources(unchecked).length, unchecked.at(-1)], [3, "42 more session logs"]);
    for (const part of [/Ship on Friday\?/, /^## Jobs$/m, /^## Sessions/m, /Rebuild the harbour page/, /^Not checked: .*42 more session logs\.$/m]) assert.match(brief, part);
  });

  await check("a check of the sessions that fails is named as not checked", () => {
    // A file where the folder of the dismissed sessions should be.
    const damaged = read(workspace({ ".dodd/sessions/dismissed": "" }), { CLAUDE_CONFIG_DIR: claude() });
    assert.ok(damaged.unchecked.includes("sessions") && said(damaged.brief, "sessions"), damaged.brief);
    assert.doesNotMatch(damaged.brief, /^Every session this week/m);
    const dir = claude();
    shut(path.join(dir, "projects"), () => {
      const { brief, unchecked } = read(workspace(), { CLAUDE_CONFIG_DIR: dir });
      assert.ok(unchecked.includes("sessions") && said(brief, "sessions"), brief);
      assert.doesNotMatch(brief, /^Every session this week/m);
    });
  });

  await check("a session reader that only ran into its time limit is not named", () => {
    const slow = script("slow.cjs", 'if (/claude-sessions\\.cjs$/.test(process.argv[1] ?? "")) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000);\n');
    const started = Date.now();
    const { unchecked } = read(workspace(), { CLAUDE_CONFIG_DIR: claude(), SLOW_READER: slow });
    assert.ok(Date.now() - started >= 4_000, "the reader was held to its limit");
    assert.deepEqual(sources(unchecked), []);
  });

  await check("a check of the releases that fails is named as not checked", () => {
    // No git call is answered: the tags of the core can't be listed.
    const { brief, unchecked } = read(workspace(), { GIT_DIR: path.join(home, "no-repository") });
    assert.ok(unchecked.includes("releases") && said(brief, "releases"), brief);
  });

  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\nbrief selftest: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

if (process.argv[2] === "read") void readOne();
else void main();
