#!/usr/bin/env node
// Self-test for the session readers (claude-sessions.cjs, codex-sessions.cjs):
// synthetic transcripts in a temporary CLAUDE_CONFIG_DIR and CODEX_HOME, read
// through the same command line the dashboard spawns. Run:
//   node apps/control-plane/scripts/session-readers.selftest.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { unmasked } from "../../../packages/core-lib/src/fixtures/app-token.mjs";
import { changedTexts, SECRET_TEXTS, shownSecrets } from "../../../packages/core-lib/src/fixtures/secret-texts.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-session-readers-"));
let failed = 0;
let passed = 0;

function check(name, ok, detail) {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail === undefined ? "" : `: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  }
}

function run(script, args, env) {
  const r = spawnSync(process.execPath, [path.join(here, script), ...args], { encoding: "utf8", env: { ...process.env, ...env } });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* checked by the caller */ }
  return { status: r.status, json, stderr: r.stderr };
}

// A made-up secret of three words in the middle of three lines. Masked before the lines become one, the value goes as a
// whole and the line after it stays.
const LINES = "ibis first line\npassword: violet harbour lantern\nibis last line";
const LINES_MASKED = "ibis first line password: ••• ibis last line";
const TALK_MASKED = "ibis first line\npassword: •••\nibis last line";
// A message that is longer than the timeline shows: the cut (after 6000 characters) falls into the secret.
const CUT_WORD = ["Zq9v", "Xk27"].join("");
const CUT_TALK = `${"ibis ".repeat(1190)}postgres://me:${CUT_WORD.repeat(12)}@db.example.org/x ${"ibis ".repeat(300)}`;
const noneOfCut = (d) => JSON.stringify(d).includes('"truncated":true') && !JSON.stringify(d).includes(CUT_WORD.slice(0, 6));
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

// ---- Codex ----
const codexHome = path.join(tmp, "codex");
const day = path.join(codexHome, "sessions", "2026", "10", "30");
fs.mkdirSync(day, { recursive: true });
const workDir = path.join(tmp, "work");
fs.mkdirSync(workDir);

const ID_A = "01a0aaaa-0000-7000-8000-00000000000a";
const ID_B = "01a0bbbb-0000-7000-8000-00000000000b";
const ID_C = "01a0cccc-0000-7000-8000-00000000000c";
const ID_D = "01a0dddd-0000-7000-8000-00000000000d";
const ID_E = "01a0eeee-0000-7000-8000-00000000000e";
const ts = (m) => `2026-10-30T10:${String(m).padStart(2, "0")}:00.000Z`;
const meta = (id, extra) => ({ timestamp: ts(0), type: "session_meta", payload: { id, session_id: id, timestamp: ts(0), cwd: workDir, originator: "codex-tui", cli_version: "0.159.0", source: "cli", base_instructions: { text: "You are Codex. ".repeat(50) }, ...extra } });
const msg = (m, role, text) => ({ timestamp: ts(m), type: "response_item", payload: { type: "message", role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] } });
const turnCtx = (model) => ({ timestamp: ts(0), type: "turn_context", payload: { turn_id: "t1", cwd: workDir, model } });

// A: a CLI session with a thread name, injected context, tools (one failing), a compaction and an interrupt.
fs.writeFileSync(path.join(day, `rollout-2026-10-30T10-00-00-${ID_A}.jsonl`), jsonl([
  meta(ID_A),
  turnCtx("gpt-5.6-sol"),
  msg(1, "developer", "<permissions instructions>sandbox</permissions instructions>"),
  msg(1, "user", "<environment_context>\n  <cwd>C:\\work</cwd>\n</environment_context>"),
  msg(1, "user", "# AGENTS.md instructions for C:\\work\n\n<INSTRUCTIONS>be nice</INSTRUCTIONS>"),
  msg(2, "user", "Find out why the nightly flamingo build fails on the integration step"),
  { timestamp: ts(3), type: "response_item", payload: { type: "function_call", name: "shell_command", arguments: JSON.stringify({ command: "curl -H 'Authorization: Bearer abcdefghijklmnop1234' https://ci", workdir: workDir }), call_id: "c1" } },
  { timestamp: ts(3), type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: "Exit code: 1\nWall time: 1 seconds\nOutput:\nflamingo step crashed" } },
  { timestamp: ts(4), type: "response_item", payload: { type: "custom_tool_call", name: "apply_patch", input: "*** Begin Patch\n*** Update File: build.yml", call_id: "c2", status: "completed" } },
  { timestamp: ts(4), type: "response_item", payload: { type: "custom_tool_call_output", call_id: "c2", output: "Exit code: 0\nOutput:\nSuccess" } },
  { timestamp: ts(4), type: "response_item", payload: { type: "function_call", namespace: "mcp__grafana", name: "query_prometheus", arguments: JSON.stringify({ expr: "up" }), call_id: "c3" } },
  { timestamp: ts(4), type: "response_item", payload: { type: "function_call_output", call_id: "c3", output: [{ type: "input_text", text: "ok" }] } },
  { timestamp: ts(5), type: "response_item", payload: { type: "reasoning", summary: [], encrypted_content: "zzz" } },
  msg(5, "assistant", "The integration step fails because the flamingo cache is stale."),
  { timestamp: ts(6), type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 1000, cached_input_tokens: 600, output_tokens: 200, reasoning_output_tokens: 50, total_tokens: 1200 } } } },
  { timestamp: ts(7), type: "compacted", payload: { message: "summary" } },
  { timestamp: ts(8), type: "event_msg", payload: { type: "turn_aborted", reason: "interrupted" } },
  msg(9, "user", "<turn_aborted>The user interrupted.</turn_aborted>"),
  msg(9, "user", "# Context from my IDE setup:\n\n## Active file: build.yml\n\n## My request for Codex:\nNow fix the cache key please"),
  msg(10, "assistant", "Fixed."),
]));
// The same session with a secret on one of several lines: in a tool's input, in what it answered, and in a subagent's note.
const ID_L = "01a0ffff-0000-7000-8000-00000000000f";
const linesHome = path.join(tmp, "codex-lines");
fs.mkdirSync(path.join(linesHome, "sessions", "2026", "10", "30"), { recursive: true });
fs.writeFileSync(path.join(linesHome, "sessions", "2026", "10", "30", `rollout-2026-10-30T10-00-00-${ID_L}.jsonl`), jsonl([
  meta(ID_L),
  msg(2, "user", "Find out why the nightly ibis export fails on the integration step"),
  { timestamp: ts(3), type: "response_item", payload: { type: "function_call", name: "shell_command", arguments: JSON.stringify({ command: LINES }), call_id: "l1" } },
  { timestamp: ts(3), type: "response_item", payload: { type: "function_call_output", call_id: "l1", output: `Exit code: 1\nOutput:\n${LINES}` } },
  msg(4, "user", `<subagent_notification>${LINES}</subagent_notification>`),
  msg(5, "user", LINES),
  msg(6, "assistant", LINES),
  msg(7, "user", CUT_TALK),
]));
{
  const d = run("codex-sessions.cjs", ["--detail", ID_L], { CODEX_HOME: linesHome }).json || {};
  check("codex: a tool's input is masked line by line", d.toolCalls?.[0]?.input === LINES_MASKED, d.toolCalls);
  check("codex: a failed tool's answer is masked line by line", d.toolCalls?.[0]?.result === `Exit code: 1 Output: ${LINES_MASKED}`, d.toolCalls);
  const note = JSON.stringify(d).match(/"taskType":"subagent","summary":"([^"]*)"/)?.[1];
  check("codex: a subagent's note is masked line by line", note === LINES_MASKED, note);
  const own = d.messages?.find((m) => m.role === "user" && m.text?.startsWith("ibis"))?.text;
  const reply = d.messages?.find((m) => m.role === "assistant" && m.parts?.[0]?.type === "text")?.parts[0].text;
  check("codex: what the person wrote is masked, its lines stay", own === TALK_MASKED, own);
  check("codex: what Codex wrote is masked, its lines stay", reply === TALK_MASKED, reply);
  check("codex: the list of the person's messages is masked line by line", d.userMessages?.[1]?.content === LINES_MASKED, d.userMessages);
  check("codex: a long message is masked before it is cut", noneOfCut(d), JSON.stringify(d.messages?.at(-1)).slice(-80));
}
// B: a task Claude Code handed over (the codex plugin): no thread name, the task is the label.
fs.writeFileSync(path.join(day, `rollout-2026-10-30T10-05-00-${ID_B}.jsonl`), jsonl([
  meta(ID_B, { originator: "Claude Code" }),
  turnCtx("gpt-5.6-terra"),
  msg(1, "user", "<task>Review pull request 42 in the current repository for correctness bugs</task>\n<structured_output_contract>json</structured_output_contract>"),
  msg(2, "assistant", "No bugs found."),
]));
// C: a subagent thread: hidden from the list unless --all.
fs.writeFileSync(path.join(day, `rollout-2026-10-30T10-06-00-${ID_C}.jsonl`), jsonl([
  meta(ID_C, { source: { subagent: { thread_spawn: { parent_thread_id: ID_A, depth: 1, agent_nickname: "Ohm" } } }, agent_nickname: "Ohm" }),
  msg(1, "user", "Explore the repository layout and report the build files"),
]));
// D: only context Codex added, nothing typed: junk.
fs.writeFileSync(path.join(day, `rollout-2026-10-30T10-07-00-${ID_D}.jsonl`), jsonl([
  meta(ID_D),
  msg(1, "user", "<environment_context><cwd>x</cwd></environment_context>"),
]));
// E: an old session in another folder, for --since and --project. Its file was
// just written (as a workspace move rewrites it), but its records are old: the
// age comes from the last record, not the file's mtime.
const oldDay = path.join(codexHome, "sessions", "2026", "01", "02");
fs.mkdirSync(oldDay, { recursive: true });
const fileE = path.join(oldDay, `rollout-2026-01-02T10-00-00-${ID_E}.jsonl`);
const oldTs = "2026-01-02T10:00:00.000Z";
fs.writeFileSync(fileE, jsonl([
  { ...meta(ID_E, { cwd: path.join(tmp, "gone-folder"), timestamp: oldTs }), timestamp: oldTs },
  { ...msg(1, "user", "An old question about the release train schedule"), timestamp: oldTs },
]));
fs.writeFileSync(path.join(codexHome, "session_index.jsonl"), jsonl([
  { id: ID_A, thread_name: "First name", updated_at: ts(0) },
  { id: ID_A, thread_name: "Flamingo build failure", updated_at: ts(9) },
]));

