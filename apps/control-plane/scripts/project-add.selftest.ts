// @selftest react-server
// Self-test: a new project, from the form to the task settings (components/projects/new-project.ts, app/api/tasks/projects/route.ts), over a
// made-up workspace.
//   - what stands in the fields before and after somebody types, and what of it is sent;
//   - what is wrong is said at its field, by the form and by the server's answer: a key or a name that is taken, settings that can't be read.
// Run: node --conditions=react-server --import tsx scripts/project-add.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { asKey, bodyOf, keyProblem, NEW_PROJECT, problemsIn, refusedAt, shownIn } from "../components/projects/new-project";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-project-add-")));
process.env.DODD_HOME = root;
delete process.env.DODD_TRUSTED_HOSTS;
after(async () => {
  (await import("../lib/content-watch")).closeContentWatchers();
  fs.rmSync(root, { recursive: true, force: true });
});
const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
const SETTINGS = "content/tasks/settings.yaml";
const form = (over: Partial<typeof NEW_PROJECT> = {}) => ({ ...NEW_PROJECT, ...over });

test("what stands in the fields", () => {
  assert.deepEqual(shownIn(form(), "", []), { name: "", key: "", description: "", dir: "" });
  assert.equal(shownIn(form({ name: "Sample ledger" }), "", []).key, "SL", "the key comes from the name");
  assert.equal(shownIn(form({ name: "Sample ledger" }), "", ["SL"]).key, "SL2", "and is a free one");
  assert.deepEqual([shownIn(form(), "Sample ledger", []).name, shownIn(form(), "Sample ledger", []).key], ["Sample ledger", "SL"], "a name that was typed elsewhere");
  assert.equal(shownIn(form({ name: "" }), "Sample ledger", []).name, "", "emptied by hand it stays empty");
  assert.equal(shownIn(form({ name: "Sample ledger", key: "ABC" }), "", []).key, "ABC", "a key of your own stays");
  assert.equal(shownIn(form({ name: "Sample ledger", key: "" }), "", []).key, "", "also while it is empty");
  assert.equal(asKey("a b-c1"), "ABC1");
});

test("what the form says itself, and what it sends", () => {
  assert.deepEqual(problemsIn(shownIn(form(), "", []), []), { name: "Give the project a name.", key: "Give the project a key." });
  assert.deepEqual(problemsIn(shownIn(form({ name: "Sample", key: "ATLAS" }), "", ["ATLAS"]), ["ATLAS"]), { key: "Another project has this key." });
  assert.deepEqual(["A", "1AB", "ABCDEFGHIJK", "AB", ""].map((key) => Boolean(keyProblem(key, []))), [true, true, true, false, false]);
  assert.deepEqual(bodyOf(shownIn(form({ name: " Sample ledger " }), "", []), []), { key: "SL", name: "Sample ledger", color: "#22d3ee" }, "an empty field is not sent");
  assert.deepEqual(bodyOf(shownIn(form({ name: "S", key: "SL", description: " Why ", dir: "/srv/ledger" }), "", []), ["ATLAS"]), { key: "SL", name: "S", color: "#a78bfa", description: "Why", dir: "/srv/ledger" });
});

