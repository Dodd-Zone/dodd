// @selftest react-server
// Self-test: what a person reads when the system does not let Dodd write a task (lib/data/read-error.ts, app/api/tasks/).
//   - creating, changing, deleting and restoring a task, restoring a note and saving the task settings: a sentence with what to do, no code and
//     no path of this computer, and the file is as it was; the same for a task made from a note, a session or an idea, and for a note itself;
//   - what a store says in words of its own stays.
// Run: node --conditions=react-server --import tsx scripts/task-unwritten.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { draftOf, saveOf, whyLeft } from "../components/tasks/settings/draft";
import { cantWrite, settingsUnwritten, writeError } from "../lib/data/read-error";
import type { LoadedSettings } from "../lib/tasks-client";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-task-unwritten-")));
process.env.DODD_HOME = root;
delete process.env.DODD_TRUSTED_HOSTS;
after(async () => {
  (await import("../lib/content-watch")).closeContentWatchers();
  fs.rmSync(root, { recursive: true, force: true });
});
const at = (file: string) => path.join(root, file);
const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(at(file)), { recursive: true }); fs.writeFileSync(at(file), text); };
const task = (n: number) => `---\nid: T-000${n}\ntitle: There\nstatus: todo\nowner: me\ncreated: 2026-12-01T08:00:00Z\nupdated: 2026-12-01T08:00:00.000Z\n---\n`;

/** While `fn` runs, the system refuses to write or move anything in content/ (or `inside`), or only the files whose path has `only` in it. */
async function refused<T>(code: string, fn: () => Promise<T>, only = "", inside = "content"): Promise<T> {
  const { openSync, renameSync } = fs;
  const no = (file: unknown) => {
    if (String(file).startsWith(at(inside)) && String(file).replaceAll("\\", "/").includes(only)) throw Object.assign(new Error(`${code}: refused, open '${String(file)}'`), { code, path: String(file) });
  };
  fs.openSync = ((file: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
    if (typeof flags === "string" && /[wax+]/.test(flags)) no(file);
    return openSync(file, flags, mode);
  }) as typeof fs.openSync;
  fs.renameSync = (from, to) => { no(from); no(to); renameSync(from, to); };
  syncBuiltinESMExports();
  try {
    return await fn();
  } finally {
    Object.assign(fs, { openSync, renameSync });
    syncBuiltinESMExports();
  }
}

test("each reason has its words and what to do", () => {
  const said = (code?: string) => cantWrite("The task's file", Object.assign(new Error("no"), { code }));
  const folder = "Check that its folder can be written to, then try again.";
  assert.deepEqual(["EACCES", "EPERM", "EROFS", "ENOSPC", "EBUSY", "EWEIRD", undefined].map(said), [
    `The task's file can't be written now, because Dodd isn't allowed to write there. ${folder}`,
    "The task's file can't be written now, because Dodd isn't allowed to write there or another program has the file open. Close what uses it, or check that its folder can be written to, then try again.",
    `The task's file can't be written now, because the folder can only be read. ${folder}`,
    "The task's file can't be written now, because the disk is full. Free some space, then try again.",
    "The task's file can't be written now, because another program uses the file. Try again in a moment.",
    "The task's file can't be written now. Try again.",
    "The task's file can't be written now. Try again.",
  ]);
  assert.equal(writeError("The task's file", new Error("The store's own words.")), "The store's own words.");
  assert.deepEqual(["EACCES", "ENOSPC", "EBUSY", "EWEIRD"].map((code) => settingsUnwritten("workspace", Object.assign(new Error("no"), { code }))), [
    "The settings of this workspace can't be written: Dodd isn't allowed to write there. Check that their folder can be written to, then try again.",
    "The settings of this workspace can't be written: the disk is full. Free some space, then try again.",
    "The settings of this workspace can't be written: another program uses the file. Try again in a moment.",
    "The settings of this workspace can't be written. Check that their folder can be written to, then try again.",
  ]);
  // Its number and its turn are kept in .dodd, so that is the folder to look at.
  const state = "The task's file can't be written now. Check that the folder .dodd and what is in it can be written to, then try again.";
  assert.equal(writeError("The task's file", Object.assign(new Error("unable to open database file"), { code: "ERR_SQLITE_ERROR" })), state);
  assert.equal(cantWrite("The task's file", Object.assign(new Error("no"), { code: "EACCES", path: "/x/.dodd/tasks/ids/T-0003" })), state.replace("now.", "now, because Dodd isn't allowed to write there."));
  assert.ok(cantWrite("The task's file", Object.assign(new Error("no"), { code: "EACCES", path: "/x/.dodd/y/content/tasks/a.md" })).endsWith(folder));
  assert.equal(writeError("The list of ideas", Object.assign(new Error("Queue is locked: /x/.dodd/proposals/queue.json.lock; retry"), { code: "QUEUE_LOCKED" })),
    "The list of ideas can't be written now, because another change is being written or one was interrupted. Try again in a moment. If it stays so, check that the folder .dodd and what is in it can be written to, and that no interrupted change left .dodd/proposals/queue.json.lock there.");
  assert.deepEqual([whyLeft("in use by another program (EBUSY)", "Try again."), whyLeft("content/tasks/a.md is not the file of the id it names; correct it by hand", "Try again.")],
    ["in use by another program. Try again.", "content/tasks/a.md is not the file of the id it names; correct it by hand."]);
});

