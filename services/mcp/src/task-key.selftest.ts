// presence_set takes a task by its key as well as by its id, and the session log that
// follows lands under that task's mission. Against the real launcher over stdio and a
// made-up workspace.
//
//   node ../../ops/scripts/run-scripts.mjs src/task-key.selftest.ts

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { openTaskStore } from "@dodd/tasks";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = ""): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${detail})` : ""}`);
}

const LAUNCHER = resolve(dirname(fileURLToPath(import.meta.url)), "..", "bin", "dodd-mcp.mjs");
const ws = mkdtempSync(join(tmpdir(), "dodd-mcp-key-"));
const contentDir = join(ws, "content");
const stateDir = join(ws, ".dodd");
const mission = "content/missions/2026-11-16-review-x";
mkdirSync(join(ws, mission, "sessions"), { recursive: true });
writeFileSync(join(ws, mission, "README.md"), "---\ntype: mission\nstatus: active\n---\n# R\n");

const env: Record<string, string> = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== "CLAUDE_CODE_SESSION_ID") env[k] = v;
env.DODD_HOME = ws;
const client = new Client({ name: "task-key-selftest", version: "0" });

async function call(name: string, args: Record<string, unknown>): Promise<{ err: boolean; v: any }> {
  const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text?: string }[] };
  const text = r.content[0]?.text ?? "";
  try {
    return { err: !!r.isError, v: JSON.parse(text) };
  } catch {
    return { err: !!r.isError, v: text };
  }
}

const sid = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const record = (n: number) => {
  const file = join(stateDir, "presence", `${sid(n)}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
};
/** The folder a summary written without a mission or task goes to. */
const logFolder = async (n: number): Promise<string> => {
  const r = await call("session_log_write", { session_id: sid(n), kind: "summary", content: "# Done\n" });
  return r.err ? JSON.stringify(r.v) : r.v.folder;
};

try {
  openTaskStore({ contentDir, stateDir }).addProject({ key: "ATLAS", name: "Atlas" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [LAUNCHER], cwd: ws, env, stderr: "pipe" }));
  const made = (await call("task_create", { title: "Keyed", project: "ATLAS" })).v;
  check("the made-up task has an id and a key", made.id === "T-0001" && made.key === "ATLAS-1", JSON.stringify(made));
  const file = join(contentDir, "tasks", readdirSync(join(contentDir, "tasks")).find((f) => f.startsWith("T-0001-"))!);
  writeFileSync(file, readFileSync(file, "utf8").replace(/^---\n/, '---\nlinks:\n  - "[[2026-11-16-review-x]]"\n'));

  for (const [n, task] of [[1, "T-0001"], [2, "ATLAS-1"], [3, "  atlas-1 "], [10, "t-0001"]] as const) {
    const set = await call("presence_set", { session_id: sid(n), task });
    check(`presence_set with ${JSON.stringify(task)} stores the id`, !set.err && set.v.task === "T-0001" && record(n)?.task === "T-0001", JSON.stringify(set.v));
    const folder = await logFolder(n);
    check(`the log after presence_set with ${JSON.stringify(task)} lands under the task's mission`, folder.startsWith(`${mission}/sessions/`), folder);
  }

  // An unknown key: a sentence that says what to do, and nothing of the call is saved.
  await call("presence_set", { session_id: sid(4), doing: "before", task: "T-0001" });
  for (const session of [4, 5]) {
    const r = await call("presence_set", { session_id: sid(session), doing: "after", task: "ATLAS-99" });
    check(`an unknown key is refused with what to do (${session === 4 ? "a record" : "no record"} there)`, r.err && /no task has the key ATLAS-99.*task_list.*nothing was written/i.test(r.v.error), JSON.stringify(r.v));
  }
  check("a refused key leaves the record as it was, or absent", record(4)?.task === "T-0001" && record(4)?.note.doing === "before" && record(5) === null, JSON.stringify([record(4), record(5)]));

  // Without a task, clearing one, an unknown id and other text: as before.
  let r = await call("presence_set", { session_id: sid(6), doing: "no task" });
  check("presence without a task is saved", !r.err && record(6)?.note.doing === "no task" && !("task" in record(6)), JSON.stringify(r.v));
  r = await call("presence_set", { session_id: sid(4), task: null });
  check("null still clears the task", !r.err && !("task" in record(4)), JSON.stringify(r.v));
  for (const task of ["T-9999", "the release"]) {
    r = await call("presence_set", { session_id: sid(7), task });
    check(`${JSON.stringify(task)} is kept as written`, !r.err && record(7)?.task === task, JSON.stringify(r.v));
  }

  // A file that cannot be read can be the one with the key: the refusal names it.
  const broken = join(contentDir, "tasks", "T-0003-broken.md");
  writeFileSync(broken, "---\ntitle: [\n---\n");
  r = await call("presence_set", { session_id: sid(8), task: "ATLAS-3" });
  check("an unknown key beside a broken task file names that file", r.err && r.v.error.includes("content/tasks/T-0003-broken.md") && record(8) === null, JSON.stringify(r.v));
  rmSync(broken);

  // Two files with one key, as a merge of two machines' work or a hand edit leaves them.
  writeFileSync(join(contentDir, "tasks", "T-0002-twin.md"), "---\nid: T-0002\nkey: ATLAS-1\ntitle: Twin\n---\n");
  r = await call("presence_set", { session_id: sid(9), doing: "x", task: "ATLAS-1" });
  check("a key that two tasks carry is refused, naming both ids", r.err && /2 tasks carry the key ATLAS-1 \(T-0001, T-0002\).*pass the id/i.test(r.v.error) && record(9) === null, JSON.stringify(r.v));
  r = await call("presence_set", { session_id: sid(9), task: "T-0001" });
  check("the id still works then", !r.err && record(9)?.task === "T-0001", JSON.stringify(r.v));
  // One id in two files: naming the id twice would help nobody, so the files are named.
  for (const name of ["a", "b"]) writeFileSync(join(contentDir, "tasks", `T-0032-${name}.md`), `---\nid: T-0032\nkey: ATLAS-32\ntitle: ${name}\n---\n`);
  r = await call("presence_set", { session_id: sid(11), task: "ATLAS-32" });
  check("one id in two files: the refusal names the files", r.err && r.v.error.includes("(content/tasks/T-0032-a.md, content/tasks/T-0032-b.md)") && !r.v.error.includes("T-0032, T-0032") && record(11) === null, JSON.stringify(r.v));
} finally {
  await client.close();
  rmSync(ws, { recursive: true, force: true });
}

console.log(`\n${pass}/${total} checks passed`);
process.exit(pass === total ? 0 : 1);
