// job_start, job_log and mission_create against a made-up workspace and a made-up dashboard that answers the
// four routes the job tools use, in the dashboard's shapes, on a free loopback port.
//
//   node --import tsx src/job-mission-tools.selftest.ts

import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BRIEF_WORKSPACE_HEADER, localDate, workspaceFingerprint } from "@dodd/tasks";
import { createDoddServer } from "./server.ts";
import { check, pass, total } from "../../../packages/core-lib/src/selftest-check.mjs";

const root = mkdtempSync(join(tmpdir(), "dodd-mcp-jobs-"));
const ws = { contentDir: join(root, "content"), stateDir: join(root, ".dodd") };
mkdirSync(ws.contentDir, { recursive: true });

// --- the made-up dashboard ---
type Run = { id: number; outcome: string; error: string | null; log: string; state: "ok" | "gone" | "unreadable"; lockBusy?: boolean };
const job = (id: string, runner: string, enabled: boolean, more: object = {}) => ({
  id,
  state: { runner, enabled, ...(runner === "claude" ? { agent: { model: "some-model" } } : {}) },
  ...more,
});
const jobs = [
  job("sweep", "node", true),
  job("off-sweep", "node", false),
  job("digest", "claude", true),
  job("slow", "node", true),
  job("busy", "node", true),
  job("gone-log", "node", true),
  job("blind", "node", true), // runs, and then its record of runs can't be read
  job("garbled", "node", true), // the trigger's answer can't be read
  job("dark", "node", true), // the trigger hangs, and then the record can't be read
  job("quiet", "node", true), // has an earlier run; the trigger hangs and records nothing
  job("crowded", "node", true), // the trigger hangs, and a second start is refused meanwhile
  job("only-refused", "node", true),
  job("same", "node", true), // is running already
  job("errs", "node", true), // runs, and the trigger answers with an error
  job("errs-early", "node", true), // the trigger answers with an error, and nothing is recorded
  job("odd", "node", true), // the trigger answers JSON of another shape
  job("odd-log", "node", true), // runs, and then its log route answers JSON of another shape
  { id: "broken", state: null, invalid: "job.yaml: runner is missing" },
  { id: "left-over", state: null, orphan: true },
];
const runs = new Map<string, Run[]>([["gone-log", [{ id: 1, outcome: "failed", error: "it stopped", log: "", state: "gone" }]]]);
runs.set("quiet", [{ id: 500, outcome: "completed", error: null, log: "an earlier run\n", state: "ok" }]);
// What the dashboard records of a start that was refused because another job held the run lock: no log.
const refusal = (id: number): Run => ({ id, outcome: "failed", error: "another run holds the lock", log: "", state: "gone", lockBusy: true });
runs.set("busy", [{ id: 600, outcome: "completed", error: null, log: "it ran\n", state: "ok" }]);
runs.set("only-refused", [refusal(700)]);
runs.set("same", [{ id: 900, outcome: "running", error: null, log: "", state: "gone" }]);
const misshapen = new Set<string>(); // jobs whose log route answers JSON of another shape
const triggered: string[] = [];
let mode: "ok" | "staging" | "other-workspace" | "not-json" | "slow-brief" = "ok";
let nextRun = 1;
let settingsSaid: string | null = "It is not valid YAML at line 2, column 1.";
const held: http.ServerResponse[] = [];
const unreadable = new Set<string>(); // jobs whose record of runs can't be read

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const send = (status: number, value: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json", connection: "close", ...headers });
    res.end(typeof value === "string" ? value : JSON.stringify(value));
  };
  if (url.pathname === "/api/brief" && mode === "slow-brief") return void held.push(res);
  if (url.pathname === "/api/brief") return send(200, "brief", { [BRIEF_WORKSPACE_HEADER]: mode === "other-workspace" ? "another" : workspaceFingerprint(ws) });
  if (url.pathname === "/api/workspace-config") return settingsSaid === null ? send(500, "<html>") : send(200, { path: "/a/machine/dodd.config.yaml", error: settingsSaid });
  if (url.pathname === "/api/jobs") return mode === "not-json" ? send(500, "<html>") : send(200, jobs);
  const detail = /^\/api\/jobs\/([^/]+)$/.exec(url.pathname);
  if (detail) return send(200, { recent: [...(runs.get(detail[1]) ?? [])].reverse().map((r) => ({ id: r.id })) });
  const [, name, what] = /^\/api\/jobs\/([^/]+)\/(log|trigger)$/.exec(url.pathname) ?? [];
  if (what === "log") {
    if (misshapen.has(name)) return send(200, {});
    if (unreadable.has(name)) return send(500, { error: "The record of job runs can't be read." });
    const id = url.searchParams.get("run");
    const all = runs.get(name) ?? [];
    const run = id === null ? all.at(-1) : all.find((r) => String(r.id) === id);
    if (!run) return send(404, { error: "no run" });
    const bytes = Buffer.from(run.log);
    // Cut into parts as the dashboard's readLogPart cuts them: at most 1 MiB from `from`, up to a line's end.
    const from = Number(url.searchParams.get("from") ?? 0);
    let end = Math.min(bytes.length, from + 1024 * 1024);
    if (end < bytes.length && bytes.lastIndexOf(10, end - 1) >= from) end = bytes.lastIndexOf(10, end - 1) + 1;
    return send(200, { run: String(run.id), about: { outcome: run.outcome, lockBusy: run.lockBusy === true, startedAt: "2026-01-01T00:00:00Z", error: run.error }, size: bytes.length, next: end < bytes.length ? end : null, text: bytes.subarray(from, end).toString(), state: run.state, path: "/a/machine/path.log" });
  }
  if (what === "trigger" && req.method === "POST") {
    if (mode === "staging") return send(409, { error: "This is the staging dashboard: the job runs against the staging copy, but anything it sends is real.", staging: true });
    if (name === "quiet") return void held.push(res);
    if (name === "crowded") {
      runs.set(name, [refusal(800)]);
      return void held.push(res);
    }
    if (name === "busy") runs.get(name)!.push(refusal(601));
    if (name === "same") return (runs.get(name)!.push(refusal(901)), send(200, { job: name, ran: false, result: null, run: null }));
    if (name === "errs-early") return send(400, { error: "database or disk is full" });
    if (name === "odd") return send(200, "null");
    if (name === "busy") return send(200, { job: name, ran: false, result: null, run: null });
    triggered.push(name);
    const run: Run = { id: nextRun++, outcome: name === "slow" ? "running" : "completed", error: null, log: `${name} began\n${name} ended\n`, state: "ok" };
    // As the real routes: a run that has not ended has no log file yet.
    if (name === "slow") Object.assign(run, { log: "", state: "gone" });
    runs.set(name, [...(runs.get(name) ?? []), run]);
    if (name === "slow") return void held.push(res);
    if (name === "blind") unreadable.add(name);
    if (name === "dark") return void (unreadable.add(name), held.push(res));
    if (name === "garbled") return send(200, "<html>");
    if (name === "errs") return send(400, { error: "database or disk is full" });
    if (name === "odd-log") misshapen.add(name);
    return send(200, { job: name, ran: true, result: {}, run: run.id });
  }
  send(404, { error: "no such route" });
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const dashboardUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

