// project_add: an agent adds a project, and project_context then finds it by its folder. What the dashboard's form refuses is refused
// here too, a refusal writes nothing, and no call changes or removes a project. Made-up workspaces only.
//
//   node ../../ops/scripts/run-scripts.mjs src/project-add.selftest.ts

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, parse } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { openTaskStore } from "@dodd/tasks";
import { createDoddServer } from "./server.ts";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail: unknown = ""): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${cond ? "" : `  (${typeof detail === "string" ? detail : JSON.stringify(detail)})`}`);
}

const temp = realpathSync.native(mkdtempSync(join(tmpdir(), "dodd-project-add-")));
const ws = join(temp, "ws");
const contentDir = join(ws, "content");
const stateDir = join(ws, ".dodd");
const SETTINGS = join(contentDir, "tasks", "settings.yaml");
const put = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const folder = (name: string) => {
  mkdirSync(join(temp, name), { recursive: true });
  return join(temp, name);
};
const text = () => (existsSync(SETTINGS) ? readFileSync(SETTINGS, "utf8") : null);

mkdirSync(contentDir, { recursive: true });
const server = createDoddServer({ contentDir, stateDir });
const [ct, st] = InMemoryTransport.createLinkedPair();
const client = new Client({ name: "project-add-selftest", version: "0" });
async function call(name: string, args: Record<string, unknown>): Promise<{ err: boolean; v: any; said: string }> {
  const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text?: string }[] };
  const said = r.content[0]?.text ?? "";
  try {
    return { err: !!r.isError, v: JSON.parse(said), said };
  } catch {
    return { err: !!r.isError, v: said, said };
  }
}
const foundAt = async (localPath: string) => {
  const r = await call("project_context", { localPath });
  return r.err ? r.v.code : r.v.project.key;
};
/** A call that must be refused with these words at this field, the settings staying as they are. */
const refused = async (what: string, args: Record<string, unknown>, field: string | null, words: RegExp) => {
  const before = text();
  const r = await call("project_add", args);
  const said = field === null ? r.said : (r.v?.issues ?? []).filter((i: { field: string }) => i.field === field).map((i: { message: string }) => i.message).join(" ");
  check(`refused, nothing written: ${what}`, r.err && words.test(said) && text() === before, r.said);
};

try {
  put(join(contentDir, "projects", "atlas", "project.yaml"), "version: 1\nkey: ATLAS\nname: Payments platform\naliases: [Old payouts]\nrepos:\n  - id: app\n    remote: sample/app\n");
  const app = folder("atlas-app"), more = folder("atlas-more");
  put(join(stateDir, "machine.yaml"), `version: 1\nprojects:\n  ATLAS:\n    dirs: [${JSON.stringify(more)}]\n    repos:\n      app:\n        base: ${JSON.stringify(app)}\n`);
  await server.connect(st);
  await client.connect(ct);

  const clone = folder("clone"), inner = folder("clone/src");
  check("before, the folder finds no project", (await foundAt(clone)) === "project_unknown");
  const made = await call("project_add", { key: " led ", name: "Sample ledger", folder: clone, description: "What comes in and goes out" });
  check("a project is added", !made.err && made.v.key === "LED" && made.v.name === "Sample ledger" && made.v.description === "What comes in and goes out", made.said);
  check("the answer names no path of this computer", !made.said.includes(temp), made.said);
  check("project_context finds it by its folder, and by one inside it", (await foundAt(clone)) === "LED" && (await foundAt(inner)) === "LED");
  check("only the task settings were written, as the form writes them", /key: LED\n +name: Sample ledger\n[\s\S]*dir: /.test(text() ?? "") && !existsSync(join(contentDir, "projects", "led")) && !existsSync(join(ws, "project-context.yaml")), text());
  const task = await call("task_create", { title: "Next step", project: "LED" });
  check("a task goes under it", task.v.key === "LED-1", task.said);
  const bare = await call("project_add", { key: "IDEA", name: "An idea" });
  check("without a folder it is added too, and the answer says what is missing", !bare.err && /folder/.test(bare.v.note), bare.said);

  const free = folder("free");
  await refused("a key that is taken", { key: "led", name: "Another" }, "key", /already names the project LED/);
  await refused("a key of a project file", { key: "ATLAS", name: "Another" }, "key", /already names the project ATLAS/);
  await refused("a name that is taken", { key: "NEW", name: "sample LEDGER", folder: free }, "name", /already names the project LED/);
  await refused("another name of a project file", { key: "NEW", name: "Old payouts" }, "name", /already names the project ATLAS/);
  await refused("a key that is no key", { key: "1-x", name: "Another" }, "key", /capital letters or digits/);
  await refused("no name", { key: "NEW", name: "  " }, "name", /./);

  const file = join(temp, "file.txt");
  put(file, "x");
  const link = join(temp, "link");
  symlinkSync(clone, link, "junction");
  for (const [what, path, words] of [
    ["the folder of another project", clone, /is a folder of the project Sample ledger \(LED\)/],
    ["the same folder through a link", link, /is a folder of the project Sample ledger/],
    ["a folder inside another project's", inner, /lies inside a folder of the project Sample ledger/],
    ["a folder around another project's", temp, /has inside it a folder of the project/],
    ["a repository's folder of a project file", app, /is a folder of the project Payments platform \(ATLAS\)/],
    ["a further folder of a project file", more, /is a folder of the project Payments platform/],
    ["a folder that isn't there", join(temp, "gone"), /There is no folder there/],
    ["a file", file, /There is no folder there/],
    ["a path that isn't whole", "clone", /Write the whole path/],
    ["a network share", "\\\\host\\share", /network share/],
    ["the same with slashes", "//host/share", /network share/],
    ["a path with a line break", `${free}\nmore`, /line break/],
  ] as const) await refused(what, { key: "NEW", name: "New one", folder: path }, "folder", words);

  // A linked worktree of another project's repository is that project's already.
  const git = (...args: string[]) => execFileSync("git", ["-C", app, "-c", "user.name=x", "-c", "user.email=x@example.com", "-c", "commit.gpgsign=false", ...args], { stdio: "ignore", windowsHide: true });
  const linked = join(temp, "app-worktree");
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "start");
  git("worktree", "add", "-q", linked);
  await refused("a worktree of another project's repository", { key: "NEW", name: "New one", folder: linked }, "folder", /worktree of a repository of the project Payments platform \(ATLAS\)/);
  check("and it stays that project's", (await foundAt(linked)) === "ATLAS");

  // So wide that everything would count as the new project.
  const { HOME, USERPROFILE } = process.env;
  process.env.HOME = process.env.USERPROFILE = folder("home");
  await refused("the home folder", { key: "NEW", name: "New one", folder: join(temp, "home") }, "folder", /home folder or Dodd's workspace/);
  process.env.HOME = HOME;
  if (USERPROFILE === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = USERPROFILE;
  // A workspace where no other project has a folder yet.
  const empty = createDoddServer({ contentDir: join(folder("bare-ws"), "content"), stateDir: join(temp, "bare-ws", ".dodd") });
  const [c2, s2] = InMemoryTransport.createLinkedPair();
  const other = new Client({ name: "bare", version: "0" });
  await empty.connect(s2);
  await other.connect(c2);
  // parse(temp).root: "/" is no whole path on Windows.
  for (const wide of [join(temp, "bare-ws"), dirname(temp), parse(temp).root]) {
    const r = (await other.callTool({ name: "project_add", arguments: { key: "WIDE", name: "Wide", folder: wide } })) as { isError?: boolean; content: { text: string }[] };
    check(`refused in a new workspace: ${wide === parse(temp).root ? "the whole drive" : wide === dirname(temp) ? "a folder around it" : "the workspace"}`, !!r.isError && /home folder or Dodd's workspace[\s\S]*add it on the dashboard/.test(r.content[0]!.text), r.content[0]!.text);
  }
  await other.close();

  // Nothing that isn't on the form, and nothing that would change a project.
  for (const extra of [{ dropComments: true }, { dir: free }, { dirs: [free] }, { aliases: ["LED"] }, { color: "#22d3ee" }, { ifMtime: 0 }]) {
    await refused(`the field ${Object.keys(extra)[0]}`, { key: "NEW", name: "New one", ...extra }, null, /unrecognized|Unrecognized/);
  }
  const names = (await client.listTools()).tools.map((t) => t.name).filter((n) => n.startsWith("project_"));
  check("no tool changes or removes a project", JSON.stringify(names.sort()) === JSON.stringify(["project_add", "project_context", "project_get", "project_list", "project_relationships"]), names);

  // A person's comments, and files that can't be read.
  const kept = text()!;
  writeFileSync(SETTINGS, `# mine\n${kept}`);
  check("a person's comment stays", !(await call("project_add", { key: "NOTE", name: "Noted" })).err && text()!.startsWith("# mine\n") && /key: NOTE/.test(text()!), text());
  writeFileSync(SETTINGS, "# mine\n{ projects: [{ key: AA, name: Atlas }] }\n");
  await refused("a file that would lose its comments", { key: "NEW", name: "New one" }, null, /comments[\s\S]*dashboard/);
  writeFileSync(SETTINGS, "projects: [\n");
  await refused("settings that can't be read", { key: "NEW", name: "New one", folder: free }, null, /settings\.yaml/);
  writeFileSync(SETTINGS, kept);
  put(join(contentDir, "projects", "broken", "project.yaml"), "version: 1\nkey: [\n");
  await refused("a project file that can't be read", { key: "NEW", name: "New one", folder: free }, null, /broken\/project\.yaml/);
  rmSync(join(contentDir, "projects", "broken"), { recursive: true });
  const machine = readFileSync(join(stateDir, "machine.yaml"), "utf8");
  writeFileSync(join(stateDir, "machine.yaml"), "projects: [\n");
  await refused("folders of the others that can't be read", { key: "NEW", name: "New one", folder: free }, "folder", /can't be read now/);
  writeFileSync(join(stateDir, "machine.yaml"), machine);

  // What stands in the way of the turn to write is named: it isn't the settings.
  rmSync(join(stateDir, "run"), { recursive: true, force: true });
  put(join(stateDir, "run"), "x");
  await refused("a .dodd that can't be written", { key: "NEW", name: "New one" }, null, /folder \.dodd can't be written/);
  rmSync(join(stateDir, "run"));

  // Two processes add at the same moment: whatever was answered as added is there, and what was there stays.
  const code = `const [server, contentDir, stateDir, letter] = process.argv.slice(1);
    const { createDoddServer } = await import(server);
    const { Client } = await import(${JSON.stringify(import.meta.resolve("@modelcontextprotocol/sdk/client/index.js"))});
    const { InMemoryTransport } = await import(${JSON.stringify(import.meta.resolve("@modelcontextprotocol/sdk/inMemory.js"))});
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createDoddServer({ contentDir, stateDir }).connect(b);
    const client = new Client({ name: "two", version: "0" });
    await client.connect(a);
    const added = [];
    for (let n = 0; n < 25; n++) {
      const r = await client.callTool({ name: "project_add", arguments: { key: letter + "K" + n, name: letter + " number " + n } });
      if (!r.isError) added.push(letter + "K" + n);
      else if (!/same (moment|call)/.test(r.content[0].text)) added.push(r.content[0].text);
    }
    console.log(JSON.stringify(added));
    process.exit(0);`;
  const run = (letter: string, script = code) => new Promise<string[]>((done, fail) => {
    const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), "--input-type=module", "-e", script, new URL("./server.ts", import.meta.url).href, contentDir, stateDir, letter], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.on("error", fail);
    child.on("close", () => { try { done(JSON.parse(out)); } catch (e) { fail(e as Error); } });
  });
  const before = openTaskStore({ contentDir, stateDir }).settings().projects.map((p) => p.key);
  const added = (await Promise.all([run("X"), run("Y")])).flat();
  const now = new Set(openTaskStore({ contentDir, stateDir }).settings().projects.map((p) => p.key));
  const lost = [...before, ...added].filter((key) => !now.has(key));
  check(`two processes at once: all ${added.length} that were answered as added are there`, added.length >= 25 && lost.length === 0, lost);

  // And the checks of one see what the other has just added: one folder, one project.
  const shared = Array.from({ length: 8 }, (_, n) => folder(`shared-${n}`));
  const same = code.replace(/for \(let n = 0; n < 25; n\+\+\)[\s\S]*?\n    console\.log/, `for (let n = 0; n < 8; n++) {
      await new Promise((r) => setTimeout(r, Math.max(0, Number(process.env.START) + n * 300 - Date.now())));
      const r = await client.callTool({ name: "project_add", arguments: { key: letter + "F" + n, name: letter + " folder " + n, folder: process.env.SHARED + n } });
      if (!r.isError) added.push(n);
    }
    console.log`);
  process.env.SHARED = join(temp, "shared-");
  process.env.START = String(Date.now() + 4000);
  const twice = (await Promise.all([run("V", same), run("W", same)])).flat().map(Number).sort((a, b) => a - b);
  check("two processes at once, one folder: one gets it", JSON.stringify(twice) === JSON.stringify(shared.map((_, n) => n)), twice);
} finally {
  await client.close();
  rmSync(temp, { recursive: true, force: true });
}

console.log(`\n${pass}/${total} checks passed`);
process.exit(pass === total ? 0 : 1);
