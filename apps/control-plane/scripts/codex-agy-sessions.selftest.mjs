// Self-test of codex-sessions.cjs and agy-sessions.cjs, started as the dashboard starts them, with invented histories.
//   node scripts/codex-agy-sessions.selftest.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-readers-")));
after(() => fs.rmSync(HOME, { recursive: true, force: true }));
/** Two values that look like keys, put together here so that the file holds none. */
const [KEY, OTHER_KEY] = ["a1B2", "c3D4"].map((piece) => ["gh", "p_", piece.repeat(9)].join(""));

function write(file, lines) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((line) => `${typeof line === "string" ? line : JSON.stringify(line)}\n`).join(""));
  return file;
}
function start(tool, args, codexHome = "codex") {
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, CODEX_HOME: path.join(HOME, codexHome), AGY_HOME: path.join(HOME, "agy") };
  return spawnSync(process.execPath, [path.join(import.meta.dirname, `${tool}-sessions.cjs`), ...args], { env, encoding: "utf8", windowsHide: true, timeout: 20_000 });
}
function read(tool, ...args) {
  const ran = start(tool, args);
  assert.equal(ran.stderr, "");
  assert.ok(![KEY, OTHER_KEY].some((key) => ran.stdout.includes(key)), "no answer shows a key");
  return JSON.parse(ran.stdout);
}

const at = (minute) => new Date(Date.UTC(2026, 11, 1, 8, minute)).toISOString();
const item = (minute, payload) => ({ timestamp: at(minute), type: "response_item", payload });
const codexFile = (id) => path.join(HOME, "codex", "sessions", "2026", "12", "01", `rollout-2026-12-01T08-00-00-${id}.jsonl`);
const codex = (id, ...lines) => write(codexFile(id), [
  { timestamp: at(0), type: "session_meta", payload: { id, cwd: HOME, timestamp: at(0), originator: "codex-tui", source: "cli" } },
  item(1, { type: "message", role: "user", content: [{ type: "input_text", text: `Count the herons for ${id}` }] }),
  ...lines,
]);
const codexCall = (id, name, output) => [
  item(2, { type: "custom_tool_call", name, input: "x", call_id: id }), item(2, { type: "custom_tool_call_output", call_id: id, output }),
];
const agyFile = (id) => path.join(HOME, "agy", "antigravity", "brain", id, ".system_generated", "logs", "transcript.jsonl");
const agy = (id, words, ...lines) => write(agyFile(id), [
  { type: "USER_INPUT", step_index: 1, created_at: at(1), content: `<USER_REQUEST>${words}</USER_REQUEST>` }, ...lines,
]);
const agyAnswer = (more) => ({ type: "PLANNER_RESPONSE", step_index: 2, created_at: at(2), content: "Yes", ...more });

const ODD_LINES = ["null", "5", '"text"', "[1]", "{torn", ""];
const callsOf = (detail) => detail.messages.flatMap((entry) => entry.parts ?? []).find((part) => part.type === "tools").calls;

test("a line that holds no record costs neither the list nor the session", () => {
  codex("odd", ...ODD_LINES);
  agy("odd", "Count the herons", ...ODD_LINES);
  for (const tool of ["codex", "agy"]) {
    assert.deepEqual(read(tool).map((row) => row.sessionId), ["odd"]);
    assert.deepEqual(read(tool, "--filter", "herons").map((row) => row.matchIn), ["you"]);
  }
  assert.equal(read("codex", "--tree").rows.length, 1);
  assert.equal(read("codex", "--detail", "odd").totalLines, 7, "they count as lines, only the empty one doesn't");
});

test("a tool may have any name", () => {
  const names = ["constructor", "toString", "constructor"];
  codex("names", ...names.flatMap((name, i) => codexCall(`c${i}`, name, "fine")));
  agy("names", "Any name", agyAnswer({ tool_calls: [...names, "__proto__"].map((name) => ({ name })) }));
  assert.deepEqual(callsOf(read("codex", "--detail", "names")), { constructor: 2, toString: 1 });
  assert.deepEqual(Object.entries(callsOf(read("agy", "--detail", "names"))), [["constructor", 2], ["toString", 1], ["__proto__", 1]]);
});

