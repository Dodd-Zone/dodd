// @selftest react-server
// Self-test: what a person wrote stays, over a made-up workspace.
//   - a note whose words stand between two lines of --- keeps them when it is archived, renamed or filed;
//   - notes typed in the panel never replace what was written into the task's file by hand meanwhile;
//   - a note never gets the name of one that left the Inbox on the same day, so a click on that one can't reach it;
//   - two programs that capture at the same moment both keep their note; one that has to wait too long says so and saves nothing.
// Run: node --conditions=react-server --import tsx scripts/kept-work.selftest.ts
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-kept-work-"));
Object.assign(process.env, { DODD_HOME: root, CLAUDE_CONFIG_DIR: path.join(root, "claude"), DODD_NO_BROWSER: "1" });
after(() => fs.rmSync(root, { recursive: true, force: true }));
const content = path.join(root, "content");
const at = (id: string) => path.join(content, ...id.split("/"));
const read = (id: string) => fs.readFileSync(at(id), "utf8");
const put = (id: string, text: string) => {
  fs.mkdirSync(path.dirname(at(id)), { recursive: true });
  fs.writeFileSync(at(id), text);
};
const HOST = "http://localhost:38472";
const send = (method: string, body?: unknown, url = "/api/x") => new Request(HOST + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (answer: Response) => ({ status: answer.status, ...((await answer.json()) as Record<string, never>) }) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const NOTE = "---\nCall Ann about the lease\n---\nBring the old contract\n";
const LIST = "---\n- milk\n- eggs\n---\n";
const HEADING = "---\n# Groceries\n---\nmilk\n";
const COLON = "---\nShopping for Saturday:\n---\nmilk\n";

test("words between two rules are no header", async () => {
  const { POST: archive } = await import("../app/api/inbox/archive/route");
  const { PATCH } = await import("../app/api/inbox/note/route");
  const { POST: file } = await import("../app/api/items/move-inbox/route");
  for (const [text, words] of [[NOTE, /Call Ann about the lease[\s\S]*Bring the old contract/], [LIST, /- milk\n- eggs/], [HEADING, /# Groceries\n---\nmilk/], [COLON, /Shopping for Saturday:[\s\S]*milk/]] as const) {
    put("inbox/a.md", text);
    assert.equal((await PATCH(send("PATCH", { id: "inbox/a.md", title: "Another title" }))).status, 200);
    assert.match(read("inbox/a.md"), words, "renamed");
    put("inbox/a.md", text);
    const { archivedAs } = await json(await archive(send("POST", { noteId: "inbox/a.md", reason: "done" })));
    assert.match(read(archivedAs), words, "archived");
  }
  put("inbox/b.md", NOTE);
  const { id, archivedAs } = await json(await file(send("POST", { id: "inbox/b.md", toKind: "learning", toSlug: "lease" })));
  for (const made of [id, archivedAs]) assert.match(read(made), /Call Ann about the lease[\s\S]*Bring the old contract/);
  const { readNotes } = await import("@dodd/tasks");
  put("inbox/c.md", NOTE);
  assert.equal(readNotes(content).notes.find((n) => n.id === "inbox/c.md")?.title, "Call Ann about the lease");
});

const STAMP = "2026-12-01T10:00:00.000Z";
const task = (header: string, body: string) => `---\nid: T-0001\ntitle: Order\nstatus: todo\nowner: me\n${header}created: ${STAMP}\nupdated: ${STAMP}\n---\n\n${body}`;
const FILE = "tasks/T-0001-order.md";
/** The dashboard's own client, answered by the route itself. */
async function overTheRoute<T>(go: () => Promise<T>): Promise<T> {
  const { PATCH } = await import("../app/api/tasks/[id]/route");
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string, init: RequestInit) => PATCH(new Request(HOST + url, init), { params: Promise.resolve({ id: url.split("/").at(-1)! }) })) as typeof fetch;
  try {
    return await go();
  } finally {
    globalThis.fetch = real;
  }
}

test("notes written by hand are not replaced from a panel that has not read them", async () => {
  const { taskStore } = await import("../lib/data/tasks");
  const { ChangedElsewhere, changeTask, setProperty } = await import("../components/tasks/task/change-task");
  put(FILE, task("", "Notes\n"));
  const shown = taskStore().get("T-0001")!;
  put(FILE, task("", "Notes\nTwo hours of work in an editor\n")); // `updated` is as it was
  const save = changeTask.bind(null, shown, (now) => {
    if (now.body !== shown.body) throw new ChangedElsewhere(); // as use-task-draft.ts does
    return { body: "Notes, one word more\n" };
  });
  await assert.rejects(overTheRoute(save), ChangedElsewhere);
  assert.match(read(FILE), /Two hours of work in an editor/);
  // Another property goes beside it, and a save over what is there goes through.
  await overTheRoute(() => setProperty(shown, "status", "doing", "todo"));
  assert.match(read(FILE), /status: doing[\s\S]*Two hours of work in an editor/);
  await overTheRoute(() => changeTask(taskStore().get("T-0001")!, () => ({ body: "Seen and replaced\n" })));
  assert.match(read(FILE), /Seen and replaced/);
});

test("a second save from the same page goes through, after the first one's own words", async () => {
  const { taskStore } = await import("../lib/data/tasks");
  const { changeTask } = await import("../components/tasks/task/change-task");
  const file = "tasks/T-0002-order.md"; // the client remembers what it saved of the other one
  put(file, task("", "Notes\n").replace("T-0001", "T-0002"));
  const shown = taskStore().get("T-0002")!;
  const seen: string[] = [];
  const save = (body: string, links: string[]) => changeTask(shown, (now) => (seen.push(now.body.trim()), { body, links }));
  await overTheRoute(() => Promise.all([save("One", []), save("Two", ["[[plan]]"]), save("Three", [])]));
  assert.deepEqual(seen, ["Notes", "One", "Two"], "none was refused and tried again");
  assert.match(read(file), /\n\nThree\n$/);
});

test("a click on a note that has left the Inbox never takes a later note with the same words", async () => {
  const { POST: capture } = await import("../app/api/inbox/route");
  const { POST: archive } = await import("../app/api/inbox/archive/route");
  const { POST: triage } = await import("../app/api/inbox/triage/route");
  const { DELETE } = await import("../app/api/inbox/note/route");
  const { POST: restore } = await import("../app/api/tasks/trash/route");
  const write = async (text: string) => (await json(await capture(send("POST", { text })))).id as string;
  const first = await write("Call Ben about the roof\nthe first");
  await archive(send("POST", { noteId: first, reason: "done" })); // in another tab, or by an agent
  const second = await write("Call Ben about the roof\nstill to do");
  // The panel of the first note is still open somewhere.
  assert.equal((await triage(send("POST", { noteId: first, tasks: [{ title: "The first" }] }))).status, 404);
  assert.match(read(second), /still to do/);
  await DELETE(send("DELETE", undefined, `/api/inbox/note?id=${second}`));
  const third = await write("Call Ben about the roof\nthe third");
  await DELETE(send("DELETE", undefined, `/api/inbox/note?id=${third}`));
  assert.equal((await restore(send("POST", { kind: "note", id: third }))).status, 200);
  assert.match(read(third), /the third/);
});

test("two programs that capture the same words at the same moment keep every note", async () => {
  const src = pathToFileURL(path.resolve(import.meta.dirname, "../../../packages/tasks/src/index.ts")).href;
  const own = path.join(root, "two", "content"), each = 40;
  const code = `const { captureNote, StoreBusyError } = await import(${JSON.stringify(src)});
    while (Date.now() < +process.argv[1]);
    for (let i = 0; i < ${each};) try { captureNote(${JSON.stringify(own)}, "same: " + process.argv[2] + i); i++; } catch (e) { if (!(e instanceof StoreBusyError)) throw e; }`;
  const begin = String(Date.now() + 2000);
  await Promise.all(["one", "two"].map((who) => promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code, begin, who], { cwd: path.resolve(import.meta.dirname, "..") })));
  assert.equal(fs.readdirSync(path.join(own, "inbox")).length, 2 * each);
});