async function connect(url: string) {
  const mcp = createDoddServer(ws, { jobs: { dashboardUrl: url, waitMs: 300, askMs: 1500 } });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await mcp.connect(st);
  const client = new Client({ name: "selftest", version: "0" });
  await client.connect(ct);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text?: string }[] };
    const text = r.content[0]?.text ?? "";
    let value: any = text;
    try {
      value = JSON.parse(text);
    } catch {
      /* the SDK's own refusals are plain text */
    }
    return { refused: r.isError === true, value };
  };
  return Object.assign(call, { tools: async () => (await client.listTools()).tools });
}

try {
  const call = await connect(dashboardUrl);
  const start = (name: string, more: object = {}) => call("job_start", { name, ...more });

  // --- job_start ---
  let r = await start("sweep");
  check("job_start runs a job through the dashboard's Run now", !r.refused && r.value.run === 1 && r.value.outcome === "completed" && !r.value.note && triggered.join() === "sweep", r);
  r = await start("off-sweep", { confirm_tokens: true });
  check("a switched-off job is not started, and the refusal names Run now on the page Jobs", r.refused && /switched off.*Run now on the page Jobs/.test(r.value.error) && !triggered.includes("off-sweep"), r);
  r = await start("digest");
  check("a job that costs tokens is refused without confirm_tokens, and the refusal names the field", r.refused && /costs tokens.*some-model.*confirm_tokens: true/.test(r.value.error) && !triggered.includes("digest"), r);
  r = await start("digest", { confirm_tokens: false });
  check("confirm_tokens: false is no yes", r.refused && !triggered.includes("digest"), r);
  r = await start("digest", { confirm_tokens: true });
  check("with confirm_tokens: true it starts", !r.refused && triggered.includes("digest"), r);
  const before = triggered.length;
  r = await start("sweeper");
  check("a wrong name is refused and the jobs are named, without left-over report folders", r.refused && /no job sweeper/.test(r.value.error) && r.value.jobs.includes("sweep") && r.value.jobs.includes("broken") && !r.value.jobs.includes("left-over") && triggered.length === before, r);
  r = await start("broken");
  check("a damaged job definition is named and not started", r.refused && /runner is missing/.test(r.value.error) && triggered.length === before, r);
  r = await start("busy");
  check("a busy run lock reads as nothing started", r.refused && /another job is running/.test(r.value.error), r);
  r = await start("slow");
  check("a long job answers that it runs, with its run number", !r.refused && r.value.outcome === "running" && typeof r.value.run === "number", r);
  r = await start("blind");
  check("a job that runs is answered with its run, though its log can't be read", !r.refused && r.value.job === "blind" && typeof r.value.run === "number" && /can't be read/.test(r.value.note), r);
  r = await start("garbled");
  check("an answer of the trigger that can't be read is not called a busy lock", !r.refused && r.value.job === "garbled" && typeof r.value.run === "number", r);
  r = await start("dark");
  check("with a record that can't be read it is not known whether the job started", r.refused && /not known whether dark started/.test(r.value.error) && !/no new run/.test(r.value.error), r);
  r = await start("dark");
  check("with a record that can't be read before the start nothing is started", r.refused && /Nothing was started: the record of runs can't be read/.test(r.value.error) && triggered.filter((n) => n === "dark").length === 1, r);
  r = await start("quiet");
  check("an earlier run is not taken for the one that was asked for", r.refused && /not known whether quiet started.*no new run yet/.test(r.value.error), r);
  r = await start("crowded");
  check("a start that was refused meanwhile is not taken for the new run", r.refused && /not known whether crowded started/.test(r.value.error), r);
  r = await call("job_log", { name: "slow" });
  check("job_log of a job that still runs is no error", !r.refused && r.value.outcome === "running" && typeof r.value.run === "number" && r.value.started && r.value.note === "The job still runs. Its log can be read when it has ended." && !("log" in r.value), r);
  r = await start("same");
  check("a job that runs already is said to run, without the advice to try again", r.refused && /same is running already \(run 900\)/.test(r.value.error) && !/try again/i.test(r.value.error), r);
  r = await start("errs");
  check("an error of the trigger after a run is not told as not started", !r.refused && typeof r.value.run === "number" && /disk is full/.test(r.value.note), r);
  r = await start("errs-early");
  check("an error of the trigger with no run recorded is not known", r.refused && /not known whether errs-early started.*disk is full/.test(r.value.error) && !/not started/.test(r.value.error), r);
  r = await start("odd");
  check("an answer of the trigger of another shape is not known", r.refused && /not known whether odd started/.test(r.value.error), r);
  r = await start("odd-log");
  check("a log of another shape after a start gives no raw error", !r.refused && typeof r.value.run === "number" && /can't be read/.test(r.value.note), r);
  r = await call("job_log", { name: "odd-log" });
  check("job_log says in words that an answer of another shape can't be read", r.refused && /can't be read/.test(r.value.error ?? ""), r);
  mode = "slow-brief";
  r = await start("sweep");
  check("a slow dashboard is said to be slow, not to be off", r.refused && /slow/.test(r.value.error) && !/dodd start/.test(r.value.error), r);
  mode = "ok";
  const config = join(root, "dodd.config.yaml");
  writeFileSync(config, "jobs: [\n");
  const unstarted = triggered.length;
  r = await start("sweep");
  check("with a damaged dodd.config.yaml not even a script job is started, and the place is named", r.refused && /Nothing was started: dodd\.config\.yaml can't be used.*: It is not valid YAML at line 2, column 1\. /.test(r.value.error) && !JSON.stringify(r.value).includes("dodd-mcp-jobs-") && triggered.length === unstarted, r);
  r = await start("job-of-a-pack", { confirm_tokens: true });
  check("nor is a job of a pack said not to be there, since the list lacks them then", r.refused && /dodd\.config\.yaml can't be used/.test(r.value.error) && triggered.length === unstarted, r);
  settingsSaid = "EACCES: permission denied, open '/a/machine/dodd.config.yaml'";
  r = await start("sweep");
  check("a file that can't be opened is named without its path", r.refused && /: EACCES: permission denied\. The user/.test(r.value.error) && !r.value.error.includes("machine"), r);
  settingsSaid = "EISDIR: illegal operation on a directory, read";
  r = await start("sweep");
  check("a reason without a full stop gets one", r.refused && /: EISDIR: illegal operation on a directory, read\. The user/.test(r.value.error), r);
  settingsSaid = null;
  r = await start("sweep");
  check("without the dashboard's reason it still says which file", r.refused && /dodd\.config\.yaml can't be used, so it isn't known which jobs are switched off\. The user/.test(r.value.error) && triggered.length === unstarted, r);
  rmSync(config);
  const tools = await call.tools();
  const hints = (name: string) => tools.find((t) => t.name === name)?.annotations;
  check("the tools say what they may do", hints("job_start")?.openWorldHint === true && hints("job_start")?.readOnlyHint === false && hints("mission_create")?.destructiveHint === false && hints("roadmap_create")?.destructiveHint === false, tools.filter((t) => /job_|_create/.test(t.name)).map((t) => [t.name, t.annotations]));
  mode = "staging";
  r = await start("sweep");
  check("the staging dashboard's question is left to the user", r.refused && /Nothing was started: this is the staging dashboard, where the user/.test(r.value.error) && triggered.filter((n) => n === "sweep").length === 1, r);
  mode = "not-json";
  r = await start("sweep");
  check("an answer that can't be read is a refusal", r.refused && /can't be read/.test(r.value.error), r);
  mode = "other-workspace";
  r = await start("sweep");
  const other = await call("job_log", { name: "sweep" });
  check("a dashboard of another workspace is asked for nothing", r.refused && other.refused && /does not serve this workspace/.test(r.value.error) && triggered.filter((n) => n === "sweep").length === 1, r);
  mode = "ok";
  const closed = await (await connect("http://127.0.0.1:1"))("job_start", { name: "sweep" });
  check("without a dashboard the refusal says what to start", closed.refused && /dodd start/.test(closed.value.error), closed);

  // --- job_log ---
  r = await call("job_log", { name: "sweep" });
  check("job_log gives the latest run's log, and no machine path", !r.refused && r.value.log === "sweep began\nsweep ended" && r.value.outcome === "completed" && !JSON.stringify(r.value).includes("machine"), r);
  r = await call("job_log", { name: "sweep", lines: 1 });
  check("lines takes the end", r.value.log === "sweep ended" && r.value.earlier_lines_left_out === true, r);
  runs.get("sweep")!.push({ id: 90, outcome: "completed", error: null, log: `${"an early line\n".repeat(100_000)}the last line\n`, state: "ok" });
  r = await call("job_log", { name: "sweep", lines: 2 });
  check("of a long log the end is read", r.value.log === "an early line\nthe last line" && r.value.earlier_lines_left_out === true, r);
  runs.set("one-line", [{ id: 870, outcome: "completed", error: null, log: `${"long ".repeat(6_000)}end of it\n`, state: "ok" }]);
  r = await call("job_log", { name: "one-line" });
  check("of one very long line the last 20,000 characters are handed over", !r.refused && r.value.log.length === 20_000 && r.value.log.endsWith("end of it") && r.value.earlier_lines_left_out === true, r.value.log?.length);
  r = await call("job_log", { name: "sweep", run: 1 });
  check("an older run by its number", r.value.run === 1 && r.value.log.endsWith("sweep ended"), r);
  r = await call("job_log", { name: "sweep", run: 4242 });
  check("a run there is not", r.refused && /no run 4242/.test(r.value.error), r);
  r = await call("job_log", { name: "broken" });
  check("a job that never ran", r.refused && /has not run yet/.test(r.value.error), r);
  for (const name of ["sweeper", ".."]) {
    r = await call("job_log", { name });
    check(`job_log with the wrong name ${name} names the jobs`, r.refused && r.value.jobs?.includes("sweep"), r);
  }
  r = await call("job_log", { name: "gone-log" });
  check("a log file that is gone is said, with how the run ended", r.refused && /is gone/.test(r.value.error) && r.value.run_error === "it stopped", r);

  r = await call("job_log", { name: "busy" });
  check("job_log passes over a refused start and names it", !r.refused && r.value.run === 600 && r.value.log === "it ran" && /run 601.*refused/i.test(r.value.note), r);
  r = await call("job_log", { name: "busy", run: 601 });
  check("a refused start asked for by number is named as one", r.refused && /601.*refused.*nothing ran/.test(r.value.error), r);
  r = await call("job_log", { name: "only-refused" });
  check("a job with only refused starts is said to have run nothing", r.refused && /700.*refused.*nothing ran/.test(r.value.error), r);

  // Put together here, so that no credential-shaped text stands in this file.
  const token = ["gh", "p_", "a1".repeat(18)].join("");
  const secret = "zq7".repeat(5);
  runs.set("leaky", [{ id: 850, outcome: "failed", error: `refused ${token}`, log: `pushing with ${token}\n${["pass", "word"].join("")}=${secret}\ndone\n`, state: "ok" }]);
  r = await call("job_log", { name: "leaky" });
  check("credentials in a log and in a run's error are not handed to the agent", !r.refused && !JSON.stringify(r.value).includes(token) && !JSON.stringify(r.value).includes(secret) && /pushing with \[redacted:token-github\]/.test(r.value.log) && r.value.log.endsWith("done"), r);
  runs.get("leaky")![0].state = "gone";
  r = await call("job_log", { name: "leaky" });
  check("nor in the error of a run whose log is gone", r.refused && !JSON.stringify(r.value).includes(token) && /refused \[redacted:token-github\]/.test(r.value.run_error), r);

  // --- mission_create ---
  const missions = join(ws.contentDir, "missions");
  const day = localDate();
  const folders = () => (existsSync(missions) ? readdirSync(missions).sort() : []);
  r = await call("mission_create", { title: 'Fix the "login":\nfor good', objective: "People get in." });
  const made = `${day}-fix-the-login-for-good`;
  const readme = !r.refused ? readFileSync(join(missions, made, "README.md"), "utf8") : "";
  check("mission_create makes a folder and a draft README", r.value.mission === made && /^---\ntype: mission\nschema_version: 1\nstatus: draft\n/.test(readme) && readme.includes('title: "Fix the \\"login\\": for good"') && readme.includes("People get in."), r);
  writeFileSync(join(missions, made, "README.md"), "a person's own words\n");
  r = await call("mission_create", { title: "Fix the login for good" });
  check("an existing mission is never written over", r.refused && /exists already/.test(r.value.error) && readFileSync(join(missions, made, "README.md"), "utf8") === "a person's own words\n", r);
  mkdirSync(join(missions, `${day}-empty-folder`));
  r = await call("mission_create", { title: "Empty folder" });
  check("not over an empty folder either", r.refused && readdirSync(join(missions, `${day}-empty-folder`)).length === 0, r);
  const kept = folders();
  for (const args of [{ title: "A title", slug: "../out" }, { title: "A title", slug: "Big Letters" }, { title: "Ձեռք" }, { title: "A title", project: "NOPE" }]) {
    r = await call("mission_create", args);
    check(`refused, nothing written: ${JSON.stringify(args)}`, r.refused && /Nothing was written/.test(r.value.error) && folders().join() === kept.join(), r);
  }
  mkdirSync(join(ws.contentDir, "tasks"), { recursive: true });
  writeFileSync(join(ws.contentDir, "tasks", "settings.yaml"), "projects:\n  - key: WEB\n    name: Website\n");
  r = await call("mission_create", { title: "New front page", project: "website" });
  check("a project is stored by its key", !r.refused && readFileSync(join(missions, `${day}-new-front-page`, "README.md"), "utf8").includes('project: "WEB"'), r);
  r = await call("mission_create", { title: "Another one", project: "NOPE" });
  check("a wrong project is answered with the projects there are", r.refused && r.value.projects?.includes("WEB"), r);
  writeFileSync(join(ws.contentDir, "tasks", "settings.yaml"), "projects: [\n");
  const whole = folders();
  r = await call("mission_create", { title: "With a damaged file", project: "WEB" });
  check("with damaged settings a mission with a project is not written", r.refused && /Nothing was written: the projects can't be read/.test(r.value.error) && !JSON.stringify(r.value).includes("dodd-mcp-jobs-") && folders().join() === whole.join(), r);
  r = await call("roadmap_create", { title: "With a damaged file", project: "WEB", streams: [{ id: "s", title: "S" }] });
  check("nor a roadmap", r.refused && /Nothing was written: the projects can't be read/.test(String(r.value)) && !String(r.value).includes("dodd-mcp-jobs-"), r);
  r = await call("mission_create", { title: "   ", slug: "blank" });
  check("a title of blanks is refused", r.refused && /needs a title/.test(r.value.error) && folders().join() === whole.join(), r);
  check("nothing half made is left", !folders().some((f) => f.startsWith("_")), folders());

  renameSync(missions, `${missions}-kept`);
  writeFileSync(missions, "a file\n");
  r = await call("mission_create", { title: "No folder to read" });
  check("a missions folder that can't be read is a refusal without a machine path", r.refused && /Nothing was written: .*missions.*\([A-Z]+\)/.test(r.value.error ?? "") && !JSON.stringify(r.value).includes("dodd-mcp-jobs-"), r);
  rmSync(missions);
  renameSync(`${missions}-kept`, missions);

  // A move that is refused for a moment, as while another program holds the new file, is tried again.
  const once = fs.renameSync;
  let held2 = 2;
  fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
    if (String(to).endsWith(`${day}-for-a-moment`) && held2-- > 0) throw Object.assign(new Error("held"), { code: "EPERM" });
    once(from, to);
  }) as typeof fs.renameSync;
  syncBuiltinESMExports();
  try {
    r = await call("mission_create", { title: "For a moment" });
  } finally {
    fs.renameSync = once;
    syncBuiltinESMExports();
  }
  check("a move that is refused for a moment is tried again", !r.refused && existsSync(join(missions, `${day}-for-a-moment`, "README.md")), r);
  mkdirSync(join(missions, "usual"));
  check("a new mission's folder has the usual rights", statSync(join(missions, `${day}-for-a-moment`)).mode === statSync(join(missions, "usual")).mode);

  // A move that fails leaves no half made folder behind.
  const rename = fs.renameSync;
  fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
    if (String(to).endsWith(`${day}-held-back`)) throw Object.assign(new Error("held"), { code: "EPERM" });
    rename(from, to);
  }) as typeof fs.renameSync;
  syncBuiltinESMExports();
  try {
    r = await call("mission_create", { title: "Held back" });
  } finally {
    fs.renameSync = rename;
    syncBuiltinESMExports();
  }
  check("a mission that can't be moved into place leaves nothing half made", r.refused && /Nothing was written.*EPERM/.test(r.value.error) && !folders().some((f) => f.startsWith("_") || f.endsWith("held-back")), [r, folders()]);

  // --- task_get with comments that can't all be read ---
  rmSync(join(ws.contentDir, "tasks", "settings.yaml")); // damaged just above
  const task = (await call("task_create", { title: "Has comments" })).value;
  await call("task_comment", { id: task.id, text: "still readable" });
  const own = join(ws.contentDir, "tasks", "comments", `${task.id}.jsonl`);
  r = await call("task_get", { id: task.id });
  check("task_get says nothing of problems when there are none", !r.refused && r.value.comments.length === 1 && !("comment_problems" in r.value), r);
  writeFileSync(own, `${readFileSync(own, "utf8")}{ half a line\n`);
  r = await call("task_get", { id: task.id });
  check("a torn line is named beside the comments that can be read", !r.refused && r.value.comments.length === 1 && r.value.comment_problems?.join() === `One line of content/tasks/comments/${task.id}.jsonl can't be read.`, r);
  // A folder where the file should be can't be read on any system.
  const left = join(ws.contentDir, ".trash", "tasks", "comments", `${task.id}.jsonl`);
  mkdirSync(left, { recursive: true });
  r = await call("task_get", { id: task.id });
  check("a file left in the trash that can't be read doesn't fail task_get", !r.refused && r.value.title === "Has comments" && r.value.comments?.length === 1 && r.value.comment_problems?.some((p: string) => p.startsWith(`content/.trash/tasks/comments/${task.id}.jsonl can't be read`)), r);
  rmSync(own);
  mkdirSync(own);
  r = await call("task_get", { id: task.id });
  check("with no comment readable there is no empty list, and no machine path", !r.refused && r.value.title === "Has comments" && !("comments" in r.value) && r.value.comment_problems?.length === 2 && !JSON.stringify(r.value.comment_problems).includes("dodd-mcp-jobs-"), r);

  // --- roadmap_create, as an agent calls it (its rules are tested in @dodd/roadmaps) ---
  const plan = { title: "New shop", slug: "shop", streams: [{ id: "web", title: "Web", mission: made, phases: [{ title: "One", items: [{ id: "W-1", title: "Page" }] }] }] };
  const roadmaps = join(ws.contentDir, "roadmaps");
  r = await call("roadmap_create", plan);
  check("roadmap_create makes it with its stream", !r.refused && r.value.slug === "shop" && r.value.steps === 1 && existsSync(join(roadmaps, "shop", "streams", "web.yaml")), r);
  r = await call("roadmap_create", plan);
  check("an existing roadmap is refused", r.refused && /exists already/.test(String(r.value)), r);
  r = await call("roadmap_create", { ...plan, slug: "other", streams: [{ id: "web", title: "Web", mission: "2026-nope" }] });
  check("a wrong mission is answered with the missions there are", r.refused && String(r.value).includes(made) && !existsSync(join(roadmaps, "other")), r);
  writeFileSync(join(roadmaps, "shop", "roadmap.yaml"), "streams: [\n");
  const stream = readFileSync(join(roadmaps, "shop", "streams", "web.yaml"), "utf8");
  r = await call("roadmap_step_update", { slug: "shop", stream: "web", step_id: "W-1", status: "doing" });
  const synced = await call("roadmap_sync", { slug: "shop" });
  check("with a damaged roadmap file a step update and a sync are refused and write nothing", r.refused && synced.refused && /roadmap\.yaml/.test(String(r.value)) && /roadmap\.yaml/.test(String(synced.value)) && readFileSync(join(roadmaps, "shop", "streams", "web.yaml"), "utf8") === stream, [r, synced]);
  r = await call("roadmap_create", { ...plan, title: "Second", slug: "second" });
  check("another damaged roadmap stops no new one", !r.refused, r);
} finally {
  for (const res of held) res.destroy();
  server.closeAllConnections();
  server.close();
  rmSync(root, { recursive: true, force: true });
}

console.log(`job and mission tools selftest: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