const CX = { CODEX_HOME: codexHome };
{
  const r = run("codex-sessions.cjs", [], CX);
  check("codex list exits 0", r.status === 0, r.stderr);
  const rows = r.json || [];
  const ids = rows.map((x) => x.sessionId);
  check("codex list hides the subagent and the empty session", ids.length === 3 && !ids.includes(ID_C) && !ids.includes(ID_D), ids);
  const a = rows.find((x) => x.sessionId === ID_A) || {};
  check("codex: the latest thread name is the label", a.label === "Flamingo build failure", a.label);
  check("codex: the model comes from turn_context", a.model === "gpt-5.6-sol", a.model);
  check("codex: cwd and cwdExists", a.cwd === workDir && a.cwdExists === true, a);
  check("codex: originator", a.originator === "codex-tui", a.originator);
  check("codex list rows carry no deep fields", !("toolCalls" in a) && !("userMessages" in a) && !("messages" in a), Object.keys(a));
  const b = rows.find((x) => x.sessionId === ID_B) || {};
  check("codex: a handed-over task is labelled by the task", b.label === "Review pull request 42 in the current repository for correctness bugs", b.label);
  check("codex: handed-over originator", b.originator === "Claude Code", b.originator);
  const e = rows.find((x) => x.sessionId === ID_E) || {};
  check("codex: a gone folder cannot be resumed", e.cwdExists === false, e);
  check("codex list is newest first", ids.indexOf(ID_E) === ids.length - 1, ids);
}
{
  const r = run("codex-sessions.cjs", ["--all"], CX);
  const ids = (r.json || []).map((x) => x.sessionId);
  check("codex --all shows the subagent and the empty session", ids.length === 5, ids);
  const c = (r.json || []).find((x) => x.sessionId === ID_C) || {};
  check("codex: the subagent is marked", c.subagent === true && c.agentNickname === "Ohm", c);
}
{
  // The fixtures carry fixed dates (2026-10-30 recent, 2026-01-02 old), so the
  // window is counted from today back to 2026-06-01: it always covers the
  // recent ones and never the old one. A fixed "7d" broke once 2026-10-30 was
  // more than a week ago.
  const sinceDays = Math.ceil((Date.now() - Date.parse("2026-06-01T00:00:00Z")) / 86400000);
  const r = run("codex-sessions.cjs", ["--since", `${sinceDays}d`], CX);
  const ids = (r.json || []).map((x) => x.sessionId);
  check("codex --since leaves the old session out", !ids.includes(ID_E) && ids.length === 2, ids);
  const p = run("codex-sessions.cjs", ["--project", "gone"], CX);
  check("codex --project filters by folder name", (p.json || []).length === 1 && p.json[0].sessionId === ID_E, p.json);
}
{
  const r = run("codex-sessions.cjs", ["--detail", ID_A], CX);
  check("codex detail exits 0", r.status === 0, r.stderr);
  const d = r.json || {};
  check("codex detail: typed messages only", d.userMessageCount === 2 && d.userMessages?.map((m) => m.content).join(" | ") === "Find out why the nightly flamingo build fails on the integration step | Now fix the cache key please", d.userMessages);
  check("codex detail: tool calls counted", d.toolUseCount === 3, d.toolUseCount);
  check("codex detail: a non-zero exit code is an error", d.errorCount === 1 && d.toolCalls?.find((c) => c.name === "shell_command")?.error === true, d.toolCalls);
  check("codex detail: an MCP tool keeps its namespace", d.toolSummary?.some((t) => t.name === "mcp__grafana__query_prometheus"), d.toolSummary);
  const sh = d.toolCalls?.find((c) => c.name === "shell_command") || {};
  check("codex detail: a credential in a tool input is masked", sh.input?.includes("•••") && !sh.input.includes("abcdefghijklmnop1234"), sh.input);
  check("codex detail: no blocked count (Codex does not record it)", !("blockedCount" in d), d.blockedCount);
  check("codex detail: tokens split cached input out", d.tokens?.input === 400 && d.tokens?.cacheRead === 600 && d.tokens?.output === 200 && d.tokens?.total === 1200, d.tokens);
  check("codex detail: compaction counted", d.compactionCount === 1, d.compactionCount);
  const roles = (d.messages || []).map((m) => (m.role === "event" ? `event:${m.kind}` : m.role)).join(",");
  check("codex detail: the timeline", roles === "user,assistant,compact,event:interrupted,user,assistant", roles);
  const reply = (d.messages || []).find((m) => m.role === "assistant");
  const tools = reply?.parts?.find((p) => p.type === "tools");
  check("codex detail: a reply folds its tool calls into one run", tools && tools.calls.shell_command === 1 && tools.calls.apply_patch === 1, reply);
  check("codex detail: topics from typed messages", d.topics?.some((t) => t.word === "flamingo"), d.topics);
}
{
  const r = run("codex-sessions.cjs", ["--filter", "flamingo cache"], CX);
  const rows = r.json || [];
  check("codex search finds the session with every term", rows.length === 1 && rows[0].sessionId === ID_A, rows.map((x) => x.sessionId));
  check("codex search reports a snippet and where", rows[0]?.matchCount > 0 && /\*\*flamingo\*\*/i.test(rows[0]?.matchSnippet || "") && !!rows[0]?.matchIn, rows[0]);
  const none = run("codex-sessions.cjs", ["--filter", "flamingo zebra"], CX);
  check("codex search needs every term", (none.json || []).length === 0, none.json);
  const sub = run("codex-sessions.cjs", ["--filter", "build files"], CX);
  check("codex search leaves subagent threads out", (sub.json || []).length === 0, sub.json);
}
{
  const r = run("codex-sessions.cjs", ["--detail", "01a0ffff-0000-7000-8000-00000000000f"], CX);
  check("codex detail of an unknown id exits 2", r.status === 2, r.status);
  const m = run("codex-sessions.cjs", [], { CODEX_HOME: path.join(tmp, "no-codex") });
  check("codex without a sessions folder exits 1", m.status === 1, m.status);
}