test("a capture waits for another program, and says so when that takes too long", async () => {
  const { POST: capture } = await import("../app/api/inbox/route");
  const run = path.join(root, ".dodd", "run");
  fs.mkdirSync(run, { recursive: true });
  const file = path.join(run, "task-writes.sqlite");
  const slow = `const lock = new (await import("node:sqlite")).DatabaseSync(process.argv[1]);
    lock.exec("BEGIN IMMEDIATE"); console.log("held"); setTimeout(() => lock.close(), 1000);`;
  const other = execFile(process.execPath, ["--input-type=module", "-e", slow, file]);
  await new Promise((held) => other.stdout!.once("data", held));
  assert.equal((await capture(send("POST", { text: "Waited for a second" }))).status, 201);

  const lock = new DatabaseSync(file);
  lock.exec("BEGIN IMMEDIATE");
  const refused = await json(await capture(send("POST", { text: "Not saved" })));
  lock.close();
  // Below 500 the dialog keeps the text and says "Your text is still here."
  assert.deepEqual(refused, { status: 409, error: "Another program is saving at this moment. Save again." });
  assert.equal(fs.readdirSync(at("inbox")).some((name) => name.includes("not-saved")), false);
});

test("a mission's README that an editor saves while its status changes stays as saved", async () => {
  const { POST: move } = await import("../app/api/missions/move/route");
  const id = "missions/2026-12-01-lease/README.md", text = "---\ntitle: Lease\nstatus: draft\n---\n\n# Lease\n";
  put(id, text);
  const flush = fs.fsyncSync;
  fs.fsyncSync = (fd) => (flush(fd), fs.appendFileSync(at(id), "From the editor.\n"));
  syncBuiltinESMExports();
  const change = () => move(send("POST", { slug: "2026-12-01-lease", toStatus: "active" }));
  let refused;
  try {
    refused = await json(await change());
  } finally {
    fs.fsyncSync = flush;
    syncBuiltinESMExports();
  }
  assert.equal(refused.status, 409);
  assert.match(refused.error, /try again/);
  assert.equal(read(id), `${text}From the editor.\n`);
  assert.equal((await json(await change())).ok, true);
  assert.match(read(id), /status: active[\s\S]*From the editor\./);
});

