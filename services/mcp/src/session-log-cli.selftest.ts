// `dodd log write` and the tool session_log_write do the same: each case runs through the real launcher over stdio in
// one made-up workspace and through the real command in its twin. Answers and every file must be equal, byte for byte.
//
//   node ../../ops/scripts/run-scripts.mjs src/session-log-cli.selftest.ts        (-v prints each answer)

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { openTaskStore } from "@dodd/tasks";

const CORE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const DODD = join(CORE, "ops", "scripts", "dodd.mjs");
const verbose = process.argv.includes("-v");
let pass = 0, total = 0;
function check(name: string, cond: boolean, detail: unknown = ""): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${typeof detail === "string" ? detail : JSON.stringify(detail)})` : ""}`);
}

const tmp = mkdtempSync(join(tmpdir(), "dodd-log-write-"));
const [toolWs, cmdWs] = [join(tmp, "tool side", "my work"), join(tmp, "command side", "my work")]; // with a space
const drafts = join(tmp, "drafts of mine");
const env: Record<string, string> = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(DODD_|CLAUDE_CODE_|CODEX_)/.test(k)) env[k] = v;

// Another program saves the log after the check and before the write: mkdir of the session's folder is the last step between.
const race = join(tmp, "race.mjs");
writeFileSync(race, `import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
const mk = fs.mkdirSync;
fs.mkdirSync = (p, o) => { if (String(p).endsWith("2026-11-17-race")) fs.writeFileSync(p + "/summary.md", process.env.RACE_TEXT); return mk(p, o); };
syncBuiltinESMExports();\n`);

interface Answer { ok: boolean; status?: number | null; v: any; text: string }
type Fields = { session_id: string; kind?: string; content: string | Buffer; [k: string]: unknown };

function connect(more: Record<string, string> = {}, args: string[] = []): Promise<Client> {
  const client = new Client({ name: "session-log-cli-selftest", version: "0" });
  return client.connect(new StdioClientTransport({ command: process.execPath, args: [...args, join(CORE, "services", "mcp", "bin", "dodd-mcp.mjs")], cwd: tmp, env: { ...env, DODD_HOME: toolWs, ...more }, stderr: "pipe" })).then(() => client);
}
async function viaTool(client: Client, { kind = "summary", ...f }: Fields): Promise<Answer> {
  const r = (await client.callTool({ name: "session_log_write", arguments: { ...f, kind, content: String(f.content) } })) as { isError?: boolean; content: { text: string }[] };
  const text = r.content[0].text;
  let v: any = null;
  try { v = JSON.parse(text); } catch { /* the schema's refusal is plain text */ }
  return { ok: !r.isError, v, text };
}
function dodd(args: string[], more: Record<string, string> = {}): Answer & { out: string; err: string } {
  const r = spawnSync(process.execPath, [DODD, ...args], { cwd: tmp, encoding: "utf8", env: { ...env, ...more } });
  if (verbose) console.log(`     $ dodd ${args.join(" ")}\n     exit ${r.status}\n${`${r.stdout}${r.stderr}`.trimEnd().replace(/^/gm, "     | ")}`);
  let v: any = null;
  try { v = JSON.parse(r.stdout); } catch { /* refused */ }
  return { ok: r.status === 0, status: r.status, v, text: r.stdout + r.stderr, out: r.stdout, err: r.stderr };
}
const OPTION: Record<string, string> = { session_id: "--session", if_version: "--if-version" };
function viaCommand({ content, ...f }: Fields, more: Record<string, string> = {}) {
  const file = join(drafts, "draft.md");
  writeFileSync(file, content);
  const r = dodd(["log", "write", "--ws", cmdWs, "--file", file, ...Object.entries(f).flatMap(([k, v]) => [OPTION[k] ?? `--${k}`, String(v)])], more);
  if (!readFileSync(file).equals(Buffer.from(content))) throw new Error("the command changed the file it was given");
  return r;
}