test("Codex: which failed calls were refused, and how many", () => {
  const refusal = 'exec_command failed: Rejected("rejected by user")';
  const printed = `Script failed\n${"a printed line\n".repeat(400)}`;
  const answers = {
    plain: ["patch rejected by user", true],
    capital: ["exec_command failed: Rejected by user", true],
    late: [`${printed}Script error:\n${refusal}`, true],
    tooLate: [`${printed}Script error:\n${"x".repeat(4000)}${refusal}`, false],
    printed: [`Script failed\n${refusal}`, false],
    before: [`Script failed\nScript error:\n${refusal}\nScript error:\nother`, false],
    ran: ["Exit code: 1\nrejected by user", false],
    blanks: ['{"exit_code" : 3}', false],
  };
  codex("refused", ...Object.entries(answers).flatMap(([id, [answer]]) => codexCall(id, "patch", answer)), ...codexCall("fine", "patch", '{"exit_code" : 0}'));
  const { toolSummary, toolCalls, errorCount } = read("codex", "--detail", "refused");
  assert.deepEqual(toolCalls.filter((call) => call.error).map((call) => [call.id, call.blocked]), Object.entries(answers).map(([id, [, blocked]]) => [id, blocked]));
  assert.deepEqual(toolSummary, [{ name: "patch", count: 9, errors: 8, blocked: 3 }]);
  assert.equal(errorCount, 8);
});

test("keys are hidden in titles, messages, results and what Codex notes about a session", () => {
  agy("keys", `Perch ${KEY}`, agyAnswer({ tool_calls: [{ name: "look" }] }), { type: "GENERIC", status: "ERROR", content: `Bad ${KEY}` });
  const shown = read("agy", "--detail", "keys");
  assert.deepEqual([shown.label, shown.userMessages[0].content, shown.toolCalls[0].result], ["Perch •••", "Perch •••", "Bad •••"]);
  agy("next-line", "password:\nviolet lantern");
  assert.equal(read("agy", "--detail", "next-line").label, "password: •••", "also a value that comes to stand behind its name");

  write(codexFile("keys"), [
    { type: "session_meta", payload: { id: "keys", originator: `o ${KEY}`, agent_nickname: `n ${KEY}`, source: { subagent: {} } } },
    { type: "turn_context", payload: { model: `m ${KEY}` } },
  ]);
  const { originator, agentNickname, model } = read("codex", "--detail", "keys");
  assert.deepEqual([originator, agentNickname, model], ["o •••", "n •••", "m •••"]);
});

test("values are hidden in the arguments of a call, in notes and in names, in every spelling", async () => {
  const { SECRET_TEXTS } = await import("../../../packages/core-lib/src/fixtures/secret-texts.mjs");
  const note = (text) => item(3, { type: "message", role: "user", content: `<subagent_notification>${text}</subagent_notification>` });
  const shown = [];
  // Few in one session, since a long timeline is cut.
  for (let from = 0; from < SECRET_TEXTS.length; from += 40) {
    const some = SECRET_TEXTS.slice(from, from + 40);
    agy("spellings", "Spellings", ...some.map(([, text]) => agyAnswer({ tool_calls: [{ name: "call_mcp_tool", args: { ServerName: "s", Arguments: JSON.stringify({ note: text }) } }, { name: "own", args: { note: JSON.stringify({ note: text }) } }] })));
    codex("spellings", ...some.flatMap(([, text], i) => [note(text), note(JSON.stringify({ status: { completed: text } })), item(3, { type: "function_call", name: "f", call_id: `c${i}`, arguments: JSON.stringify({ about: { note: text } }) })]));
    const inputs = read("agy", "--detail", "spellings").toolCalls.map((call) => call.input);
    const { messages, toolCalls } = read("codex", "--detail", "spellings");
    const notes = messages.filter((entry) => entry.taskType === "subagent").map((entry) => entry.summary);
    assert.deepEqual([inputs.length, notes.length, toolCalls.length], [2 * some.length, 2 * some.length, some.length]);
    some.forEach(([name, , ...values], i) => {
      const places = { argument: inputs[2 * i], own: inputs[2 * i + 1], note: notes[2 * i], data: notes[2 * i + 1], call: toolCalls[i].input };
      for (const [place, text] of Object.entries(places)) if (values.some((value) => text.includes(value))) shown.push(`${place}: ${name}: ${text}`);
    });
  }
  assert.deepEqual(shown, []);
});