{
  // Calls that Codex did not carry out: their answers have no exit code.
  const home = path.join(tmp, "codex-refused");
  const REFUSED = "01a0ffff-0000-7000-8000-0000000000aa";
  const at = path.join(home, "sessions", "2026", "10", "30");
  fs.mkdirSync(at, { recursive: true });
  const answers = [
    ["exec", 'Script failed\nWall time 0.1 seconds\nOutput:\nScript error:\nexec_command failed: CreateProcess { message: "Rejected(\\"`rm -rf build` rejected: blocked by policy\\")" }', "refused"],
    ["exec", 'Script failed\nWall time 9 seconds\nOutput:\nScript error:\nexec_command failed: CreateProcess { message: "Rejected(\\"The automatic permission approval review did not finish before its deadline.\\")" }', "refused"],
    ["apply_patch", "patch rejected by user", "refused"],
    ["exec", 'Script failed\nWall time 0.1 seconds\nOutput:\nScript error:\nexec_command failed: CreateProcess { message: "Rejected(\\"Failed to create unified exec process: The directory name is invalid.\\")" }', "failed"],
    ["apply_patch", "apply_patch verification failed: Failed to find expected lines in build.yml", "failed"],
    ["exec", "Script failed\nWall time 2 seconds\nOutput:\nthe log says: patch rejected by user\nScript error:\nboom", "failed"],
    ["exec", "Script failed\nWall time 2 seconds\nOutput:\nthe log says: patch rejected by user", "failed"],
    ["exec_command", "failed to parse function arguments: missing field `cmd` at line 1 column 20", "failed"],
    ["read_notes", "unsupported call: read_notes", "failed"],
    ["exec_command", "aborted before dispatch", "failed"],
    ["exec_command", "aborted by user after 3.1s", "failed"],
    ["exec_command", 'exec_command failed for `rm -rf build`: CreateProcess { message: "Rejected(\\"`rm -rf build` rejected: blocked by policy\\")" }', "refused"],
    ["exec", "Script completed\nWall time 0.1 seconds\nOutput:\nthe log says: patch rejected by user", "done"],
  ];
  fs.writeFileSync(path.join(at, `rollout-2026-10-30T11-00-00-${REFUSED}.jsonl`), jsonl([
    meta(REFUSED), msg(1, "user", "Clean the build folder and patch the pipeline file"),
    ...answers.flatMap(([name, output], i) => [
      { timestamp: ts(2), type: "response_item", payload: { type: "custom_tool_call", name, input: "x", call_id: `r${i}` } },
      { timestamp: ts(2), type: "response_item", payload: { type: "custom_tool_call_output", call_id: `r${i}`, output } },
    ]),
  ]));
  const { messages = [] } = run("codex-sessions.cjs", ["--detail", REFUSED, "--tree"], { CODEX_HOME: home }).json || {};
  const list = messages.flatMap((m) => m.parts || []).flatMap((p) => p.list || []);
  const ends = list.map((c) => (c.blocked ? "refused" : c.error ? "failed" : "done"));
  check("codex: a call that was refused or not carried out is not said as done", JSON.stringify(ends) === JSON.stringify(answers.map(([, , end]) => end)), ends);
}