/** Every file of a workspace's content/ with its bytes. */
function filesOf(ws: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of readdirSync(join(ws, "content"), { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const file = join(e.parentPath, e.name);
    out[file.slice(ws.length)] = readFileSync(file).toString("hex");
  }
  return out;
}
const same = () => JSON.stringify(filesOf(toolWs)) === JSON.stringify(filesOf(cmdWs));
const readable = (r: Answer) => r.status === 1 && !/^\s+at |node:|\.ts:\d/m.test(r.text) && /^dodd: the log was not saved\. \S/.test(r.text);

let client: Client;
/** One case on both sides. Returns the two answers, after comparing them and the disk. */
async function both(name: string, saved: boolean, f: Fields, wants: RegExp = /./): Promise<{ tool: Answer; cmd: Answer }> {
  const before = JSON.stringify(filesOf(cmdWs));
  const tool = await viaTool(client, f);
  const cmd = viaCommand(f);
  const error = tool.v?.error as string | undefined;
  const equal = saved ? JSON.stringify(tool.v) === JSON.stringify(cmd.v) : !error || cmd.text.includes(error);
  check(`${name}: ${saved ? "saved" : "refused"} by both, with the same answer and the same bytes`,
    tool.ok === saved && cmd.ok === saved && equal && same() && wants.test(tool.text) && wants.test(cmd.text) && (saved || (readable(cmd) && JSON.stringify(filesOf(cmdWs)) === before)),
    { tool: tool.text, cmd: cmd.text, status: cmd.status, same: same() });
  return { tool, cmd };
}

const id = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const lean = (body: string, head = "") => `---\ntype: session\nschema: 3\ndate: 2026-11-19\nstatus: complete\n${head}---\n\n# Lean\n\n${body}\n`;
const read = (r: Answer, ws = cmdWs) => readFileSync(join(ws, r.v.path));
const mission = "missions/2026-11-16-review-x";

try {
  mkdirSync(drafts, { recursive: true });
  mkdirSync(join(toolWs, "content", mission, "sessions"), { recursive: true });
  writeFileSync(join(toolWs, "dodd.config.yaml"), "instance:\n  kind: personal\n");
  writeFileSync(join(toolWs, "content", mission, "README.md"), "---\ntype: mission\nstatus: active\n---\n# R\n");
  const store = openTaskStore({ contentDir: join(toolWs, "content"), stateDir: join(toolWs, ".dodd") });
  store.addProject({ key: "ATLAS", name: "Atlas" });
  const task = store.create({ title: "Keyed", project: "ATLAS", links: [`[[${mission}]]`] });
  mkdirSync(dirname(cmdWs), { recursive: true });
  cpSync(toolWs, cmdWs, { recursive: true });

  // Nothing of Dodd runs yet.
  const alone = viaCommand({ session_id: id(1), content: lean("First.") });
  check("without a dashboard or an MCP server a log is saved", alone.ok && read(alone).toString() === lean("First.", "").replace("---\n", `---\nsession_id: ${id(1)}\n`), alone.text);
  client = await connect();
  const late = await viaTool(client, { session_id: id(1), content: lean("First.") });
  check("a new log: the tool writes the same bytes to the same place and answers the same", late.ok && JSON.stringify(late.v) === JSON.stringify(alone.v) && same(), late.text);

  // Versions.
  const v1 = alone.v.version as string;
  const second = await both("a second version of the own log", true, { session_id: id(1), content: lean("Second."), if_version: v1 });
  await both("a text that is older than the file", false, { session_id: id(1), content: lean("Third."), if_version: v1 }, /has changed since the version you name/);
  const unread = await both("a text whose writer has read nothing", false, { session_id: id(1), content: lean("Third.") }, /doesn't hold all of it/);
  check("...and the refusal names the file, its version and the option that takes it",
    unread.cmd.text.includes(`version: ${second.cmd.v.version}`) && unread.cmd.text.includes(second.cmd.v.path) && unread.cmd.text.includes("--if-version <version>"), unread.cmd.text);
  await both("a text that holds all of the old one", true, { session_id: id(1), content: `${read(second.cmd).toString()}\nMore.\n` });

  // Another session's log.
  await both("a header that names another session", false, { session_id: id(2), content: lean("x", `session_id: ${id(1)}\n`) }, /names another session/);
  for (const ws of [toolWs, cmdWs]) {
    mkdirSync(join(ws, "content", mission, "sessions", "2026-11-17-both"));
    writeFileSync(join(ws, "content", mission, "sessions", "2026-11-17-both", "summary.md"), `---\ntype: session\nsession_ids: [${id(3)}, ${id(4)}]\n---\n\nOf two.\n`);
  }
  await both("a log that covers another session, too", false, { session_id: id(3), content: lean("Mine.") }, /covers sessions your text does not name/);

  // A task.
  await both("a task by its id", true, { session_id: id(10), content: lean("x"), task: task.id }, new RegExp(mission));
  await both("a task by its id in small letters", true, { session_id: id(200), content: lean("x"), task: task.id.toLowerCase() }, new RegExp(`${mission}[^]*--task ${task.id}`));
  const byKey = { session_id: id(11), content: lean("x"), task: task.key as string };
  const keyTool = await viaTool(client, byKey), keyCmd = viaCommand(byKey);
  check("a task by its key: the tool takes ids only, the command finds the id", !keyTool.ok && keyCmd.ok && keyCmd.v.folder.includes(mission), { keyTool, keyCmd });
  const byId = await viaTool(client, { ...byKey, task: task.id });
  check("...and saves what the tool saves for that id", byId.ok && JSON.stringify(byId.v) === JSON.stringify({ ...keyCmd.v }) && same(), { byId: byId.text, keyCmd: keyCmd.text });
  await both("a task id that doesn't exist", true, { session_id: id(12), content: lean("x"), task: "T-9999" }, /general/);
  const noKey = viaCommand({ session_id: id(13), content: lean("x"), task: "ATLAS-99" });
  check("a task key that doesn't exist is refused in words, and nothing is written", readable(noKey) && /no task has the key ATLAS-99/.test(noKey.text) && !/task_list/.test(noKey.text) && same(), noKey.text);
  await both("a task that is neither", false, { session_id: id(13), content: lean("x"), task: "soon" }, /task/);
  await both("no task", true, { session_id: id(13), content: lean("x") }, /general/);

  // The text.
  await both("a header with broken YAML (the tool saves it with a warning)", true, { session_id: id(20), content: "---\ntype: session\nschema: 3\ntags: [a\n---\n\n# x\n" }, /warnings/);
  await both("a header without its date", false, { session_id: id(21), content: lean("x").replace("date: 2026-11-19\n", "") }, /date/);
  await both("a header that is never closed", true, { session_id: id(22), content: "---\ntype: session\n\n# x\n" });
  const crlf = await both("CRLF", true, { session_id: id(23), content: lean("One.\nTwo.").replace(/\n/g, "\r\n") });
  check("...and its line ends stay", read(crlf.cmd).toString().includes("One.\r\nTwo.\r\n"));
  const bom = await both("a BOM", true, { session_id: id(24), content: `\uFEFF${lean("Ärger")}` });
  check("...which is left out, as the tool does", read(bom.cmd).subarray(0, 3).toString() === "---" && read(bom.cmd).includes("Ärger"));
  await both("an empty file", false, { session_id: id(25), content: "" }, /content is empty/);
  await both("a token in the text", false, { session_id: id(25), content: lean(`ghp_${"B".repeat(36)}`) }, /token-github/);
  await both("a text over 64 KB", false, { session_id: id(25), content: lean("x".repeat(70_000)) }, /takes at most/);
  for (const [what, bytes] of [["Latin-1", Buffer.from(lean("Caf\u00e9"), "latin1")], ["UTF-16", Buffer.from(`\uFEFF${lean("x")}`, "utf16le")]] as const) {
    const r = viaCommand({ session_id: id(25), content: bytes });
    check(`a file in ${what} is refused, and nothing is written`, readable(r) && /isn't UTF-8/.test(r.text) && same(), r.text);
  }
  for (const [what, file, says] of [["a file that isn't there", join(drafts, "none.md"), /There is no file/], ["a folder", drafts, /is a folder/]] as const) {
    const r = dodd(["log", "write", "--ws", cmdWs, "--file", file, "--session", id(25)]);
    check(`${what} is refused in words`, readable(r) && says.test(r.text) && same(), r.text);
  }

  // Outside the workspace.
  const outside = join(tmp, "outside");
  mkdirSync(join(outside, "sessions"), { recursive: true });
  for (const ws of [toolWs, cmdWs]) symlinkSync(outside, join(ws, "content", "missions", "linked"), "junction");
  await both("a home outside the workspace", false, { session_id: id(30), content: lean("x"), home: "missions/../../outside" }, /home must be/);
  await both("an absolute home", false, { session_id: id(30), content: lean("x"), home: outside }, /home must be/);
  await both("a home behind a link that leads outside", false, { session_id: id(30), content: lean("x"), home: "missions/linked" }, /goes through a link/);
  const slug = await both("a slug that climbs", true, { session_id: id(31), content: lean("x"), slug: "../../../outside", date: "2026-11-19" });
  check("...stays in the sessions folder, and nothing is outside", slug.cmd.v.path === "content/missions/general/sessions/2026-11-19-outside/summary.md" && readdirSync(join(outside, "sessions")).length === 0 && readdirSync(outside).length === 1, slug.cmd.text);

  // The other kinds and fields.
  for (const kind of ["handoff", "learnings", "interaction-log", "checkpoint"]) await both(`kind ${kind}`, true, { session_id: id(40), kind, content: "# Text\n" });
  await both("an unknown kind", false, { session_id: id(40), kind: "note", content: "# x\n" }, /kind/);
  await both("a wrong date", false, { session_id: id(41), date: "tomorrow", content: "# x\n" }, /date/);
  await both("a bad session id", false, { session_id: "x", content: "# x\n" }, /not a session id/);

  // Whose log it is, when --session is not given.
  const draft = join(drafts, "handoff.md");
  const from = (more: Record<string, string>, head = "") => { writeFileSync(draft, `---\ntype: session\n${head}---\n\n# x\n`); return dodd(["log", "write", "--file", draft], { DODD_HOME: cmdWs, ...more }); };
  let r = from({ CLAUDE_CODE_SESSION_ID: id(50) });
  check("the session of the environment, the workspace of DODD_HOME, the kind of the file's name", r.ok && r.v.path.endsWith("/handoff.md") && read(r).toString().includes(`session_id: ${id(50)}`), r.text);
  check("the thread id of Codex counts, too", read(from({ CODEX_THREAD_ID: id(51) })).toString().includes(id(51)));
  check("without one, the session that the header names", from({}, `session_id: ${id(52)}\n`).ok);
  r = from({ CLAUDE_CODE_SESSION_ID: id(53) }, `session_id: ${id(52)}\n`);
  check("the environment goes before the header: the log of another session is refused", readable(r) && /names another session/.test(r.text), r.text);
  check("of two ids in the environment the one that the header names", from({ CLAUDE_CODE_SESSION_ID: id(54), CODEX_THREAD_ID: id(55) }, `session_id: ${id(55)}\n`).ok);
  for (const [what, a] of [["no id anywhere", from({})], ["two ids and a header without one", from({ CLAUDE_CODE_SESSION_ID: id(54), CODEX_THREAD_ID: id(55) })]] as const) {
    check(`${what} is refused, and names --session`, readable(a) && /--session <id>/.test(a.text), a.text);
  }

  for (const [what, a] of [["two ids, and a header with both", from({ CLAUDE_CODE_SESSION_ID: id(54), CODEX_THREAD_ID: id(55) }, `session_ids: [${id(54)}, ${id(55)}]\n`)], ["no id, and a header with two", from({}, `session_ids: [${id(54)}, ${id(55)}]\n`)]] as const) {
    check(`${what} is refused: it could be the log of either`, readable(a) && /--session <id>/.test(a.text), a.text);
  }
  check("an id that isn't valid doesn't count: the other one is the session", read(from({ CLAUDE_CODE_SESSION_ID: "not an id", CODEX_THREAD_ID: id(56) })).toString().includes(id(56)));
  const rel = spawnSync(process.execPath, [DODD, "log", "write", "--file", "handoff.md", "--session", id(57)], { cwd: drafts, encoding: "utf8", env: { ...env, DODD_HOME: cmdWs } });
  check("a file named from the folder the command runs in", rel.status === 0, rel.stderr);

  // The save goes wrong at its last step: the disk is full, or the process is ended.
  const last = join(tmp, "last.mjs");
  writeFileSync(last, `import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
const mv = fs.renameSync;
fs.renameSync = (a, b) => { if (!String(b).endsWith(process.env.LAST === "mission" ? "README.md" : "handoff.md")) return mv(a, b); if (process.env.LAST === "kill") process.kill(process.pid, "SIGKILL"); throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }); };
syncBuiltinESMExports();\n`);
  const lastStep = { NODE_OPTIONS: `--import=${pathToFileURL(last).href}` };
  const saves = () => JSON.stringify(Object.keys(filesOf(cmdWs)).filter((f) => f.endsWith(".md")));
  const untouched = saves();
  r = from({ CLAUDE_CODE_SESSION_ID: id(58), ...lastStep });
  check("a full disk: exit 1 and the reason", readable(r) && /ENOSPC/.test(r.text) && saves() === untouched, r.text);
  const sessions = join(cmdWs, "content", "missions", "general", "sessions");
  const left = () => readdirSync(sessions).filter((d) => !readdirSync(join(sessions, d)).length);
  check("...and no empty folder is left", left().length === 0, left());
  const readme = join(sessions, "..", "README.md");
  const readmeText = readFileSync(readme);
  rmSync(readme);
  r = from({ CLAUDE_CODE_SESSION_ID: id(58), LAST: "mission", ...lastStep });
  check("nor when the disk is full at the README of the mission", readable(r) && /ENOSPC/.test(r.text) && !existsSync(readme) && left().length === 0, [r.text, left()]);
  writeFileSync(readme, readmeText);
  r = from({ CLAUDE_CODE_SESSION_ID: id(59), LAST: "kill", ...lastStep });
  check("a save that is ended in the middle: exit 1, and it says so", r.status === 1 && r.out === "" && saves() === untouched && (process.platform === "win32" || /ended before it was done/.test(r.err)), r);
  // Nobody reads the answer: printing it fails with EPIPE, on every platform and each time.
  const deaf = join(tmp, "deaf.mjs");
  writeFileSync(deaf, `process.stdout.write = () => { process.nextTick(() => process.stdout.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }))); return false; };\n`);
  r = from({ CLAUDE_CODE_SESSION_ID: id(61), NODE_OPTIONS: `--import=${pathToFileURL(deaf).href}` });
  check("nobody reads the answer: the log is saved, exit 0, and there is no stack trace", r.status === 0 && r.text === "" && saves() !== untouched, r);

  // The same lock: while another save has its turn, neither writes.
  const held = [toolWs, cmdWs].map((ws) => { const db = new DatabaseSync(join(ws, ".dodd", "run", "session-log-writes.sqlite")); db.exec("BEGIN IMMEDIATE"); return db; });
  const disk = () => JSON.stringify([toolWs, cmdWs].map(filesOf));
  const free = disk();
  const [busyTool, busyCmd] = [await viaTool(client, { session_id: id(60), content: lean("x") }), viaCommand({ session_id: id(60), content: lean("x") })];
  for (const db of held) db.close();
  check("while another save has its turn, both say so and write nothing", !busyTool.ok && readable(busyCmd) && [busyTool, busyCmd].every((a) => /in progress; try again/.test(a.text)) && disk() === free, { busyTool, busyCmd });

  // The file changes between reading and writing.
  const RACE_TEXT = `---\nsession_id: ${id(70)}\n---\n\nSaved in between.\n`;
  const old = `---\nsession_id: ${id(70)}\n---\n\nOld.\n`;
  const at = join("content", mission, "sessions", "2026-11-17-race");
  for (const ws of [toolWs, cmdWs]) { mkdirSync(join(ws, at)); writeFileSync(join(ws, at, "summary.md"), old); }
  const preload = pathToFileURL(race).href;
  const racing = await connect({ RACE_TEXT }, ["--import", preload]);
  const f = { session_id: id(70), content: `${old}\nMore.\n` };
  const raceTool = await viaTool(racing, f);
  await racing.close();
  const raceCmd = viaCommand(f, { RACE_TEXT, NODE_OPTIONS: `--import=${preload}` });
  check("a file that changes between reading and writing is kept by both", !raceTool.ok && readable(raceCmd) && raceCmd.text.includes(raceTool.v.error) && raceCmd.text.includes(raceTool.v.version)
    && [toolWs, cmdWs].every((ws) => readFileSync(join(ws, at, "summary.md"), "utf8") === RACE_TEXT), { raceTool, raceCmd });

  // The program that runs the command may not write there (Codex's sandbox, from another project's folder).
  const denied = join(tmp, "denied.mjs");
  writeFileSync(denied, `import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
const mk = fs.mkdirSync;
fs.mkdirSync = (p, o) => { if (String(p).endsWith("2026-11-17-denied")) throw Object.assign(new Error("EROFS: read-only file system, mkdir '" + p + "'"), { code: "EROFS" }); return mk(p, o); };
syncBuiltinESMExports();\n`);
  const noRight = viaCommand({ session_id: id(75), content: lean("x"), slug: "denied", date: "2026-11-17" }, { NODE_OPTIONS: `--import=${pathToFileURL(denied).href}` });
  check("without the right to write into the workspace, the refusal says how to go on", readable(noRight) && /EROFS/.test(noRight.text) && /Ask your user for the right to write into the workspace, then run the same command again; keep your text/.test(noRight.text), noRight.text);

  // What was typed wrong: 2, with the help, and nothing written.
  const before = JSON.stringify(filesOf(cmdWs));
  const typed = (...args: string[]) => dodd(["log", ...args, "--ws", cmdWs]);
  for (const [what, a] of [["no words", typed()], ["another word", typed("read", "--file", draft)], ["no --file", typed("write")], ["--file without a value", dodd(["log", "write", "--ws", cmdWs, "--file"])],
    ["--file twice", typed("write", "--file", draft, "--file", draft)], ["an unknown option", typed("write", "--file", draft, "--force")], ["words after --", dodd(["log", "write", "--ws", cmdWs, "--file", draft, "--", "x"])],
    ["no such workspace", dodd(["log", "write", "--file", draft, "--ws", join(tmp, "nowhere")])]] as const) {
    check(`${what}: exit 2, and nothing is written`, a.status === 2 && a.out === "" && /^dodd: /.test(a.err) && !/^\s+at /m.test(a.err) && JSON.stringify(filesOf(cmdWs)) === before, a.text);
  }
  mkdirSync(join(tmp, "empty"));
  r = dodd(["log", "write", "--file", draft, "--session", id(80), "--ws", join(tmp, "empty")]);
  check("a folder without content/ is refused, and stays empty", readable(r) && /has no content\/ folder/.test(r.text) && readdirSync(join(tmp, "empty")).length === 0, r.text);
  check("...and the refusal names --ws, which goes before DODD_HOME", /--ws <folder>/.test(r.text), r.text);
  r = dodd(["log", "write", "--file", draft, "--session", id(80), "--ws", CORE]);
  check("the core itself is no workspace", readable(r) && !existsSync(join(CORE, "content")), r.text);
  check("--help says it all and ends with 0", dodd(["log", "--help"]).status === 0);
  await client.close();
} finally {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
console.log(`\nsession-log-cli selftest: ${pass}/${total}`);
process.exitCode = pass === total ? 0 : 1;