test("a task, a note and the settings that can't be written say so in words, and nothing changes", async () => {
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/tasks/settings.yaml", "projects:\n  - { key: ATLAS, name: Atlas }\n");
  put("content/tasks/T-0001-there.md", task(1));
  put("content/tasks/T-0002-there.md", task(2));
  put("content/inbox/a-note.md", "---\nkind: braindump\n---\nA note.\n");
  const [tasks, one, trash, settings] = await Promise.all([import("../app/api/tasks/route"), import("../app/api/tasks/[id]/route"), import("../app/api/tasks/trash/route"), import("../app/api/tasks/settings/route")]);
  const { trashNote } = await import("@dodd/tasks");
  const req = (method: string, body: unknown) => new Request("http://localhost:38472/api/tasks", { method, headers: { host: "localhost:38472", origin: "http://localhost:38472" }, body: JSON.stringify(body) });
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  assert.equal((await one.DELETE(req("DELETE", {}), ctx("T-0002"))).status, 200);
  const note = trashNote(at("content"), "inbox/a-note.md");
  const form = (await (await settings.GET()).json()).settings as LoadedSettings;
  const changed = saveOf(form, { ...draftOf(form), defaultProject: "ATLAS" }).settings;

  const inContent = () => fs.readdirSync(at("content"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort().map((f) => [f, fs.readFileSync(f, "utf8")]);
  const before = inContent();
  const answers = await refused("EACCES", async () => {
    const said = async (res: Response) => [res.status, (await res.json()).error];
    return {
      create: await said(await tasks.POST(req("POST", { title: "New" }))),
      change: await said(await one.PATCH(req("PATCH", { title: "Other" }), ctx("T-0001"))),
      delete: await said(await one.DELETE(req("DELETE", {}), ctx("T-0001"))),
      restore: await said(await trash.POST(req("POST", { kind: "task", id: "T-0002" }))),
      "restore a note": await said(await trash.POST(req("POST", { kind: "note", id: note }))),
      settings: await said(await settings.PUT(req("PUT", { settings: changed, ifMtime: form.mtime, ifIdentity: form.identityRevision }))),
    };
  });
  const why = "now, because Dodd isn't allowed to write there. Check that its folder can be written to, then try again.";
  assert.deepEqual(answers, {
    create: [500, `The task's file can't be written ${why}`],
    change: [500, `The task's file can't be written ${why}`],
    delete: [500, `The task's file can't be moved to the trash ${why}`],
    restore: [409, `The task's file can't be moved out of the trash ${why}`],
    "restore a note": [409, `The note's file can't be moved out of the trash ${why}`],
    settings: [500, `The file of the task settings can't be written ${why}`],
  });
  assert.deepEqual(inContent(), before);
});

test("a task made from a note, a session or an idea that can't be written says so in the same words, and nothing changes", async () => {
  const queue = ".dodd/proposals/queue.json", session = "0f0f0f0f-1111-4222-8333-444444444444";
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/tasks/T-0001-there.md", task(1));
  put("content/inbox/b-note.md", "---\nkind: braindump\n---\nAnother note.\n");
  put("content/inbox/triaged/2026-12/c-note.md", "---\nkind: braindump\ntriaged: 2026-12-20T08:00:00Z\n---\nAn archived note.\n");
  put(queue, JSON.stringify({ version: 1, seen: {}, backfilled: null, items: ["p-one", "p-two"].map((cid) => ({ cid, status: "pending", draft: { title: "Cache the brief", summary: "It is rebuilt on every call.", layer: "core" }, source: { path: "missions/general/sessions/2026-12-15-fixture/summary.md", date: "2026-12-15" }, mentions: [] })) }));
  const one = await import("../app/api/inbox/note/route");
  const [triage, archive, restore, track, proposals] = await Promise.all([import("../app/api/inbox/triage/route"), import("../app/api/inbox/archive/route"), import("../app/api/inbox/restore/route"), import("../app/api/sessions/[id]/track/route"), import("../app/api/proposals/route")]);
  const said = async (res: Response) => [res.status, (await res.json()).error];
  const req = (body: unknown) => new Request("http://localhost:38472/api/x", { method: "POST", headers: { host: "localhost:38472", origin: "http://localhost:38472" }, body: JSON.stringify(body) });
  const note = async (body: object) => said(await triage.POST(req({ noteId: "inbox/b-note.md", ...body })));
  const away = async () => said(await archive.POST(req({ noteId: "inbox/b-note.md", reason: "Done" })));
  const back = async () => said(await restore.POST(req({ id: "inbox/triaged/2026-12/c-note.md" })));
  const ofNote = async (method: "GET" | "DELETE" | "PATCH", body?: object) => said(await one[method](new Request("http://localhost:38472/api/inbox/note?id=inbox/b-note.md", { method, ...(body ? { body: JSON.stringify({ id: "inbox/b-note.md", ...body }) } : {}) })));
  const from = async (body: object) => said(await track.POST(req(body), { params: Promise.resolve({ id: session }) }));
  const idea = async (action: string, cid = "p-one") => said(await proposals.POST(req({ action, cid, note: "No." })));
  const files = () => ["content/tasks", "content/inbox"].flatMap((dir) => fs.readdirSync(at(dir), { recursive: true }).map(String)).filter((name) => /\.\w+$/.test(name)).sort();
  const before = [files(), fs.readFileSync(at(queue), "utf8")];

  const inDodd = "now, because Dodd isn't allowed to write there. Check that the folder .dodd and what is in it can be written to, then try again.";
  const why = "now, because Dodd isn't allowed to write there. Check that its folder can be written to, then try again.";
  assert.deepEqual(await refused("EACCES", async () => ({
    note: await note({ tasks: [{ title: "New" }] }), archived: await note({ tasks: [], reason: "Done" }), button: await away(), back: await back(),
    changed: await ofNote("PATCH", { body: "Other words." }), renamed: await ofNote("PATCH", { name: "other-name" }), deleted: await ofNote("DELETE"),
    session: await from({ action: "create", title: "New" }), linked: await from({ action: "link", taskId: "T-0001" }), idea: await idea("task"),
  })), {
    note: [500, `The task's file can't be written ${why}`], archived: [500, `The note's file can't be archived ${why}`], button: [500, `The note's file can't be archived ${why}`], back: [500, `The note's file can't be moved back to the Inbox ${why}`],
    changed: [500, `The note's file can't be changed ${why}`], renamed: [500, `The note's file can't be changed ${why}`], deleted: [500, `The note's file can't be deleted ${why}`],
    session: [500, `The task's file can't be written ${why}`], linked: [500, `The task's file can't be written ${why}`], idea: [500, `The task's file can't be written ${why}`],
  });
  // What stands in .dodd: the list of ideas, and which sessions are put aside.
  assert.deepEqual(await refused("EACCES", async () => ({ rejected: await idea("reject"), aside: await from({ action: "dismiss" }) }), ".tmp", ".dodd"), {
    rejected: [500, `The list of ideas can't be written ${inDodd}`], aside: [500, `The note that this session needs no task can't be written ${inDodd}`],
  });
  assert.deepEqual([files(), fs.readFileSync(at(queue), "utf8")], before);

  // What can't be read is not called unwritten.
  const { readFileSync } = fs;
  fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...how: []) => {
    if (/queue\.json$|[bc]-note\.md$/.test(String(file))) throw Object.assign(new Error(`EACCES: permission denied, open '${String(file)}'`), { code: "EACCES", syscall: "open", path: String(file) });
    return readFileSync(file, ...how);
  }) as typeof fs.readFileSync;
  syncBuiltinESMExports();
  try {
    assert.deepEqual([await idea("reject"), await note({ tasks: [{ title: "New" }] }), await note({ tasks: [], reason: "Done" }), await away(), await ofNote("GET"), await ofNote("PATCH", { body: "Other words." }), await ofNote("DELETE"), await back()], [
      [500, "The list of ideas can't be read: the system says EACCES. Check .dodd/proposals/queue.json, then try again."],
      ...Array(6).fill([500, "content/inbox/b-note.md can't be read: the system says EACCES. Check the file, then retry."]),
      [500, "content/inbox/triaged/2026-12/c-note.md can't be read: the system says EACCES. Check the file, then retry."],
    ]);
  } finally {
    fs.readFileSync = readFileSync;
    syncBuiltinESMExports();
  }

  // Words of a store's own stay as they are.
  assert.deepEqual(await ofNote("PATCH", { title: " " }), [400, "the title cannot be empty"]);
  assert.equal((await ofNote("PATCH", { id: "inbox/no-note.md" }))[0], 404);
  assert.deepEqual(await idea("merge"), [400, "into (a proposal cid) is required"]);
  assert.equal((await from({ action: "link", taskId: "T-9999" }))[0], 404);

  // The task is there, and only the list was refused: that is said, and the second try makes no second task.
  const [status, words] = await refused("ENOSPC", () => idea("task"), ".tmp", ".dodd/proposals");
  const made = /^The task (T-\d+) is made, but the list of ideas can't be written now, because the disk is full\. Free some space, then try again: no second task is made\.$/.exec(words)?.[1];
  assert.ok(status === 500 && made, words);
  const again = await (await proposals.POST(req({ action: "task", cid: "p-one" }))).json();
  assert.deepEqual([again.status, again.outcome.ref, files().filter((name) => name.includes("cache-the-brief")).length], ["task", made, 1]);
  // Two ideas whose long names differ only at the end are two tasks.
  const list = JSON.parse(fs.readFileSync(at(queue), "utf8")), long = `p-${"x".repeat(220)}`;
  put(queue, JSON.stringify({ ...list, items: [...list.items, ...["1", "2"].map((end) => ({ ...list.items[1], cid: long + end, draft: { ...list.items[1].draft, title: `Long ${end}` } }))] }));
  for (const end of ["1", "2"]) assert.equal((await idea("task", long + end))[0], 200);
  assert.equal(files().filter((name) => /long-[12]/.test(name)).length, 2);
  // The other ways work the second time, too.
  assert.equal((await note({ tasks: [{ title: "From the note" }] }))[0], 200);
  assert.equal((await from({ action: "create", title: "From the session" }))[0], 200);
  assert.deepEqual(["from-the-note", "from-the-session"].map((words) => files().filter((name) => name.includes(words)).length), [1, 1]);
});