// ---- Claude Code (guards the shared helpers the reader now uses) ----
const claudeHome = path.join(tmp, "claude");
const proj = path.join(claudeHome, "projects", "C--work");
fs.mkdirSync(proj, { recursive: true });
const CID = "c1aude00-0000-4000-8000-000000000001";
const cts = (m) => `2026-10-30T11:${String(m).padStart(2, "0")}:00.000Z`;
fs.writeFileSync(path.join(proj, `${CID}.jsonl`), jsonl([
  { type: "user", sessionId: CID, cwd: workDir, timestamp: cts(1), message: { role: "user", content: "Why does the pelican deploy keep timing out on staging today" } },
  { type: "assistant", sessionId: CID, cwd: workDir, timestamp: cts(2), message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Checking the pelican logs." }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "echo TOKEN=abcdef123456789" } }], usage: { input_tokens: 10, output_tokens: 5 } } },
  { type: "user", sessionId: CID, cwd: workDir, timestamp: cts(3), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "pelican timeout after 30s", is_error: true }] } },
  { type: "assistant", sessionId: CID, cwd: workDir, timestamp: cts(4), message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "The pelican health check is too strict." }] } },
  { type: "user", sessionId: CID, cwd: workDir, timestamp: cts(5), message: { role: "user", content: "Thanks, raise it to sixty seconds then" } },
]));
const CL = { CLAUDE_CONFIG_DIR: claudeHome };
{
  const r = run("claude-sessions.cjs", [], CL);
  check("claude list exits 0", r.status === 0, r.stderr);
  const row = (r.json || [])[0] || {};
  check("claude list reads the session", (r.json || []).length === 1 && row.sessionId === CID && row.model === "opus" && row.cwdExists === true, r.json);
  const d = run("claude-sessions.cjs", ["--detail", CID], CL).json || {};
  check("claude detail counts the call and its error", d.toolUseCount === 1 && d.toolSummary?.[0]?.errors === 1, d.toolSummary);
  check("claude detail masks a secret in a tool input", d.toolCalls?.[0]?.input?.includes("TOKEN=•••"), d.toolCalls);
  check("claude detail keeps its blocked count", d.blockedCount === 0, d.blockedCount);
  const f = run("claude-sessions.cjs", ["--filter", "pelican sixty"], CL).json || [];
  check("claude search finds the session", f.length === 1 && f[0].matchCount > 0, f);
}
{
  // A hook that stops a command answers with an error of its own.
  const home = path.join(tmp, "claude-hook"), HOOK = "c1aude00-0000-4000-8000-000000000200";
  fs.mkdirSync(path.join(home, "projects", "C--work"), { recursive: true });
  const said = ["PreToolUse:Bash hook error: [guard]: this command is not for here", "Claude Code's removal safety check denied this command", "Exit code 1 a PreToolUse:Bash hook is missing", "Exit code 1\nthe log says: permission for this action was denied", "Claude requested permissions to use Bash, but you haven't granted it yet."];
  fs.writeFileSync(path.join(home, "projects", "C--work", `${HOOK}.jsonl`), jsonl([
    { type: "user", sessionId: HOOK, cwd: workDir, timestamp: cts(1), message: { role: "user", content: "Remove the old build folder from the workspace" } },
    { type: "assistant", sessionId: HOOK, cwd: workDir, timestamp: cts(2), message: { role: "assistant", content: said.map((_, i) => ({ type: "tool_use", id: `h${i}`, name: "Bash", input: { command: "rm -r build" } })) } },
    { type: "user", sessionId: HOOK, cwd: workDir, timestamp: cts(3), message: { role: "user", content: said.map((content, i) => ({ type: "tool_result", tool_use_id: `h${i}`, content, is_error: true })) } },
  ]));
  const { toolCalls = [] } = run("claude-sessions.cjs", ["--detail", HOOK], { CLAUDE_CONFIG_DIR: home }).json || {};
  check("claude: a command that a hook stopped is refused, not failed", JSON.stringify(toolCalls.map((c) => [c.error, c.blocked])) === "[[true,true],[true,true],[true,false],[true,false],[true,true]]", toolCalls);
}
{
  // The tag that Claude Code writes around a pasted text is no part of a title.
  const home = path.join(tmp, "claude-pasted");
  const PASTED = "c1aude00-0000-4000-8000-000000000100";
  fs.mkdirSync(path.join(home, "projects", "C--work"), { recursive: true });
  fs.writeFileSync(path.join(home, "projects", "C--work", `${PASTED}.jsonl`), jsonl([
    { type: "user", sessionId: PASTED, cwd: workDir, timestamp: cts(1), message: { role: "user", content: '<pasted_content id="a1">The ibis export stops after ten rows</pasted_content id="a1"> Find out why' } },
  ]));
  const labels = [["--all"], ["--tree"]].map((args) => run("claude-sessions.cjs", args, { CLAUDE_CONFIG_DIR: home }).json).map((r) => (r?.rows ?? r)?.[0]?.label);
  check("claude: a title without the tag of a paste", labels.every((label) => label === "The ibis export stops after ten rows Find out why"), labels);
}
{
  const home = path.join(tmp, "claude-lines");
  const LID = "c1aude00-0000-4000-8000-000000000101";
  fs.mkdirSync(path.join(home, "projects", "C--work"), { recursive: true });
  fs.writeFileSync(path.join(home, "projects", "C--work", `${LID}.jsonl`), jsonl([
    { type: "user", sessionId: LID, cwd: workDir, timestamp: cts(1), message: { role: "user", content: "Find out why the nightly ibis export fails on staging" } },
    { type: "assistant", sessionId: LID, cwd: workDir, timestamp: cts(2), message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "tool_use", id: "l1", name: "Bash", input: { command: LINES } }] } },
    { type: "user", sessionId: LID, cwd: workDir, timestamp: cts(3), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "l1", content: LINES, is_error: true }] } },
    { type: "user", sessionId: LID, cwd: workDir, timestamp: cts(4), message: { role: "user", content: [{ type: "text", text: LINES }, { type: "text", text: "and one more ibis" }] } },
    { type: "assistant", sessionId: LID, cwd: workDir, timestamp: cts(5), message: { role: "assistant", content: [{ type: "text", text: LINES }] } },
    { type: "assistant", sessionId: LID, cwd: workDir, timestamp: cts(6), message: { role: "assistant", content: [{ type: "text", text: LINES }] } },
    { type: "user", sessionId: LID, cwd: workDir, timestamp: cts(7), message: { role: "user", content: `<task-notification><status>completed</status><summary>${LINES}</summary></task-notification>` } },
    { type: "user", sessionId: LID, cwd: workDir, timestamp: cts(8), message: { role: "user", content: `<ci-monitor-event>${LINES}</ci-monitor-event>` } },
    { type: "user", sessionId: LID, cwd: workDir, timestamp: cts(9), message: { role: "user", content: CUT_TALK } },
  ]));
  const d = run("claude-sessions.cjs", ["--detail", LID], { CLAUDE_CONFIG_DIR: home }).json || {};
  const call = d.toolCalls?.[0];
  const entries = d.messages || [];
  const own = entries.find((m) => m.role === "user" && m.text?.startsWith("ibis"))?.text;
  const reply = entries.flatMap((m) => m.parts || []).find((p) => p.type === "text")?.text;
  const events = entries.filter((m) => m.role === "event");
  check("claude: what the person wrote is masked, its lines and its other parts stay", own === `${TALK_MASKED}\n\nand one more ibis`, own);
  check("claude: what Claude wrote is masked part by part, before the parts are joined", reply === `${TALK_MASKED}\n\n${TALK_MASKED}`, reply);
  check("claude: the summary of a task is masked", events.find((e) => e.kind === "task")?.summary === TALK_MASKED, events);
  check("claude: a notice is masked line by line", events.find((e) => e.kind === "notice")?.summary === LINES_MASKED, events);
  check("claude: the list of the person's messages is masked line by line, each part by itself", d.userMessages?.[1]?.content === `${LINES_MASKED} and one more ibis`, d.userMessages);
  check("claude: a long message is masked before it is cut", noneOfCut(d), JSON.stringify(entries.at(-1)).slice(-80));
  check("claude: no field of the answer shows the secret", !/violet|harbour|lantern/.test(JSON.stringify(d)), JSON.stringify(d).match(/.{60}(?:violet|harbour|lantern)/)?.[0]);
  check("claude: a tool's input is masked line by line", call?.input === LINES_MASKED, call);
  check("claude: a failed tool's answer is masked line by line", call?.result === LINES_MASKED, call);
}
{
  // A long answer is cut, and what is said behind it still stands on the page: a part of its own each time the one before is cut.
  const home = path.join(tmp, "claude-behind");
  const BID = "c1aude00-0000-4000-8000-000000000102";
  fs.mkdirSync(path.join(home, "projects", "C--work"), { recursive: true });
  const answer = (m, text) => ({ type: "assistant", sessionId: BID, cwd: workDir, timestamp: cts(m), message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text }] } });
  const long = "ibis ".repeat(1400).trim();
  fs.writeFileSync(path.join(home, "projects", "C--work", `${BID}.jsonl`), jsonl([
    { type: "user", sessionId: BID, cwd: workDir, timestamp: cts(1), message: { role: "user", content: "Find out why the nightly ibis export fails on staging" } },
    answer(2, long),
    { type: "user", isMeta: true, sessionId: BID, cwd: workDir, timestamp: cts(3), message: { role: "user", content: "Stop hook feedback: look once more" } },
    answer(4, "The second answer"), answer(5, "The third answer"), answer(6, long), answer(7, "The last answer"),
  ]));
  for (const args of [["--detail", BID], ["--tree", "--detail", BID]]) {
    const parts = (run("claude-sessions.cjs", args, { CLAUDE_CONFIG_DIR: home }).json?.messages || []).flatMap((m) => m.parts || []);
    const [first, second, last] = parts;
    check(`claude ${args[0]}: the answers behind a long one stay`, parts.length === 3 && first.truncated && first.text === long.slice(0, 6000) && second.truncated && second.text.startsWith("The second answer\n\nThe third answer\n\nibis ") && last.text === "The last answer" && !last.truncated, parts.map((p) => [p.truncated, p.text.slice(0, 50)]));
    if (args[0] === "--tree") check("claude --tree: each of these parts has the time of its first answer", [first, second, last].map((p) => p?.timestamp).join() === [cts(2), cts(4), cts(7)].join(), parts.map((p) => p.timestamp));
  }
}
{
  // A genuine conversation of two lines: the list read and the transcript search must both keep it.
  const SHORT = "c1aude00-0000-4000-8000-000000000002";
  fs.writeFileSync(path.join(proj, `${SHORT}.jsonl`), jsonl([
    { type: "user", sessionId: SHORT, cwd: workDir, timestamp: cts(20), message: { role: "user", content: "How do we rollback the reporting migration after a failed export" } },
    { type: "assistant", sessionId: SHORT, cwd: workDir, timestamp: cts(21), message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Run the rollback script, then re-run the export." }] } },
  ]));
  const list = run("claude-sessions.cjs", [], CL).json || [];
  check("claude list keeps a two-line conversation", list.some((s) => s.sessionId === SHORT), list.map((s) => s.sessionId));
  const hit = run("claude-sessions.cjs", ["--filter", "rollback"], CL).json || [];
  check("claude search finds a term in a short conversation", hit.length === 1 && hit[0].sessionId === SHORT, hit.map((s) => s.sessionId));
  fs.rmSync(path.join(proj, `${SHORT}.jsonl`));
}

// ---- Who started a session, and where it ran (both agents) ----
{
  const THREAD = `[T3 Code: the agent in T3 thread "mcp:launch:0a1b [x]" sent this message, not the user.]`;
  const SCHEDULE = `[T3 Code: scheduled task "Nightly tidy" sent this prompt, not the user typing in this chat.]`;
  const TOOLS = "[T3 Code: this message came through T3 Code's tools, not from the user typing in this chat.]";
  // The three forms of T3 Code (deliverContextHandoffs), and the one without its sentence.
  const more = "\n\nThe ibis importer is half done, go on with step two";
  const read = (thread) => `t3_thread_read({threadId:"${thread}",view:"activity",itemId:"<omitted item ID>",maxCharsPerItem:4000})`;
  const handover = (thread) => `Context handoff (full_thread_summary):\nProvider context handoff. Thread: ${thread}. Covered app runs: 1-3.\nSource item range: item:1 through item:9.\nRecover an omitted item only when the request needs it, with ${read(thread)}; continue long text with textOffset=nextTextOffset until null.${more}`;
  const handoverPlain = (thread) => `Context handoff (merge_back / fork_delta_summary):\nFrom thread ${thread}, runs 1-3. Recover history with t3_thread_read, view=activity, afterPosition=-1.${more}`;
  const handoverShort = (thread) => `Context handoff (full_thread_summary, fork_delta_summary). 12 handoff records; detailed coverage references omitted. Recover an omitted item only when the request needs it, with ${read(thread)}.${more}`;
  const handoverBare = (thread) => `Context handoff (full_thread_summary):\nThread: ${thread}.${more}`;
  const CHILD = "thread:delegated-task:0a1b";
  const OWN = "0a1b2c3d-0000-4000-8000-00000000000a";
  const ask = "Please look at why the ibis importer drops its last row";
  // name: [first message, a later message, who started it, the title]
  const cases = {
    thread: [`${THREAD}\n\n${ask}`, null, "agent", ask],
    schedule: [`${SCHEDULE}\n\n${ask}`, null, "agent", ask],
    tools: [`${TOOLS}\n\n${ask}`, null, "agent", ask],
    child: [handover(CHILD), null, "agent", null],
    childPlain: [handoverPlain(CHILD), null, "agent", null],
    childShort: [handoverShort(CHILD), null, "agent", null],
    childBare: [handoverBare(CHILD), null, "agent", null],
    // Two signs that end a line for JavaScript and not for JSON.
    separators: [`${THREAD}\n\n${ask}\u2028and\u2029its first`, null, "agent", `${ask} and its first`],
    plain: [ask, null, "me", ask],
    later: [ask, `${THREAD}\n\n${ask}, and this later message is the longest one of them all`, "me", `${ask}, and this later message is the longest one of them all`],
    handover: [handover(OWN), null, "me", null],
    handoverPlain: [handoverPlain(OWN), null, "me", null],
    handoverShort: [handoverShort(OWN), null, "me", null],
    quoted: [`${handover(OWN)}\nThread: ${CHILD}\n${handoverShort(CHILD)}`, null, "me", null],
  };
  const names = Object.keys(cases);
  const both = [
    {
      script: "claude-sessions.cjs", variable: "CLAUDE_CONFIG_DIR",
      id: (n) => `c1aude00-0000-4000-8000-${String(n).padStart(12, "0")}`,
      where: { "t3-code": "t3", cli: "terminal", "sdk-cli": "terminal", "claude-desktop": "desktop", constructor: "other", "": null },
      // The harness puts its own blocks before what was typed.
      write(home, id, texts, { origin = "t3-code", lead = [] } = {}) {
        const file = path.join(home, "projects", "C--work", `${id}.jsonl`);
        const said = (text, m, extra) => ({ type: "user", sessionId: id, cwd: workDir, timestamp: cts(m), ...(origin ? { entrypoint: origin } : {}), message: { role: "user", content: text }, ...extra });
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, jsonl([...lead, said("Caveat: a meta line", 0, { isMeta: true }), ...texts.map((t, i) => said(i ? t : `<system-reminder>context</system-reminder>${t}`, i + 1))]));
        return file;
      },
    },
    {
      script: "codex-sessions.cjs", variable: "CODEX_HOME",
      id: (n) => `01a0aaaa-0000-7000-8000-${String(n).padStart(12, "0")}`,
      where: { "T3 Code": "t3", "codex-tui": "terminal", codex_exec: "terminal", "Codex Desktop": "desktop", constructor: "other", "": null },
      write(home, id, texts, { origin = "T3 Code", extra = {} } = {}) {
        const file = path.join(home, "sessions", "2026", "10", "30", `rollout-2026-10-30T10-00-00-${id}.jsonl`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, jsonl([meta(id, { originator: origin || undefined, ...extra }), msg(1, "user", "<environment_context>x</environment_context>"), ...texts.map((t, i) => msg(i + 2, "user", t))]));
        return file;
      },
    },
  ];
  // Only a note that T3 Code wrote is left out of a title: [first message, title, who started it].
  // T3 Code writes a name as JSON, so a quote in it stands behind a backslash.
  const quoteNote = `[T3 Code: scheduled task ${JSON.stringify('5" screen [tidy]')} sent this prompt, not the user typing in this chat.]`;
  const linkedNote = `[T3 Code: the agent in T3 thread "0a1b" on linked environment "vps [2]" sent this message, not the user.]`;
  const brackets = [
    ["[T3 Code: the sidebar rows jump when a thread moves up", "[T3 Code: the sidebar rows jump when a thread moves up", "me"],
    ["[T3 Code: sidebar] The rows jump when a thread moves up", "[T3 Code: sidebar] The rows jump when a thread moves up", "me"],
    ["[T3 Code: scheduled task list] It shows a stale row after an edit", "[T3 Code: scheduled task list] It shows a stale row after an edit", "me"],
    [`${quoteNote}\n\n${ask}`, ask, "agent"],
    [`${linkedNote}\n\n${ask}`, ask, "agent"],
    // Nothing is left of a note that was cut off.
    [quoteNote.slice(0, 50), null, "agent"],
  ];
  // A secret in a title: [what it is, how it is written, the title]. The filler puts the cut at 240 into the key once the note is gone.
  const key = `ghp_${"a1B2".repeat(9)}`;
  const filler = "The ibis importer needs this key to run ".repeat(6).slice(0, 225);
  const secrets = [
    ["in the middle", `Use ${key} for the ibis importer from now on`, "Use ••• for the ibis importer from now on"],
    ["at the cut", `${filler} ${key} and more`, `${filler} ••• and more`],
    ["behind the note", `${THREAD}\n\n${filler} ${key} and more`, `${filler} ••• and more`],
  ];

  for (const { script, variable, id, where, write } of both) {
    const tool = script.split("-")[0];
    const home = (name) => path.join(tmp, `${tool}-${name}`);
    const list = (name, ...args) => {
      const r = run(script, args, { [variable]: home(name) });
      check(`${tool} ${name} ${args.join(" ")}: the reader answers`, r.status === 0 && Array.isArray(r.json), r.stderr);
      return r.json || [];
    };

    names.forEach((n, i) => write(home("marks"), id(i), cases[n].slice(0, 2).filter(Boolean)));
    const separated = write(home("marks"), id(names.indexOf("separators")), [cases.separators[0]]);
    check(`${tool}: the two signs stand unescaped in the file`, /\u2028and\u2029/.test(fs.readFileSync(separated, "utf8")));
    const rows = new Map(list("marks").map((r) => [r.sessionId, r]));
    check(`${tool}: without --by everything is listed`, rows.size === names.length, rows.size);
    names.forEach((n, i) => {
      const [, , who, title] = cases[n];
      const row = rows.get(id(i)) || {};
      check(`${tool}: who started "${n}"`, row.startedBy === who, row.startedBy);
      if (title) check(`${tool}: the title of "${n}" has no T3 note`, row.label === title, row.label);
      const d = run(script, ["--detail", id(i)], { [variable]: home("marks") }).json || {};
      check(`${tool}: the details of "${n}" say the same`, d.sessionId === id(i) && d.startedBy === who && d.ranIn === "t3" && d.label === row.label, [d.startedBy, d.ranIn, d.label]);
    });
    const ids = (who) => names.flatMap((n, i) => (cases[n][2] === who ? [id(i)] : [])).sort().join();
    const got = (...args) => list("marks", ...args).map((r) => r.sessionId).sort().join();
    check(`${tool} --by me`, got("--by", "me") === ids("me"), got("--by", "me"));
    check(`${tool} --by agents`, got("--by", "agents") === ids("agent"), got("--by", "agents"));
    check(`${tool} --by all`, list("marks", "--by", "all").length === names.length);
    check(`${tool} search: every session says the word`, list("marks", "--filter", "ibis").length === names.length);
    check(`${tool} search: the words around the two signs`, got("--filter", "its first") === id(names.indexOf("separators")), got("--filter", "its first"));
    check(`${tool} search --by me`, got("--filter", "ibis", "--by", "me") === ids("me"), got("--filter", "ibis", "--by", "me"));
    check(`${tool} search --by agents`, got("--filter", "ibis", "--by", "agents") === ids("agent"), got("--filter", "ibis", "--by", "agents"));

    brackets.forEach(([text], i) => write(home("brackets"), id(i), [text]));
    const bracketRows = new Map(list("brackets", "--all").map((r) => [r.sessionId, r]));
    brackets.forEach(([text, title, who], i) => {
      const row = bracketRows.get(id(i)) || {};
      check(`${tool}: title and starter of ${text.slice(0, 36)}`, row.label === (title ?? (tool === "claude" ? "Caveat: a meta line" : "(empty session)")) && row.startedBy === who, [row.label, row.startedBy]);
    });

    // Every kind of title is masked before it is cut: the first message, a given name, a summary (Claude Code only).
    const kindsOfTitle = tool === "claude"
      ? { message: null, name: (text, sessionId) => ({ type: "system", sessionId, content: `Session renamed to: ${text}` }), summary: (text) => ({ type: "summary", summary: text }) }
      : { message: null, name: (text, sessionId) => ({ id: sessionId, thread_name: text }) };
    for (const [kind, record] of Object.entries(kindsOfTitle)) {
      const folder = home(`secret-${kind}`);
      const said = (text) => (kind === "name" ? text.replace(/\s+/g, " ") : text);
      secrets.forEach(([, text], i) => write(folder, id(i), [record ? ask : text], record && tool === "claude" ? { lead: [record(said(text), id(i))] } : {}));
      if (record && tool === "codex") fs.writeFileSync(path.join(folder, "session_index.jsonl"), jsonl(secrets.map(([, text], i) => record(said(text), id(i)))));
      const titled = new Map(list(`secret-${kind}`).map((r) => [r.sessionId, r.label]));
      secrets.forEach(([what, , title], i) => {
        check(`${tool}: a secret ${what} of a title (${kind}) is masked`, titled.get(id(i)) === title, titled.get(id(i)));
        const d = run(script, ["--detail", id(i)], { [variable]: folder }).json || {};
        check(`${tool}: and in the details (${what}, ${kind})`, d.label === title, d.label);
      });
    }

    // Where it ran.
    Object.keys(where).forEach((origin, i) => write(home("where"), id(i), [ask], { origin }));
    const ran = new Map(list("where").map((r) => [r.sessionId, r.ranIn]));
    Object.entries(where).forEach(([origin, want], i) => check(`${tool}: ran in ${origin || "(not said)"}`, ran.has(id(i)) && ran.get(id(i)) === want, ran.get(id(i))));

    // The cap counts only the sessions asked for: 60 newer worker sessions, 5 older ones of the owner.
    for (let i = 0; i < 65; i++) {
      const file = write(home("cap"), id(i), [i < 60 ? `${THREAD}\n\n${ask}` : ask]);
      const at = new Date(Date.parse("2026-10-30T12:00:00Z") - i * 60_000);
      if (tool === "claude") fs.utimesSync(file, at, at);
      else fs.appendFileSync(file, jsonl([{ timestamp: at.toISOString(), type: "event_msg", payload: { type: "task_complete" } }]));
    }
    const plain = list("cap");
    check(`${tool}: the plain list is full of worker sessions`, plain.length === 50 && plain.every((r) => r.startedBy === "agent"), plain.length);
    check(`${tool}: --by me lists all 5 of the owner's`, list("cap", "--by", "me").map((r) => r.sessionId).join() === [60, 61, 62, 63, 64].map(id).join());
  }

  // Codex alone: a child says so in session_meta, also without T3's text. The kind of a normal thread is "user".
  const [claude, codex] = both;
  const kinds = path.join(tmp, "codex-kinds");
  codex.write(kinds, codex.id(1), [ask], { extra: { thread_source: "subagent" } });
  codex.write(kinds, codex.id(2), [ask], { extra: { thread_source: "user" } });
  const kindRows = run(codex.script, [], { CODEX_HOME: kinds }).json || [];
  check("codex: thread_source tells a child", kindRows.length === 2 && kindRows.find((r) => r.sessionId === codex.id(1))?.startedBy === "agent" && kindRows.find((r) => r.sessionId === codex.id(2))?.startedBy === "me", kindRows.map((r) => r.startedBy));
  fs.writeFileSync(path.join(kinds, "session_index.jsonl"), jsonl([{ id: codex.id(1), thread_name: THREAD.slice(0, 40) }, { id: codex.id(2), thread_name: `${THREAD} Ibis rows` }]));
  const named = new Map((run(codex.script, [], { CODEX_HOME: kinds }).json || []).map((r) => [r.sessionId, r.label]));
  check("codex: a thread name leaves the note out, and a cut-off note is no name", named.get(codex.id(1)) === ask && named.get(codex.id(2)) === "Ibis rows", [...named.values()]);

  // Codex alone: a first message longer than the fast read (T3's note and a picture) is read to its end, and nothing after it.
  {
    const long = path.join(tmp, "codex-long");
    const picture = { type: "input_image", image_url: `data:image/png;base64,${"iVBOR".repeat(300_000)}` };
    const tools = { timestamp: ts(1), type: "response_item", payload: { type: "additional_tools", tools: [] } };
    const shown = (text) => { const m = msg(2, "user", text); m.payload.content.push(picture); return m; };
    const later = msg(4, "user", `${ask}, and this later message is the longest one of them all`);
    // n: [records after the first ones, who started it, the title, whether the first message is cut by the fast read]
    const longCases = [
      [[tools, shown(`${THREAD}\n\n${ask}`), msg(3, "assistant", "Done."), later], "agent", ask, true],
      [[tools, shown(ask), msg(3, "assistant", "Done."), later], "me", ask, true],
      // Codex answered in the fast read already: nothing was cut, so the rest of the file is not read.
      [[tools, msg(3, "assistant", "Done."), { timestamp: ts(3), type: "event_msg", payload: { type: "x", text: "y".repeat(400_000) } }, msg(4, "user", `${THREAD}\n\n${ask}`)], "me", "(empty session)", false],
    ];
    longCases.forEach(([records, , , cut], i) => {
      const file = codex.write(long, codex.id(i), []);
      fs.appendFileSync(file, jsonl(records));
      const head = fs.readFileSync(file).subarray(0, 262144).toString("utf8").split("\n").slice(0, -1);
      check(`codex long ${i}: the fast read holds the first records and no message of a person`, head.length >= 3 && !head.some((l) => l.includes("ibis")), head.length);
      check(`codex long ${i}: the first message is the cut line`, fs.readFileSync(file).subarray(0, 262144).toString("utf8").split("\n").at(-1).includes("ibis") === cut);
    });
    const rows = new Map((run(codex.script, [], { CODEX_HOME: long }).json || []).map((r) => [r.sessionId, r]));
    longCases.forEach(([, who, title], i) => {
      const row = rows.get(codex.id(i)) || {};
      check(`codex long ${i}: who started it, and its title`, row.startedBy === who && row.label === title, [row.startedBy, row.label]);
    });
    const byAgents = (run(codex.script, ["--by", "agents"], { CODEX_HOME: long }).json || []).map((r) => r.sessionId).join();
    check("codex long: --by agents finds the worker's, and only it", byAgents === codex.id(0), byAgents);
  }

  // Claude alone: a first message past the first 64 KB is still read when somebody asks who started it.
  const far = path.join(tmp, "claude-far");
  const farFile = claude.write(far, claude.id(1), [`${THREAD}\n\n${ask}`], { lead: [{ type: "attachment", sessionId: claude.id(1), text: "x".repeat(100_000) }] });
  claude.write(far, claude.id(2), [ask], { lead: [{ type: "attachment", sessionId: claude.id(2), text: "x".repeat(100_000) }] });
  check("claude: the message lies past the fast read", fs.readFileSync(farFile, "utf8").indexOf(THREAD.slice(0, 20)) > 65536);
  const farRows = (...args) => run(claude.script, args, { CLAUDE_CONFIG_DIR: far }).json || [];
  const farOf = (who) => farRows("--by", who).map((r) => [r.sessionId, r.startedBy, r.label].join()).join(" | ");
  check("claude: --by agents finds the worker's, and only it", farOf("agents") === [claude.id(1), "agent", ask].join(), farOf("agents"));
  check("claude: --by me finds the owner's, and only it", farOf("me") === [claude.id(2), "me", ask].join(), farOf("me"));
  check("claude: --all says who started each", farRows("--all").map((r) => r.startedBy).sort().join() === "agent,me", farRows("--all"));
  check("claude: the plain list shows both, too", farRows().map((r) => r.startedBy).sort().join() === "agent,me", farRows());
}

