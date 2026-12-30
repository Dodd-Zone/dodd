// claude-runner selftest. Covers the three things that can be verified without
// spending tokens or needing a live job:
//   1. build-args against the REAL job configs (job-config -> runner integration)
//   2. the PID-aware lock (held / release / stale reclaim)
//   3. spawn/capture/timeout plumbing via `claude --version` (no tokens, no auth)
//
//   pnpm --filter @dodd/claude-runner selftest

import { join } from "node:path";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { repoRootFrom } from "@dodd/core-lib";
import { discoverModules } from "@dodd/job-config";
import { NIGHTS, atMoment, inZone } from "../../core-lib/src/night-clock.mjs";
import { buildClaudeInvocation } from "./build-args.ts";
import { spawnCapture, parseClaudeJson, interpretSpawnResult } from "./run.ts";
import { findExecutable } from "./windows-job.ts";
import { acquireLock, releaseLock, isHeld, readLock, clearStaleLock } from "./lock.ts";

const repoRoot = repoRootFrom(import.meta.url);

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = ""): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail ? "  (" + detail + ")" : ""}`);
}

// Shapes the core's modules do not have (a trusted fixed-prompt job and a node
// job owned by an external scheduler) come from the services/jobs fixtures, so
// this passes in a core checkout with no pack.
const fx = discoverModules({ moduleRoots: [join(repoRoot, "services", "jobs", "fixtures", "modules")], codeRoot: repoRoot });
const fxByName = (n: string) => fx.jobs.find((j) => j.name === n)!;

// --- 1. build-args against real configs ---
const daily = fxByName("daily-briefing");
const inv = buildClaudeInvocation(daily, { repoRoot, date: "2026-06-10" });
const codexInv = buildClaudeInvocation({ ...daily, agentHarness: "codex", reasoningEffort: "high", model: "test-model" }, { repoRoot });
check("Codex invocation uses read-only mode and configured model and effort", codexInv.args.includes("read-only") && codexInv.args.includes("test-model") && codexInv.args.includes("model_reasoning_effort=high"));
const effortInv = buildClaudeInvocation({ ...daily, reasoningEffort: "high" }, { repoRoot });
check("Claude invocation forwards effort", effortInv.args.includes("--effort") && effortInv.args.includes("high"));
const codexEvents = [
  JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "report" } }),
  JSON.stringify({ type: "turn.completed", usage: { input_tokens: 12, output_tokens: 3 } }),
].join("\n");
const codexResult = interpretSpawnResult({ exitCode: 0, stdout: codexEvents, stderr: "", durationMs: 1, timedOut: false, logPath: "" }, "codex");
check("Codex events yield the report and usage", codexResult.status === "success" && codexResult.outputText === "report" && codexResult.tokensEstimate === 15);
const deniedCodex = interpretSpawnResult({ exitCode: 0, stdout: codexEvents, stderr: 'exec_command failed: CreateProcess { message: "Rejected(denied)" }', durationMs: 1, timedOut: false, logPath: "" }, "codex");
check("Codex command rejection flags the run as degraded", deniedCodex.degraded && deniedCodex.permissionDenials.includes("exec_command"));
const codexWarning = (stderr: string) => interpretSpawnResult({ exitCode: 0, stdout: codexEvents, stderr, durationMs: 1, timedOut: false, logPath: "" }, "codex").warning;
const deniedText = "completed with 1 permission denial(s): exec_command — output may be incomplete";
check("Codex error text: a rejection gives the same warning wherever its line stands", ["", "starting\n", "exec_command failed: exit 1\r\n"].every((before) => codexWarning(`${before}ERROR exec_command failed: CreateProcess { message: "Rejected(denied)" }\nlater\n`) === deniedText));
check("Codex error text: another failure, or a rejection on another line, gives no warning", ["", "exec_command failed: exit 1", "Rejected(x) exec_command failed: exit 1", "exec_command failed:\nRejected(x)"].every((stderr) => codexWarning(stderr) === undefined));
const joined = inv.args.join(" ");
check("scoped job -> dontAsk", inv.permissionMode === "dontAsk" && joined.includes("--permission-mode dontAsk"));
check("scoped job authorizes Write via Edit(<scope>)", inv.args.some((a) => a.includes("Edit(content/ops-runs/daily-briefing/**)")));
check("scoped job does NOT use bare Write(...) rule", !joined.includes("Write(content"));
check("invocation adds --add-dir <repoRoot>", inv.args.includes("--add-dir") && inv.args.includes(repoRoot));
check("invocation uses --output-format json", joined.includes("--output-format json"));
check("no --model when model: default", !inv.args.includes("--model"));
check("prompt references the job's prompt.md", inv.args.some((a) => a.includes("modules/briefing/jobs/daily-briefing/prompt.md")));
check("cwd is repoRoot", inv.cwd === repoRoot);
check("timeout derived from timeoutMin", inv.timeoutMs === daily.timeoutMin * 60_000);

// Capabilities: mapped tool IDs from the jobs service are appended to allowedTools.
const cinv = buildClaudeInvocation(daily, { repoRoot, date: "2026-10-21", extraAllowedTools: ["mcp__x__y"] });
const toolsArg = cinv.args[cinv.args.indexOf("--allowedTools") + 1] ?? "";
check(
  "extraAllowedTools are appended after the job's own allowedTools",
  toolsArg === [...daily.allowedTools, "mcp__x__y"].join(","),
  toolsArg,
);
const pinv = buildClaudeInvocation(daily, { repoRoot, date: "2026-10-21", promptPath: ".dodd/jobs/prompts/daily-briefing.md" });
check("promptPath overrides the definition's prompt.md", pinv.args[1].startsWith("Read the file .dodd/jobs/prompts/daily-briefing.md "));

// Workspace elsewhere (DODD_HOME): cwd follows the workspace, the prompt is read
// from the code root by absolute path, and both roots are added.
const ws = join(repoRoot, "..", "jarvis-workspace-selftest");
const winv = buildClaudeInvocation(daily, { repoRoot, workspaceRoot: ws, date: "2026-06-10" });
check("separate workspace -> cwd is the workspace", winv.cwd === ws);
check("separate workspace -> --add-dir for both roots", winv.args.includes(ws) && winv.args.includes(repoRoot));
check(
  "separate workspace -> prompt path is absolute under the code root",
  winv.args.some((a) => a.includes(`${repoRoot.replace(/\\/g, "/")}/services/jobs/fixtures/modules/briefing/jobs/daily-briefing/prompt.md`)),
);

const trusted = fxByName("ext-monitor");
const binv = buildClaudeInvocation(trusted, { repoRoot });
check("trustedFixedPrompt job -> bypassPermissions", binv.permissionMode === "bypassPermissions");
check("trusted job keeps Bash in allowlist", binv.args.some((a) => a.split(",").includes("Bash")));

const pulse = fxByName("ext-pulse"); // runner: node
let threw = false;
try {
  buildClaudeInvocation(pulse, { repoRoot });
} catch {
  threw = true;
}
check("runner: node job is rejected (runs its script directly, not claude -p)", threw);

// --- 2. lock ---
const lockDir = mkdtempSync(join(tmpdir(), "clrun-lock-"));
const lockPath = join(lockDir, "jobs.lock");
check("acquire on free path", acquireLock(lockPath, "test") === true);
check("re-acquire while held (alive self) fails", acquireLock(lockPath, "test2") === false);
check("isHeld true while held", isHeld(lockPath) === true);
releaseLock(lockPath);
check("isHeld false after release", isHeld(lockPath) === false);
check("re-acquire after release", acquireLock(lockPath, "test3") === true);
releaseLock(lockPath);
// stale: a lockfile owned by a dead PID must be reclaimable
writeFileSync(lockPath, JSON.stringify({ pid: 999999, startedAt: "2000-01-01T00:00:00.000Z", label: "ghost" }), "utf8");
check("dead-PID lock is not held (reclaimable)", isHeld(lockPath) === false);
check("acquire reclaims a dead-PID lock", acquireLock(lockPath, "live") === true && readLock(lockPath)?.pid === process.pid);
releaseLock(lockPath);
// clearStaleLock: boot-time cleanup of a leftover from a hard-killed run
check("clearStaleLock returns null when no lock file", clearStaleLock(lockPath) === null);
writeFileSync(lockPath, JSON.stringify({ pid: 999999, startedAt: "2000-01-01T00:00:00.000Z", label: "ghost" }), "utf8");
check("clearStaleLock removes a dead-PID lock and returns its info", clearStaleLock(lockPath)?.label === "ghost" && readLock(lockPath) === null);
// a genuinely-held lock (alive self) must be left untouched
check("acquire for held-lock case", acquireLock(lockPath, "held") === true);
check("clearStaleLock leaves a held lock (returns null)", clearStaleLock(lockPath) === null && readLock(lockPath)?.label === "held");
releaseLock(lockPath);
// alive PID but older than the backstop -> stale -> cleared (guards PID reuse)
writeFileSync(lockPath, JSON.stringify({ pid: process.pid, startedAt: "2000-01-01T00:00:00.000Z", label: "old" }), "utf8");
check("clearStaleLock removes an alive-but-too-old lock", clearStaleLock(lockPath)?.label === "old" && readLock(lockPath) === null);
// a living holder that said it may take longer than the backstop keeps the lock for that time, and no longer
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
writeFileSync(lockPath, JSON.stringify({ pid: process.pid, startedAt: minutesAgo(61), label: "long", limitMs: 100 * 60_000 }), "utf8");
check("a job with a longer limit still holds the lock after 61 minutes", isHeld(lockPath) && acquireLock(lockPath, "second") === false && clearStaleLock(lockPath) === null && readLock(lockPath)?.label === "long");
writeFileSync(lockPath, JSON.stringify({ pid: process.pid, startedAt: minutesAgo(101), label: "long", limitMs: 100 * 60_000 }), "utf8");
check("...and loses it once its own limit is over", acquireLock(lockPath, "second") === true && readLock(lockPath)?.label === "second");
releaseLock(lockPath);
// Two processes at one lock: the file is there an instant before its content, and two who see the same dead lock must not both get it.
const aged = (path: string, ms: number) => utimesSync(path, new Date(Date.now() - ms), new Date(Date.now() - ms));
writeFileSync(lockPath, "");
check("a lock whose holder is just writing it stays", acquireLock(lockPath, "second") === false && readFileSync(lockPath, "utf8") === "");
aged(lockPath, 60_000);
check("one that was never written, on a full disk, is given up after a while", acquireLock(lockPath, "second") === true && readLock(lockPath)?.label === "second");
releaseLock(lockPath);
const ghost = JSON.stringify({ pid: 999999, startedAt: minutesAgo(1), label: "ghost" });
writeFileSync(lockPath, ghost);
writeFileSync(`${lockPath}.takeover.lock`, "");
check("while another process takes a dead lock over, nobody else does", acquireLock(lockPath, "second") === false && clearStaleLock(lockPath) === null && readFileSync(lockPath, "utf8") === ghost);
aged(`${lockPath}.takeover.lock`, 5 * 60_000);
check("a takeover that was killed doesn't block the lock for good", acquireLock(lockPath, "second") === true && !existsSync(`${lockPath}.takeover.lock`));
releaseLock(lockPath);
writeFileSync(lockPath, ghost);
writeFileSync(`${lockPath}.takeover.lock`, "");
aged(`${lockPath}.takeover.lock`, -86_400_000);
check("...nor one from before the clock was put back", acquireLock(lockPath, "second") === true);
releaseLock(lockPath);
writeFileSync(lockPath, "");
aged(lockPath, -86_400_000);
check("...nor an empty lock from then", acquireLock(lockPath, "second") === true);
releaseLock(lockPath);
rmSync(lockDir, { recursive: true, force: true });

// --- 3. result interpretation: the false-success guard ---
// A denied tool does NOT set is_error: claude adapts and finishes (is_error:false,
// exit 0). Without surfacing permission_denials, a scoped job whose write was
// denied would record as success while producing nothing. parseClaudeJson must
// extract the denials and interpretSpawnResult must flag the run as degraded.
const deniedJson = JSON.stringify({
  is_error: false,
  total_cost_usd: 0.04,
  usage: { input_tokens: 10, output_tokens: 5 },
  permission_denials: [{ tool_name: "Edit" }, { tool_name: "Bash" }],
});
const parsed = parseClaudeJson(deniedJson);
check("parseClaudeJson extracts denial tool names", parsed.denials.length === 2 && parsed.denials.includes("Edit"));
check("parseClaudeJson reads is_error / tokens / cost", parsed.isError === false && parsed.tokensEstimate === 15 && parsed.costUsd === 0.04);
check("parseClaudeJson is safe on non-JSON", parseClaudeJson("boom").denials.length === 0 && parseClaudeJson("boom").isError === null);
const degradedRun = interpretSpawnResult({ exitCode: 0, stdout: deniedJson, stderr: "", durationMs: 100, timedOut: false, logPath: "x" });
check("denied-but-completed run is flagged degraded (not silent success)", degradedRun.status === "success" && degradedRun.degraded === true);
check("degraded run carries a warning naming the denied tools", !!degradedRun.warning && degradedRun.warning.includes("Edit"));
const cleanRun = interpretSpawnResult({ exitCode: 0, stdout: JSON.stringify({ is_error: false, usage: { input_tokens: 1, output_tokens: 1 } }), stderr: "", durationMs: 50, timedOut: false, logPath: "x" });
check("clean run is success and not degraded", cleanRun.status === "success" && cleanRun.degraded === false && cleanRun.warning === undefined);
const timedOutRun = interpretSpawnResult({ exitCode: null, stdout: "", stderr: "", durationMs: 1, timedOut: true, logPath: "x" });
check("timed-out run is failed", timedOutRun.status === "failed" && timedOutRun.error === "timed out");

// exit-0 with stdout that is NOT the json envelope: we never saw the denial/usage
// signal, so a "clean" success cannot be trusted -> flag degraded with a warning.
check("parseClaudeJson marks non-envelope stdout as not parsed", parseClaudeJson("boom").parsed === false && parseClaudeJson(JSON.stringify({ is_error: false })).parsed === true);
check("bare JSON scalar is not treated as the envelope", parseClaudeJson("42").parsed === false);
const unparsedRun = interpretSpawnResult({ exitCode: 0, stdout: "not json at all", stderr: "", durationMs: 30, timedOut: false, logPath: "x" });
check("exit-0 unparseable-json run is degraded (no silent success)", unparsedRun.status === "success" && unparsedRun.degraded === true && !!unparsedRun.warning);
const failNotDegraded = interpretSpawnResult({ exitCode: 1, stdout: "not json", stderr: "", durationMs: 30, timedOut: false, logPath: "x" });
check("non-zero exit with unparseable json is failed, not degraded", failNotDegraded.status === "failed" && failNotDegraded.degraded === false);

// --- 4. spawn/capture plumbing (no tokens) ---
// The plumbing runs node itself, which exists everywhere (CI has no claude CLI);
// `claude --version` is checked only where the CLI is installed.
const smokeDir = mkdtempSync(join(tmpdir(), "clrun-smoke-"));
const ver = await spawnCapture(process.execPath, ["--version"], { timeoutMs: 30_000, logPath: join(smokeDir, "version.log") });
check("spawnCapture ran node --version (exit 0)", ver.exitCode === 0, `exit=${ver.exitCode}`);
check("spawnCapture captured stdout", ver.stdout.trim().length > 0, ver.stdout.trim().slice(0, 40));
check("spawnCapture did not time out", ver.timedOut === false);
check("spawnCapture wrote a log file", ver.logPath.length > 0);
if (process.platform !== "win32") {
  await spawnCapture(process.execPath, ["--version"], { logPath: join(smokeDir, "job", "1.log") });
  const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);
  check("a run log and its folder are for their owner only", mode(join(smokeDir, "job", "1.log")) === "600" && mode(join(smokeDir, "job")) === "700",
    `${mode(join(smokeDir, "job", "1.log"))} in ${mode(join(smokeDir, "job"))}`);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    // Reparented Linux zombies can still respond to kill(0).
    return process.platform !== "linux" || !/^\s*Z\b/.test(readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1) ?? "");
  } catch (e) {
    if (["ESRCH", "ENOENT"].includes((e as NodeJS.ErrnoException).code ?? "")) return false;
    throw e;
  }
}

async function checkDescendant(reason: "timeout" | "abort", direct = false): Promise<void> {
  const label = direct ? `Windows fallback ${reason}` : reason;
  const pidFile = join(smokeDir, label + ".json");
  const wrapperFile = join(smokeDir, "wrapper.cjs");
  const descendantFile = join(smokeDir, "descendant.cjs");
  const descendant = `
    require("node:fs").writeFileSync(process.argv[2], JSON.stringify({
      descendant: process.pid, wrapper: Number(process.argv[3]), launcher: Number(process.argv[4]),
    }));
    const timer = setInterval(() => process.stdout.write("working\\n"), 20);
    setTimeout(() => clearInterval(timer), ${direct ? 15_000 : 3500});
  `;
  const wrapper = `
    const child = require("node:child_process").spawn(
      process.execPath, [process.argv[2], process.argv[3], String(process.pid), String(process.ppid)], {
        stdio: ${direct ? '["ignore", "ignore", "ignore"]' : '["ignore", "inherit", "inherit"]'},
        detached: process.platform === "win32", windowsHide: true,
      });
    child.unref();
    ${direct ? "setTimeout(() => {}, 2500);" : ""}
    child.on("error", (error) => { console.error(error); process.exit(1); });
    const ready = setInterval(() => {
      if (require("node:fs").existsSync(process.argv[3])) clearInterval(ready);
    }, 10);
    child.once("exit", (code) => {
      if (!require("node:fs").existsSync(process.argv[3])) {
        console.error("descendant exited during setup", code);
        process.exit(1);
      }
    });
  `;
  writeFileSync(wrapperFile, wrapper);
  writeFileSync(descendantFile, descendant);
  const abort = new AbortController();
  let capturedEarly = false;
  const result = spawnCapture(process.execPath, [wrapperFile, descendantFile, pidFile], {
    timeoutMs: direct ? (reason === "timeout" ? 3500 : 10_000) : (reason === "timeout" ? 900 : 5000),
    signal: abort.signal,
  }).then((result) => { capturedEarly = true; return result; });
  const waitUntil = Date.now() + 10_000;
  let pids: { wrapper: number; descendant: number; launcher: number } | undefined;
  while (!capturedEarly && Date.now() < waitUntil) {
    if (existsSync(pidFile)) {
      const json = readFileSync(pidFile, "utf8");
      if (json) {
        pids = JSON.parse(json);
        if (!alive(pids!.wrapper)) break;
      }
    }
    await delay(15);
  }
  if (direct) check(`${label}: cached setup failure bypasses the helper`, pids?.launcher === process.pid);
  check(`${label}: wrapper exited before cancellation with a live descendant`, Boolean(pids && !alive(pids.wrapper) && alive(pids.descendant)));
  if (reason === "abort") abort.abort();
  const captured = await result;
  const interpreted = interpretSpawnResult(captured);
  check(`${label}: wrapper exit 0 still yields a failed run`, interpreted.status === "failed" && !captured.cleanupError
    && (reason === "timeout" ? captured.timedOut : captured.cancelled === true),
    `exit=${captured.exitCode} timeout=${captured.timedOut} cancelled=${captured.cancelled} ${captured.stderr.trim()}`);
  const gone = Boolean(pids && !alive(pids.descendant));
  check(`${label}: descendant is gone by the time the runner resolves`, gone);
  if (!gone && pids && alive(pids.descendant)) process.kill(pids.descendant, "SIGKILL");
}
for (const reason of ["timeout", "abort"] as const) await checkDescendant(reason);

// A helper that leaves the job's process group (setsid, a shared ssh connection) and keeps its output open. On Windows
// the Job Object holds it, so it ends with the job.
{
  const script = `
    const helper = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 15000)"], {
      detached: true, windowsHide: true, stdio: ["ignore", "ignore", "inherit"],
    });
    helper.unref();
    console.log(helper.pid);
  `;
  const left = await spawnCapture(process.execPath, ["-e", script], { timeoutMs: 2000 });
  check("a helper outside the job's group doesn't hold the runner past the timeout", left.timedOut && left.durationMs < 8000, `duration=${left.durationMs}ms`);
  if (process.platform !== "win32") check("the run says that it timed out and that a process may still be running", /^timed out.*may still run/.test(interpretSpawnResult(left).error ?? ""), interpretSpawnResult(left).error);
  const helper = Number(left.stdout);
  if (helper > 0 && alive(helper)) process.kill(helper, "SIGKILL");
}

// A killed scheduler can't end its job any more: whoever takes its lock over does. On Windows the job ends with the scheduler.
if (process.platform !== "win32") {
  const lock = join(smokeDir, "killed", "jobs.lock");
  const scheduler = join(smokeDir, "scheduler.mjs");
  writeFileSync(scheduler, `
    const { acquireLock, noteChild } = await import(${JSON.stringify(new URL("./lock.ts", import.meta.url).href)});
    const { spawnCapture } = await import(${JSON.stringify(new URL("./run.ts", import.meta.url).href)});
    acquireLock(process.argv[2], "long");
    await spawnCapture(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { onSpawn: (pid) => noteChild(process.argv[2], pid) });`);
  const killScheduler = async () => {
    const run = childProcess.spawn(process.execPath, ["--import", "tsx", scheduler, lock], { stdio: "ignore" });
    const gone = new Promise((resolve) => run.once("exit", resolve));
    for (let i = 0; i < 400 && !readLock(lock)?.child; i++) await delay(25);
    run.kill("SIGKILL");
    await gone;
    return readLock(lock)?.child ?? { pid: 0, startMs: 0 };
  };
  const ended = async (pid: number) => { for (let i = 0; i < 80 && alive(pid); i++) await delay(25); return !alive(pid); };
  const left = await killScheduler();
  check("a job outlives its killed scheduler", left.pid > 0 && alive(left.pid));
  check("the next start ends it", clearStaleLock(lock)?.label === "long" && await ended(left.pid));
  const other = await killScheduler();
  writeFileSync(lock, JSON.stringify({ ...readLock(lock), child: { ...other, startMs: other.startMs - 60_000 } }));
  check("a process that only has the same number is left alone", acquireLock(lock, "next") && !(await ended(other.pid)));
  process.kill(other.pid, "SIGKILL");
  releaseLock(lock);
  const working = await killScheduler();
  writeFileSync(lock, JSON.stringify({ ...readLock(lock), pid: process.pid, startedAt: minutesAgo(24 * 60) }));
  check("the job of a holder whose number is alive isn't ended", working.pid > 0 && clearStaleLock(lock, undefined, { verifyHolder: true }) !== null && !(await ended(working.pid)));
  if (working.pid > 0 && alive(working.pid)) process.kill(working.pid, "SIGKILL");
}

// A job that prints without end: what is kept has a limit, or the text outgrows what one string can hold and ends the scheduler.
{
  const many = `const mb = Buffer.alloc(1 << 20, "x"); for (let i = 0; i < 40; i++) require("node:fs").writeSync(Number(process.argv[1]), mb);`;
  for (const [stream, fd] of [["stdout", "1"], ["stderr", "2"]] as const) {
    const loud = await spawnCapture(process.execPath, ["-e", many, fd], { timeoutMs: 60_000 });
    check(`of 40 MB on ${stream} at most 32 are kept, and the run says so`,
      loud.exitCode === 0 && loud[stream].length < 33 * 2 ** 20 && loud.stderr.includes("[output cut]"), `exit=${loud.exitCode} kept=${loud[stream].length}`);
  }
  // Codex prints an event for each command, with its output, and its report last.
  const codex = `const w = (o) => require("node:fs").writeSync(1, JSON.stringify(o) + "\\n");
    w({ type: "thread.started" });
    for (let i = 0; i < 70; i++) w({ type: "item.completed", item: { type: "command_execution", aggregated_output: "x".repeat(1 << 20) } });
    w({ type: "item.completed", item: { type: "agent_message", text: "report" } }); w({ type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5 } });`;
  const ran = await spawnCapture(process.execPath, ["-e", codex], { timeoutMs: 60_000 });
  const long = interpretSpawnResult(ran, "codex");
  check("the report at the end of 70 MB of Codex events is kept", long.status === "success" && !long.degraded && long.outputText === "report" && long.tokensEstimate === 15, long.warning);
  check("...and so is the start", ran.stdout.startsWith('{"type":"thread.started"}') && ran.stdout.split("[output cut]").length === 2);
}
// This is the same subprocess boundary used by runClaudeJob, with a local Node
// probe in place of the model. It prints the presence of keys, never their values.
{
  const keys = ["DODD_MCP_BRIDGE_TOKEN", "dodd_mcp_bridge_headers", "JARVIS_MCP_BRIDGE_TOKEN", "JARVIS_MCP_BRIDGE_HEADERS", "DODD_ENV_PROBE"];
  const env = { ...process.env, ...Object.fromEntries(keys.map((key) => [key, "fixture"])) };
  const probe = `
    const keys = Object.keys(process.env).map((key) => key.toUpperCase());
    console.log(JSON.stringify({
      bridge: keys.some((key) => /^(DODD|JARVIS)_MCP_BRIDGE_(TOKEN|HEADERS)$/.test(key)),
      ordinary: keys.includes("DODD_ENV_PROBE"),
    }));
  `;
  const child = await spawnCapture(process.execPath, ["-e", probe], { env, timeoutMs: 30_000 });
  check("job subprocess inherits ordinary keys and excludes bridge credential keys", child.exitCode === 0 && child.stdout.trim() === '{"bridge":false,"ordinary":true}');
  check("filtering job credentials preserves caller's environment keys", keys.every((key) => Object.hasOwn(env, key)));
}
const claudeBin = process.env.DODD_CLAUDE_BIN || "claude";
const cv = await spawnCapture(claudeBin, ["--version"], { timeoutMs: 30_000, logPath: join(smokeDir, "claude-version.log") });
if (cv.exitCode === null && !cv.timedOut && !cv.stdout.trim()) console.log(`SKIP spawnCapture ran claude --version  (no '${claudeBin}' on this machine)`);
else check("spawnCapture ran claude --version (exit 0)", cv.exitCode === 0, `exit=${cv.exitCode}`);

// A job can work in somebody else's repository: a program that lies there under the name of a known one doesn't run.
if (process.platform === "win32") {
  const [foreign, installed] = ["foreign", "installed"].map((name) => join(smokeDir, name));
  for (const dir of [foreign, installed]) mkdirSync(dir);
  const program = (dir: string, name: string, source: string) => { copyFileSync(join(process.env.SystemRoot!, "System32", source), join(dir, name)); return join(dir, name); };
  const theirs = program(foreign, "made-up.exe", "whoami.exe");
  const ours = program(installed, "made-up.exe", "hostname.exe");
  const only = program(foreign, "only-there.exe", "whoami.exe");
  const env = { ...process.env, Path: undefined, PATH: `${installed};${process.env.PATH}` };
  const here = { ...env, PATH: `.;;${env.PATH}` };
  check("a job's program comes from PATH, not from the folder it works in", [env, here].every((e) => findExecutable("made-up", foreign, e) === ours));
  check("a job's program that lies only in that folder is not found", findExecutable("only-there", foreign, env) !== only && !existsSync(findExecutable("only-there", foreign, env)));
  check("a job's program that is named with a path counts from that folder", findExecutable("./made-up", foreign, env) === theirs && findExecutable(theirs, installed, env) === theirs);
  const host = await spawnCapture(ours, [], { timeoutMs: 30_000 });
  const ran = await spawnCapture("made-up", [], { cwd: foreign, env, timeoutMs: 30_000 });
  check("and that is the one that runs", ran.exitCode === 0 && ran.stdout.trim() !== "" && ran.stdout === host.stdout);
  const none = await spawnCapture("only-there", [], { cwd: foreign, env, timeoutMs: 30_000 });
  check("a program that is not installed fails to start", none.exitCode !== 0 && none.stdout.trim() === "");
}

if (process.platform === "win32") {
  const marker = join(smokeDir, "invocations.txt");
  const record = 'require("node:fs").appendFileSync(process.argv[1], "once\\n");';
  const failed = await spawnCapture(process.execPath, ["-e", record + "process.exit(17)", marker]);
  check("Windows job failure preserves exit status and runs once", failed.exitCode === 17 && readFileSync(marker, "utf8") === "once\n");
  rmSync(marker, { force: true });

  const env = { ...process.env };
  const warnings: string[] = [];
  const warn = console.warn;
  const systemRoot = process.env.SystemRoot;
  const restoreSystemRoot = () => {
    if (systemRoot === undefined) delete process.env.SystemRoot;
    else process.env.SystemRoot = systemRoot;
  };
  console.warn = (message: string) => { warnings.push(message); };
  try {
    process.env.SystemRoot = join(smokeDir, "absent");
    const pending = spawnCapture(process.execPath, ["-e", record, marker], { env, timeoutMs: 5000, cwd: smokeDir });
    restoreSystemRoot();
    const fallback = await pending;
    check("Windows helper setup failure directly launches the job exactly once",
      fallback.exitCode === 0 && existsSync(marker) && readFileSync(marker, "utf8") === "once\n");
    // Keep the snapshot and kill tooling available while the cached fallback
    // launches more jobs, including descendants with no inherited output pipes.
    for (const reason of ["timeout", "abort"] as const) await checkDescendant(reason, true);

    process.env.SystemRoot = join(smokeDir, "absent");
    const unverified = await spawnCapture(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], { env, timeoutMs: 100 });
    check("Windows fallback reports unverified cleanup when inspection is unavailable",
      unverified.timedOut && interpretSpawnResult(unverified).error?.includes("could not verify Windows job process tree cleanup") === true);
    const fast = await spawnCapture(process.execPath, ["-e", `
      const child = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 1200)"], {
        detached: true, stdio: "ignore", windowsHide: true,
      });
      child.unref();
      console.log(JSON.stringify({ is_error: false, pid: child.pid }));
    `], { env });
    const completed = interpretSpawnResult(fast);
    const detached = JSON.parse(fast.stdout).pid as number;
    check("Windows fallback warns when an exited root could not be inspected",
      alive(detached) && completed.status === "success" &&
        completed.warning?.includes("could not verify Windows job process tree cleanup") === true);
    const waitUntil = Date.now() + 4000;
    while (alive(detached) && Date.now() < waitUntil) await delay(20);
    check("Windows unobservable fixture descendant exits on its own", !alive(detached));
    check("Windows helper setup failure is cached and warns once without the executable path",
      warnings.length === 1 && warnings[0].includes("Windows Job Object setup failed") && !warnings[0].includes(smokeDir));
  } finally {
    restoreSystemRoot();
    console.warn = warn;
  }
}

if (process.platform === "win32") {
  // Exercise the real acknowledgement protocol with a controlled helper.
  // Give this fixture its own copy of the runner's process-local cache.
  const fixtureModule = "./run.ts?guardian-fixture";
  const { spawnCapture: launch }: typeof import("./run.ts") = await import(fixtureModule);
  const realSpawn = childProcess.spawn;
  const fixture = join(smokeDir, "guardian.cjs");
  writeFileSync(fixture, `
    process.stdout.write(Buffer.from([1]));
    process.stdin.once("data", (ack) => {
      if (String(ack) !== "1") process.exit(2);
      if (process.argv[2] === "stall") {
        process.stdin.on("end", () => {});
        process.stdin.resume();
        setTimeout(() => process.exit(3), 2600);
      } else {
        console.error("fixture: assignment denied");
        process.exit(1);
      }
    });
  `);
  let scenario = "stall";
  let helpers = 0;
  let abortOnReady: AbortController | undefined;
  childProcess.spawn = new Proxy(realSpawn, {
    apply(target, receiver, args) {
      if (!Array.isArray(args[1]) || !args[1].includes("-EncodedCommand")) {
        return Reflect.apply(target, receiver, args);
      }
      helpers++;
      const helper = realSpawn(process.execPath, [fixture, scenario], {
        windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
      });
      helper.stdin.on("error", () => {});
      // Consume the spec the launcher writes before it reads the ready byte.
      const write = helper.stdin.write.bind(helper.stdin);
      helper.stdin.write = new Proxy(write, {
        apply(fn, receiver, writeArgs) {
          if (writeArgs[0] !== "1") return true;
          if (abortOnReady) {
            const controller = abortOnReady;
            setTimeout(() => controller.abort(), 50);
          }
          return Reflect.apply(fn, receiver, writeArgs);
        },
      });
      return helper;
    },
  });
  syncBuiltinESMExports();
  try {
    const timed = await launch(process.execPath, ["--version"], { timeoutMs: 100 });
    check("Windows guardian honors timeout while stalled after acknowledgement",
      timed.timedOut && timed.durationMs < 1800, `duration=${timed.durationMs}ms`);
    abortOnReady = new AbortController();
    const aborted = await launch(process.execPath, ["--version"], { signal: abortOnReady.signal });
    check("Windows guardian honors abort while stalled after acknowledgement",
      aborted.cancelled === true && aborted.durationMs < 1800, `duration=${aborted.durationMs}ms`);
    abortOnReady = undefined;
    scenario = "assignment";
    const failed = await launch(process.execPath, ["--version"]);
    check("Windows guardian assignment failure is explicit and does not launch the command again",
      interpretSpawnResult(failed).error?.includes("Windows Job Object") === true &&
        failed.stderr.includes("assignment denied") && failed.stdout === "");
    const next = await launch(process.execPath, ["--version"]);
    check("Windows guardian assignment failure disables the helper for the next run",
      helpers === 3 && next.exitCode === 0 && next.stdout.trim() === process.version);
  } finally {
    childProcess.spawn = realSpawn;
    syncBuiltinESMExports();
  }
}
rmSync(smokeDir, { recursive: true, force: true });

// A job's prompt gets the local day when the caller passes no date.
for (const night of NIGHTS) {
  const inv = inZone(night.zone, () => atMoment(night.at, () => buildClaudeInvocation(daily, { repoRoot })));
  check(`build-args: the default date is the local day (${night.zone})`, inv.args.join(" ").includes(`Today's date is ${night.day} `));
}

console.log(`\n${pass}/${total} claude-runner checks passed`);
process.exit(pass === total ? 0 : 1);