test("arguments that go very deep don't stop the reader", () => {
  const deep = `${'{"a":'.repeat(6000)}1${"}".repeat(6000)}`;
  agy("deep", "Deep", agyAnswer({ tool_calls: [{ name: "call_mcp_tool", args: { ServerName: "s", Arguments: deep } }] }));
  codex("deep", item(3, { type: "function_call", name: "f", call_id: "c", arguments: deep }));
  for (const from of ["agy", "codex"]) assert.equal(read(from, "--detail", "deep").toolCalls.length, 1);
});

test("a value whose name stands in a tag is hidden, and the words of a note stay", () => {
  codex("tags", ...["<password>violet</password>", '{"status":{"completed":"Both herons are counted.\\nNothing is left."}}'].map((text) => item(3, { type: "message", role: "user", content: `<subagent_notification>${text}</subagent_notification>` })));
  write(path.join(HOME, "codex", "session_index.jsonl"), [{ id: "tags", thread_name: "Perch <token>violet</token> now" }]);
  const { label, messages } = read("codex", "--detail", "tags");
  assert.equal(label, "Perch ••• now");
  assert.deepEqual(messages.filter((entry) => entry.taskType).map((entry) => entry.summary), ["•••", '{"status":{"completed":"Both herons are counted.\\nNothing is left."}}']);
  fs.rmSync(path.join(HOME, "codex", "session_index.jsonl"));
});

test("a search finds words that stand in different texts of one session", () => {
  codex("two", ...codexCall("a", "look", "an egret"), item(3, { type: "message", role: "assistant", content: "a bittern" }));
  agy("two", "an egret", agyAnswer({ content: "a bittern" }));
  for (const tool of ["codex", "agy"]) assert.deepEqual(read(tool, "--filter", "egret bittern").map((row) => [row.sessionId, row.matchCount]), [["two", 2]]);
  assert.deepEqual(read("agy", "--filter", "egret nowhere"), []);
});

test("a call that fails is listed, also behind the first 400", () => {
  codex("many", ...Array.from({ length: 402 }, (_, i) => codexCall(`c${i}`, "look", `Exit code: ${i === 400 ? 1 : 0}`)).flat());
  agy("many", "Many", agyAnswer({ tool_calls: Array.from({ length: 402 }, () => ({ name: "look" })) }), ...Array.from({ length: 402 }, (_, i) => ({ type: "GENERIC", status: i === 400 ? "ERROR" : "DONE", content: "x" })));
  for (const tool of ["codex", "agy"]) {
    const { toolCalls, toolUseCount, errorCount } = read(tool, "--detail", "many");
    assert.deepEqual([toolCalls.length, toolCalls[400].error, toolUseCount, errorCount], [401, true, 402, 1]);
  }
});

test("Codex: the tree with a ring of parents, and with two files of one session", () => {
  const child = (id, parent) => write(codexFile(id), [{ type: "session_meta", payload: { id, parent_thread_id: parent, source: { subagent: {} } } }, item(1, { type: "message", role: "user", content: `From ${id}` })]);
  child("ring-a", "ring-b");
  child("ring-b", "ring-a");
  const [older, newer] = ["older", "newer"].map((name) => write(codexFile(`${name}-copy`), [{ type: "session_meta", payload: { id: "copied" } }, item(1, { type: "message", role: "user", content: `The ${name} one` })]));
  for (const [first, second] of [[older, newer], [newer, older]]) {
    fs.utimesSync(first, 1000, 1000);
    fs.utimesSync(second, 2000, 2000);
    const { rows } = read("codex", "--tree");
    assert.ok(!JSON.stringify(rows).includes("ring-"));
    assert.deepEqual(rows.filter((row) => row.sessionId === "copied").map((row) => row.file), [second]);
  }
});

test("Codex: the tree counts what can't be opened", (t) => {
  write(path.join(HOME, "closed-folder", "sessions"), ["a file where the folder should be"]);
  assert.deepEqual(JSON.parse(start("codex", ["--tree"], "closed-folder").stdout), { rows: [], unreadable: 1, broken: 0 });
  if (process.platform === "win32" || process.getuid() === 0) return t.diagnostic("no file can be closed for this user");
  fs.chmodSync(write(path.join(HOME, "closed-file", "sessions", "rollout-x.jsonl"), ["{}"]), 0);
  assert.deepEqual(JSON.parse(start("codex", ["--tree"], "closed-file").stdout), { rows: [], unreadable: 1, broken: 0 });
});