{
  const { maskSecrets, titleOf, buildSnippet, newSearch, searchChunk } = createRequire(import.meta.url)("./sessions-shared.cjs");
  {
    const search = newSearch(["last"]);
    searchChunk(search, "tool output", LINES);
    check("search snippet: a text of several lines is masked line by line", search.best?.snippet === LINES_MASKED.replace("last", "**last**"), search.best);
  }
  for (const [name, mask] of [["mask", maskSecrets], ["search snippet", (t) => buildSnippet(t, [t.slice(0, 3).toLowerCase()]) ?? ""]]) {
    const bad = unmasked(mask);
    check(`${name}: no piece of a GitHub token or JWT is left, in any place or at any cut`, bad.length === 0, bad[0]);
  }
  for (const [name, mask] of [["mask", maskSecrets], ["title", titleOf], ["search snippet", (t) => buildSnippet(`Look ${t}`, ["look"], 400)]]) {
    const bad = shownSecrets(mask);
    check(`${name}: ${SECRET_TEXTS.length} spellings leave no value`, bad.length === 0, bad);
  }
  {
    const bad = shownSecrets((t) => titleOf(t.replaceAll("\n", "\r\n")));
    check("title: the same with Windows line ends", bad.length === 0, bad);
  }
  check("mask: ordinary texts stay as they are", changedTexts(maskSecrets).length === 0, changedTexts(maskSecrets));
  for (const piece of ["aZ3_x-9Qk7", "a.b", "token"]) {
    const started = performance.now(), title = titleOf(`Look at this: ${piece.repeat(1_000_000 / piece.length)}`), ms = performance.now() - started;
    check(`title: a megabyte of "${piece}" in one piece doesn't hold the list`, ms < 3000 && title.startsWith("Look at this: "), [Math.round(ms), title.slice(0, 40)]);
  }
  check("mask: the first part of a JWT alone is masked, an ordinary name is not", maskSecrets("a eyJfake12345 b highs_52_week.min.js") === "a ••• b highs_52_week.min.js", maskSecrets("a eyJfake12345 b highs_52_week.min.js"));
}