test("what the server refuses stands at its field", async () => {
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/projects/atlas/project.yaml", "version: 1\nkey: ATLAS\nname: Payments platform\npurpose: Payouts\nstatus: active\naliases: [Old payouts]\n");
  const { POST } = await import("../app/api/tasks/projects/route");
  const add = async (body: object) => {
    const res = await POST(new Request("http://localhost/api/tasks/projects", { method: "POST", body: JSON.stringify(body) }));
    return { status: res.status, ...((await res.json()) as { key?: string; error?: string; issues?: { field: string; message: string }[] }) };
  };
  const made = await add(bodyOf(shownIn(form({ name: "Sample ledger", dir: "/srv/ledger" }), "", []), []));
  assert.deepEqual([made.status, made.key], [201, "SL"], JSON.stringify(made));
  assert.match(fs.readFileSync(path.join(root, SETTINGS), "utf8"), /key: SL[\s\S]*dir: \/srv\/ledger/);

  const before = fs.readFileSync(path.join(root, SETTINGS), "utf8");
  for (const [what, body, fields] of [
    ["a key that only the settings know", { key: "SL", name: "Another" }, { key: "SL already names the project SL" }],
    ["a key of a project file", { key: "ATLAS", name: "Another" }, { key: "ATLAS already names the project ATLAS" }],
    ["a name that is taken", { key: "NEW", name: "sample ledger" }, { name: "sample ledger already names the project SL" }],
    ["a name of a project file", { key: "NEW", name: "Payments platform" }, { name: "Payments platform already names the project ATLAS" }],
    ["another name of a project file", { key: "NEW", name: "Old payouts" }, { name: "Old payouts already names the project ATLAS" }],
  ] as const) {
    const { status, issues = [] } = await add(body);
    assert.deepEqual([status, refusedAt(issues)], [400, { fields, rest: [] }], `${what}: ${JSON.stringify(issues)}`);
  }
  assert.equal(fs.readFileSync(path.join(root, SETTINGS), "utf8"), before, "a refusal writes nothing");

  // The folder of another project is refused at its field: a session there would find neither. One inside it, and one that isn't there, stay the person's choice.
  const theirs = path.join(root, "ledger");
  fs.mkdirSync(path.join(theirs, "inner"), { recursive: true });
  assert.equal((await add({ key: "BOOKS", name: "Books", dir: theirs })).status, 201);
  const twice = await add({ key: "NEW", name: "New one", dir: theirs });
  assert.deepEqual([twice.status, refusedAt(twice.issues ?? [])], [400, { fields: { dir: "This folder is a folder of the project Books (BOOKS). A session there could belong to either, so nothing was saved." }, rest: [] }]);
  assert.equal((await add({ key: "INNER", name: "Inner", dir: path.join(theirs, "inner") })).status, 201);
  assert.equal((await add({ key: "LATER", name: "Later", dir: path.join(root, "not-there") })).status, 201);
  fs.writeFileSync(path.join(root, SETTINGS), before);

  // What stopped the write is said in words, without a path of this computer or a code.
  for (const [code, words] of [
    ["ENOSPC", "The list of projects (content/tasks/settings.yaml) can't be written: the disk is full. Check that it can be written to, then try again."],
    ["EACCES", "The list of projects (content/tasks/settings.yaml) can't be written: Dodd isn't allowed to write there. Check that it can be written to, then try again."],
    ["UNKNOWN", "The list of projects (content/tasks/settings.yaml) can't be written. Check that it can be written to, then try again."], // Windows, for what Node has no name for
    ["", "An error inside Dodd stopped it. Try again; the log of the dashboard says more."],
  ] as const) {
    const { openSync, writeFileSync } = fs;
    const stop = (real: (...args: never[]) => unknown) => (...args: [fs.PathLike | number, ...never[]]) => {
      if (String(args[0]).includes("settings.yaml") && (real !== openSync || String(args[1]) !== "r")) throw Object.assign(new Error(`${code}: made up, open '${root}'`), code ? { code } : {});
      return real(...(args as never[]));
    };
    Object.assign(fs, { openSync: stop(openSync), writeFileSync: stop(writeFileSync) });
    const { status, error } = await add({ key: "NEW", name: "New one" }).finally(() => Object.assign(fs, { openSync, writeFileSync }));
    assert.deepEqual([status, error], [500, words]);
  }
  assert.equal(fs.readFileSync(path.join(root, SETTINGS), "utf8"), before, "nothing was written");
  // The turn to write is taken in .dodd: with that folder in the way, it is named and not the settings.
  fs.rmSync(path.join(root, ".dodd/run"), { recursive: true, force: true });
  put(".dodd/run", "x");
  const stuck = await add({ key: "NEW", name: "New one" });
  assert.equal(stuck.status, 500);
  assert.match(stuck.error!, /^Dodd's folder \.dodd can't be written/);
  fs.rmSync(path.join(root, ".dodd/run"));
  // So too when the file that gives out the turns can't be opened: the database's own error has no system code.
  fs.rmSync(path.join(root, ".dodd/run"), { recursive: true, force: true });
  fs.mkdirSync(path.join(root, ".dodd/run/task-writes.sqlite"), { recursive: true });
  assert.match((await add({ key: "NEW", name: "New one" })).error!, /^Dodd's folder \.dodd can't be written/);
  fs.rmSync(path.join(root, ".dodd/run"), { recursive: true });

  // Two at the same moment: the store has the last word.
  assert.deepEqual(refusedAt([{ field: "projects", message: "That project key already exists." }, { field: "project", message: "name Sample is used twice" }]), { fields: { key: "Another project has this key.", name: "Another project has this name." }, rest: [] });

  // The form asks before it saves a folder that isn't there, wherever that is. Other callers aren't asked.
  const away = path.join(path.dirname(root), "dodd-not-there");
  const asked = await add({ key: "NEW", name: "New one", dir: away, checkDir: true }) as { status: number; code?: string };
  assert.deepEqual([asked.status, asked.code], [422, "folder"]);
  assert.equal((await add({ key: "NEW", name: "New one", dir: "ledger", checkDir: true })).status, 422, "no whole path is no folder");
  const file = await add({ key: "NEW", name: "New one", dir: path.join(root, SETTINGS), checkDir: true });
  assert.deepEqual([file.status, refusedAt(file.issues ?? [])], [400, { fields: { dir: "This is a file. Choose a folder." }, rest: [] }]);
  assert.equal(fs.readFileSync(path.join(root, SETTINGS), "utf8"), before, "a question writes nothing");
  const { HOME, USERPROFILE } = process.env;
  Object.assign(process.env, { HOME: root, USERPROFILE: root });
  try {
    assert.equal((await add({ key: "NEW", name: "New one", dir: "~/content", checkDir: true })).status, 201);
  } finally {
    Object.assign(process.env, { HOME, USERPROFILE });
    if (HOME === undefined) delete process.env.HOME;
    if (USERPROFILE === undefined) delete process.env.USERPROFILE;
  }
  assert.ok(fs.readFileSync(path.join(root, SETTINGS), "utf8").includes(`dir: ${path.join(root, "content")}`), "~ is written out");
  fs.writeFileSync(path.join(root, SETTINGS), before);

  put("content/projects/broken/project.yaml", "version: 1\nkey: [\n");
  const broken = refusedAt((await add({ key: "NEW", name: "New one" })).issues ?? []);
  assert.match(broken.rest.join(), /^Project manifest \S*broken\/project\.yaml is invalid \(line \d+\)\.$/, "a broken project file is named, and not the settings");
  fs.rmSync(path.join(root, "content/projects/broken"), { recursive: true });

  put(SETTINGS, "projects: [\n");
  const { status, issues = [] } = await add({ key: "NEW", name: "New one" });
  const { fields, rest } = refusedAt(issues);
  assert.deepEqual([status, fields, rest.length], [400, {}, 1], JSON.stringify(issues));
  assert.match(rest[0]!, /settings\.yaml/, "damaged settings are named");
  assert.equal(fs.readFileSync(path.join(root, SETTINGS), "utf8"), "projects: [\n", "and stay as they are");
});