/** Runs `go` while another program does `save` to a file each time that Dodd is about to replace it. */
async function neverRests<T>(save: () => void, go: () => T): Promise<Awaited<T>> {
  const flush = fs.fsyncSync;
  fs.fsyncSync = (fd) => (flush(fd), save());
  syncBuiltinESMExports();
  try {
    return await go();
  } finally {
    fs.fsyncSync = flush;
    syncBuiltinESMExports();
  }
}

test("a file that another program saves all the time stays, and the page is told to try again", async () => {
  const { PATCH } = await import("../app/api/tasks/[id]/route");
  const { POST: triage } = await import("../app/api/inbox/triage/route");
  const { POST: restore } = await import("../app/api/inbox/restore/route");
  const note = "inbox/busy.md", archived = "inbox/triaged/2026-12/busy.md";
  put(FILE, task("", "Two boxes.\n"));
  put(note, "---\ntitle: Busy\n---\n\nCall Ann.\n");
  put(archived, "---\ntitle: Busy\n---\n\nCall Ann.\n");
  for (const [id, go] of [
    [FILE, () => PATCH(send("PATCH", { status: "doing" }), { params: Promise.resolve({ id: "T-0001" }) })],
    [note, () => triage(send("POST", { noteId: note, tasks: [], reason: "done" }))],
    [archived, () => restore(send("POST", { id: archived }))],
  ] as const) {
    const answer = await json(await neverRests(() => fs.appendFileSync(at(id), "More.\n"), go));
    assert.equal(answer.status, 409, id);
    assert.match(answer.error, /changed by another program.*Try again/, id);
    assert.match(read(id), /More\.\nMore\./, id);
  }
  const made = await json(await neverRests(() => fs.existsSync(at(note)) && fs.appendFileSync(at(note), "More.\n"), () => triage(send("POST", { noteId: note, tasks: [{ title: "Call Ann" }] }))));
  assert.match(made.warning, /^The note is still in the Inbox: another program saved it at this moment\./);
});

test("a document with a link that an editor has just emptied is named, not passed over", async () => {
  const { relinkDocuments } = await import("../lib/related-links");
  const id = "missions/2026-12-03-emptied/README.md";
  put(id, "See [[order]].\n");
  assert.deepEqual(await neverRests(() => fs.writeFileSync(at(id), ""), () => relinkDocuments([id], { oldId: "inbox/order.md", newId: "inbox/new-order.md" })), { changed: [], failed: [id] });
});

test("a document that an editor saves while a link in it follows a renamed note keeps what was saved", async () => {
  const { relinkDocuments } = await import("../lib/related-links");
  const id = "missions/2026-12-02-links/README.md";
  put(id, "# Links\n\nSee [[order]].\n");
  const flush = fs.fsyncSync;
  let saves = 0;
  fs.fsyncSync = (fd) => (flush(fd), saves++ ? undefined : fs.appendFileSync(at(id), "From the editor.\n"));
  syncBuiltinESMExports();
  try {
    assert.deepEqual(relinkDocuments([id], { oldId: "inbox/order.md", newId: "inbox/new-order.md" }), { changed: [id], failed: [] });
  } finally {
    fs.fsyncSync = flush;
    syncBuiltinESMExports();
  }
  assert.match(read(id), /\[\[inbox\/new-order\|order\]\]\.\nFrom the editor\./);
});