test("a session that is not there is said in the words that the dashboard looks for", () => {
  for (const [tool, words] of [["codex", /^Session nowhere not found under /], ["agy", /^Session not found: nowhere\n$/]]) {
    const { status, stdout, stderr } = start(tool, ["--detail", "nowhere"]);
    assert.deepEqual([status, stdout], [2, ""]);
    assert.match(stderr, words);
  }
});

test("a key in the name of a tool is hidden, and two such tools stay two", () => {
  const names = [`look:${KEY}`, `look:${OTHER_KEY}`, `look:${KEY}`];
  codex("masked", ...names.flatMap((name, i) => codexCall(`c${i}`, name, "Exit code: 1")));
  agy("masked", "Hidden names", agyAnswer({ tool_calls: names.map((name) => ({ name, args: { a: "roost" } })) }));
  for (const detail of [read("codex", "--detail", "masked", "--tree"), read("agy", "--detail", "masked")]) {
    assert.deepEqual(detail.toolSummary.map(({ name, count }) => [name, count]), [["look:•••", 2], ["look:•••", 1]]);
    assert.deepEqual(callsOf(detail), { "look:•••": 3 });
  }
  assert.equal(read("agy", "--filter", "roost")[0].matchSnippet, 'look:••• {"a":"**roost**"}');
  assert.deepEqual(read("agy", "--filter", KEY), []);
});

test("Antigravity: counts that are no numbers, and an empty list of cut fields", () => {
  agy("counts", "Counts", agyAnswer({ input_tokens: "many", output_tokens: 3, truncated_fields: [] }), agyAnswer({ input_tokens: "50", cache_read_tokens: null, output_tokens: {}, truncated_fields: ["content"] }),
    { type: "USER_INPUT", content: "And these", truncated_fields: [] });
  const { tokens, messages } = read("agy", "--detail", "counts");
  assert.deepEqual(tokens, { input: 50, output: 3, cacheRead: 0, cacheWrite: 0, total: 53 });
  assert.deepEqual(messages.map((entry) => (entry.parts?.[0] ?? entry).truncated), [false, false, true, false]);
});

const project = path.join(HOME, "wood");
write(path.join(project, "package.json"), ["{}"]);
write(path.join(project, "nests", "list.md"), ["x"]);
const folderOf = (id) => read("agy", "--limit", "99").find((row) => row.sessionId === id);

test("Antigravity: a folder is shown whole", () => {
  const worktree = path.join(HOME, `tree-${"0a1b2c3d".repeat(4)}`);
  write(path.join(worktree, "package.json"), ["{}"]);
  agy("whole", `In @[${worktree}]`);
  assert.equal(folderOf("whole").cwd, worktree);
});

test("Antigravity: a folder that is there, named by a file that is not", () => {
  agy("gone", `In @[${path.join(project, "gone.md")}]`);
  assert.deepEqual([folderOf("gone").cwd, folderOf("gone").cwdExists], [project, true]);
});

test("Antigravity: the first folder in the order of the file counts", () => {
  const call = { name: "read_file", args: { Path: JSON.stringify(path.join(project, "nests", "list.md")) } };
  agy("order-of-folders", "hello", agyAnswer({ tool_calls: [call] }), { type: "USER_INPUT", content: "Now @[/nowhere/hill]" });
  assert.equal(folderOf("order-of-folders").cwd, project);
});

test("Antigravity: the folder of a session", () => {
  const folders = {
    there: [path.join(project, "nests", "list.md"), project, true],
    address: ["file:///nowhere/at/all", "/nowhere/at/all", false],
    drive: ["file:///Q:/nowhere/x", "Q:/nowhere/x", false],
    computer: ["file://computer/share", "//computer/share", false],
    share: ["\\\\computer\\share\\a.md", "\\\\computer\\share", false],
    // On Linux and macOS this is the project itself, so a look at the disk would find it.
    slashes: [`/${project}`, process.platform === "win32" ? undefined : `/${project}`, false],
    second: [`] @[${project}`, project, true],
    letters: ["/x/.Gemini/Antigravity/Brain/7", undefined, undefined],
    alike: ["/x/my.gemini/antigravity/brain", "/x/my.gemini/antigravity/brain", false],
  };
  for (const [id, [named]] of Object.entries(folders)) agy(`folder-${id}`, `In @[${named}]`);
  const rows = new Map(read("agy", "--limit", "99").map((row) => [row.sessionId, row]));
  for (const [id, [, cwd, cwdExists]] of Object.entries(folders)) {
    if (cwd) assert.deepEqual([rows.get(`folder-${id}`).cwd, rows.get(`folder-${id}`).cwdExists], [cwd, cwdExists], id);
  }
  assert.ok(!("cwd" in rows.get("folder-letters")), "a folder of Antigravity itself says nothing");
});