// ---- Antigravity ----
// A tool's input is cut at 220 characters. The cut falls into the secret, and what is left of it is masked too.
const CUT_AT = 220, CUT_PASSWORD = ["Zq9v", "Xk27"].join("");
const cutCommand = `${"echo ibis; ".repeat(17)}psql postgres://me:${CUT_PASSWORD.repeat(4)}@db.example.org/x`;
const agyHome = path.join(tmp, "gemini");
const AID = "a6170000-0000-4000-8000-000000000001";
const agyLogs = path.join(agyHome, "antigravity", "brain", AID, ".system_generated", "logs");
fs.mkdirSync(agyLogs, { recursive: true });
fs.writeFileSync(path.join(agyLogs, "transcript.jsonl"), jsonl([
  { step_index: 1, type: "USER_INPUT", source: "USER_EXPLICIT", status: "DONE", created_at: cts(1), content: `<USER_REQUEST>\nWhy is the albatross worker crashing in @[${workDir}]\n</USER_REQUEST>\n<ADDITIONAL_METADATA>meta</ADDITIONAL_METADATA>` },
  { step_index: 2, type: "PLANNER_RESPONSE", source: "MODEL", status: "DONE", created_at: cts(2), content: "Let me inspect the albatross logs.", input_tokens: 500, cache_read_tokens: 200, output_tokens: 80, tool_calls: [{ name: "default_api:run_command", args: { CommandLine: JSON.stringify("curl -H 'Authorization: Bearer secretToken123456' https://api") } }] },
  { step_index: 3, type: "GENERIC", status: "ERROR", created_at: cts(3), content: "Command exited with code 1\nOutput:\nalbatross worker OOM" },
  { step_index: 4, type: "PLANNER_RESPONSE", source: "MODEL", status: "DONE", created_at: cts(4), content: "The albatross worker ran out of memory.", input_tokens: 100, cache_read_tokens: 600, output_tokens: 40 },
]));
const AG = { AGY_HOME: agyHome };
{
  const r = run("agy-sessions.cjs", [], AG);
  check("antigravity list exits 0", r.status === 0, r.stderr);
  const row = (r.json || [])[0] || {};
  check("antigravity list reads the session, strips <USER_REQUEST> and resolves cwd", (r.json || []).length === 1 && row.sessionId === AID && row.cwd === workDir && row.cwdExists === true && !row.label.includes("USER_REQUEST"), r.json);
  const d = run("agy-sessions.cjs", ["--detail", AID], AG).json || {};
  check("antigravity detail counts the tool call and its error", d.toolUseCount === 1 && d.errorCount === 1 && d.toolSummary?.[0]?.errors === 1, d.toolSummary);
  check("antigravity detail masks a secret in tool input", d.toolCalls?.[0]?.input?.includes("•••") && !d.toolCalls?.[0]?.input?.includes("secretToken123456"), d.toolCalls);
  check("antigravity detail sums tokens", d.tokens?.input === 600 && d.tokens?.cacheRead === 800 && d.tokens?.output === 120 && d.tokens?.total === 1520, d.tokens);
  const f = run("agy-sessions.cjs", ["--filter", "albatross memory"], AG).json || [];
  check("antigravity search finds the session across user and assistant turns", f.length === 1 && f[0].matchCount > 0, f);
  {
    const home = path.join(tmp, "gemini-lines"), LID = "a6170000-0000-4000-8000-000000000002", logs = path.join(home, "antigravity", "brain", LID, ".system_generated", "logs");
    fs.mkdirSync(logs, { recursive: true });
    const calls = [["run_command", { CommandLine: cutCommand }], ["run_command", { CommandLine: LINES }], ["read_file", { Path: cutCommand }], ["grep_search", { Query: cutCommand }], ["call_mcp_tool", { ServerName: "a", ToolName: "b", Arguments: { q: cutCommand } }], ["invoke_subagent", { TypeName: "a", Role: cutCommand }], ["other_tool", { q: cutCommand }]];
    fs.writeFileSync(path.join(logs, "transcript.jsonl"), jsonl([
      { step_index: 1, type: "USER_INPUT", source: "USER_EXPLICIT", status: "DONE", created_at: cts(1), content: "<USER_REQUEST>\nWhy does the ibis export fail\n</USER_REQUEST>" },
      { step_index: 2, type: "PLANNER_RESPONSE", source: "MODEL", status: "DONE", created_at: cts(2), content: "Let me look.", tool_calls: calls.map(([name, args]) => ({ name, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, JSON.stringify(v)])) })) },
    ]));
    const shown = (run("agy-sessions.cjs", ["--detail", LID], { AGY_HOME: home }).json?.toolCalls || []).map((c) => c.input);
    const at = cutCommand.indexOf(CUT_PASSWORD);
    check("antigravity: the cut falls into the made-up secret", at < CUT_AT - 6 && at + CUT_PASSWORD.length * 4 > CUT_AT, at);
    check("antigravity: a tool's input is masked before it is cut, for every kind of tool", shown.length === calls.length && shown.every((s) => !s.includes(CUT_PASSWORD.slice(0, 6))) && shown.filter((s) => s.length > 100).length === calls.length - 1, shown);
    check("antigravity: a tool's input is masked line by line", shown[1] === LINES_MASKED, shown[1]);
  }
  const u = run("agy-sessions.cjs", ["--detail", "00000000-0000-4000-8000-000000000099"], AG);
  check("antigravity detail of an unknown id exits 2", u.status === 2, u.status);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`session readers: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