test("a task and its comments go to the trash and back together, whichever of the two is refused", async () => {
  const { openTaskStore } = await import("@dodd/tasks");
  const store = openTaskStore({ contentDir: at("content"), stateDir: at(".dodd") });
  const [file, comments] = ["T-0090-there.md", "comments/T-0090.jsonl"];
  const where = () => ["tasks", ".trash/tasks"].map((dir) => [file, comments].map((f) => { try { return fs.readFileSync(at(`content/${dir}/${f}`), "utf8"); } catch { return null; } }));
  const [body, one, two] = [task(1).replace("T-0001", "T-0090"), '{"id":"c1","body":"One"}\n', '{"id":"c2","body":"Two"}\n'];
  put(`content/tasks/${file}`, body);
  put(`content/tasks/${comments}`, one);
  const [here, trashed] = [[[body, one], [null, null]], [[null, null], [body, one]]];
  for (const only of [file, comments]) {
    await refused("EBUSY", async () => assert.throws(() => store.trash("T-0090"), { code: "EBUSY" }), only);
    assert.deepEqual(where(), here, `deleted, ${only} refused`);
  }
  store.trash("T-0090");
  assert.deepEqual(where(), trashed);
  for (const only of [file, comments]) {
    await refused("EBUSY", async () => assert.throws(() => store.restore("T-0090"), { code: "EBUSY" }), only);
    assert.deepEqual(where(), trashed, `restored, ${only} refused`);
  }
  store.restore("T-0090");
  assert.deepEqual(where(), here, "the second try works");

  // What an earlier version left in the trash is not written over: it stands before the later comments.
  put(`content/.trash/tasks/${comments}`, one);
  put(`content/tasks/${comments}`, two);
  store.trash("T-0090");
  assert.deepEqual(where(), [[null, null], [body, one + two]]);
  store.restore("T-0090");
  assert.deepEqual(where(), [[body, one + two], [null, null]]);
});