test("Antigravity: no link below the folder of a session is followed", (t) => {
  const real = agyFile("linked-from");
  agy("linked-from", "Behind a link");
  const brainOf = (id) => path.join(HOME, "agy", "antigravity", "brain", id);
  try {
    fs.mkdirSync(brainOf("link-system"), { recursive: true });
    fs.symlinkSync(path.join(brainOf("linked-from"), ".system_generated"), path.join(brainOf("link-system"), ".system_generated"), "junction");
    fs.mkdirSync(path.join(brainOf("link-logs"), ".system_generated"), { recursive: true });
    fs.symlinkSync(path.dirname(real), path.dirname(agyFile("link-logs")), "junction");
    fs.mkdirSync(path.dirname(agyFile("link-file")), { recursive: true });
    fs.symlinkSync(real, agyFile("link-file"));
  } catch (error) {
    if (error.code !== "EPERM") throw error;
    t.diagnostic("this user may not make a link to a file");
  }
  assert.deepEqual(read("agy", "--filter", "behind").map((row) => row.sessionId), ["linked-from"]);
});

test("Antigravity: tools called equally often stand in the order of a dictionary", () => {
  agy("order", "Order", agyAnswer({ tool_calls: ["a_x", "B_x", "aX", "ä", "b"].map((name) => ({ name })) }));
  assert.deepEqual(read("agy", "--detail", "order").toolSummary.map(({ name }) => name), ["ä", "a_x", "aX", "b", "B_x"]);
});

test("Codex: only real tags go from the name of a thread", () => {
  const names = { "tag-none": ["If a < b and c > d", "If a < b and c > d"], "tag-some": ["use <my_tag> and <a.b>", "use and <a.b>"], "tag-image": ["Look at <image name=[Image #1]>", "Look at <image name=[Image #1]>"] };
  for (const id of Object.keys(names)) codex(id);
  write(path.join(HOME, "codex", "session_index.jsonl"), Object.entries(names).map(([id, [thread_name]]) => ({ id, thread_name })));
  const labels = new Map(read("codex", "--limit", "99").map((row) => [row.sessionId, row.label]));
  for (const [id, [, label]] of Object.entries(names)) assert.equal(labels.get(id), label);
});

test("Codex: a total of 0, and a session with nothing but a call of another kind", () => {
  codex("total", { type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 9, output_tokens: 5, total_tokens: 0 } } } });
  assert.equal(read("codex", "--detail", "total").tokens.total, 14);
  write(codexFile("shell"), [{ type: "session_meta", payload: { id: "shell" } }, item(1, { type: "local_shell_call" })]);
  assert.ok(read("codex", "--tree").rows.some((row) => row.sessionId === "shell"));
  assert.equal(read("codex", "--detail", "shell").toolUseCount, 0);
});

test("the lines of a file are whole, wherever a piece of it ends", () => {
  const { linesFrom } = createRequire(import.meta.url)("./sessions-calls.cjs");
  const file = path.join(HOME, "lines.txt");
  const lines = ["", ...["x", "xy", "xyz"].map((start) => start + "\u20ac".repeat(70_000)), "the last one, which nothing ends"]; // a letter of three bytes lies across each edge once
  fs.writeFileSync(file, lines.join("\n"));
  assert.ok([...linesFrom(file)].every((line, i) => line === lines[i]));
  assert.equal([...linesFrom(file)].length, lines.length);
});

test("a session that is being written: the open last line does no harm", () => {
  fs.appendFileSync(codex("written"), '{"timestamp":"2026-12-01T09:00:00.000Z","type":"resp');
  fs.appendFileSync(agy("written", "Being written"), '{"type":"USER_INPUT","content":"to');
  assert.equal(read("codex").find((row) => row.sessionId === "written").label, "Count the herons for written");
  assert.equal(read("codex", "--detail", "written").userMessageCount, 1);
  assert.equal(read("agy", "--detail", "written").userMessageCount, 1);
});
