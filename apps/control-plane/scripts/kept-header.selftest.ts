// @selftest react-server
// Self-test: a click in the dashboard changes what was clicked, and leaves the rest of the file and its neighbours alone.
//   - a click on a task's property leaves the rest of its header as it was written: a label without a list, 1.10, 0042, a comment;
//   - so do a note's renaming and its way into the archive and back;
//   - a report marked as read can still be read, whatever its header is;
//   - a link to a heading of a note leads to the note after its renaming;
//   - a mission whose header has no fields takes a status.
// Run: node --conditions=react-server --import tsx scripts/kept-header.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-kept-header-"));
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

const LIST = "---\n- milk\n- eggs\n---\n";
const STAMP = "2026-12-01T10:00:00.000Z";
const task = (header: string, body: string) => `---\nid: T-0001\ntitle: Order\nstatus: todo\nowner: me\n${header}created: ${STAMP}\nupdated: ${STAMP}\n---\n\n${body}`;
const FILE = "tasks/T-0001-order.md";

test("a click on a property leaves the rest of the header alone", async () => {
  const { taskStore } = await import("../lib/data/tasks");
  const { PATCH } = await import("../app/api/tasks/[id]/route");
  const own = "phone: 0105551234\nmobile: +37410555123\norder: 12345678901234567890\nreviewer:\nAnn: ask about #lease and money\nlabels: urgent\nrefs:\n  - Plan: see page 4 # the red one\nlinks: https://example.com/a\nversion: 1.10\ncode: 0042\n# ask Ann first\n";
  put(FILE, task(own, "Notes\n"));
  assert.deepEqual(taskStore().get("T-0001")!.labels, ["urgent"]);
  assert.deepEqual(taskStore().get("T-0001")!.refs, ["Plan: see page 4"]);
  assert.equal((await PATCH(send("PATCH", { status: "doing", ifUpdated: STAMP }), { params: Promise.resolve({ id: "T-0001" }) })).status, 200);
  assert.equal(read(FILE).replace(/updated: .*/, `updated: ${STAMP}`), task(own, "Notes\n").replace("status: todo", "status: doing"));
});

test("a comment added to the header by hand stays when an agent saves with the version it read", async () => {
  const { taskStore } = await import("../lib/data/tasks");
  const { revisionOf } = await import("@dodd/tasks");
  put(FILE, task("", "Notes\n"));
  const seen = revisionOf(taskStore().get("T-0001")!);
  put(FILE, task("# Ask Ann before Friday\n", "Notes\n"));
  taskStore().update("T-0001", { status: "doing", labels: ["a", "b"], due: "2027-01-02" }, seen);
  assert.match(read(FILE), /^# Ask Ann before Friday$/m);
  assert.deepEqual(taskStore().get("T-0001")!.labels, ["a", "b"]);
});

test("a worker that loses its harness leaves the rest of the header alone", async () => {
  const { taskStore } = await import("../lib/data/tasks");
  put(FILE, task("worker:\n  session: a\n  harness: codex\n# ask Ann first\nversion: 1.10\n", "Notes\n"));
  taskStore().update("T-0001", { worker: { session: "b" } });
  assert.equal(read(FILE).replace(/updated: .*/, `updated: ${STAMP}`), task("worker:\n  session: b\n# ask Ann first\nversion: 1.10\n", "Notes\n"));
});

test("a second session on a task leaves the rest of its header alone", async () => {
  const { taskStore } = await import("../lib/data/tasks");
  const own = "version: 1.10\n# ask Ann first\nphone: 0105551234\n";
  put(FILE, task("", "Notes\n").replace(/\n---\n\n/, `\n${own}---\n\n`));
  taskStore().linkSession("T-0001", "s-1"); // the list stands last now, and the next one adds an item and a property there
  taskStore().linkSession("T-0001", "s-2", { harness: "codex" });
  assert.ok(read(FILE).includes(`\n${own}sessions:\n  - s-1\n  - s-2\nworker:\n`), read(FILE));
});

test("a value that another line points to can be changed, and the file can still be read", async () => {
  const { taskStore } = await import("../lib/data/tasks");
  put(FILE, task("was: *s\n", "Notes\n").replace("status: todo", "status: &s todo"));
  taskStore().update("T-0001", { status: "doing" });
  assert.equal(taskStore().get("T-0001")!.status, "doing");
  assert.match(read(FILE), /^was: todo$/m);
});

test("a note's own fields stay as they were written", async () => {
  const { PATCH } = await import("../app/api/inbox/note/route");
  const { POST: archive } = await import("../app/api/inbox/archive/route");
  const own = "# Groceries\nAnn: ask about #lease and money\nphone: 0105551234\nmobile: +37410555123\norder: 12345678901234567890\nversion: 1.10\ncode: 0042\nreviewer:\n# ask Ann first\n";
  put("inbox/d.md", `---\ntitle: Order\n${own}---\n\nx\n`);
  await PATCH(send("PATCH", { id: "inbox/d.md", title: "New" }));
  assert.equal(read("inbox/d.md"), `---\ntitle: New\n${own}---\n\nx\n`);
  const { archivedAs } = await json(await archive(send("POST", { noteId: "inbox/d.md", reason: "done" })));
  const kept = (id: string) => own.trim().split("\n").forEach((line) => assert.ok(read(id).split("\n").includes(line), `${id}: ${line}`));
  kept(archivedAs);
  const { unarchiveNote } = await import("@dodd/tasks");
  kept(unarchiveNote(content, archivedAs));
});

test("a report marked as read can still be read", async () => {
  const { POST } = await import("../app/api/reports/read/route");
  const { parseFrontmatter } = await import("../lib/frontmatter.mjs");
  for (const [name, text, words] of [["rules", "---\nAll is well\n---\nmore\n", "All is well"], ["list", LIST, "- eggs"], ["braces", "---\n{ title: Nightly, count: 3 }\n---\nmore\n", "more"]] as const) {
    const id = `example/2026-12/2026-12-01-${name}.md`;
    put(`ops-runs/${id}`, text);
    assert.equal((await POST(send("POST", { id }))).status, 200);
    const { data, content: body } = parseFrontmatter(read(`ops-runs/${id}`));
    assert.equal(data.reviewed, true, name);
    assert.ok(body.includes(words), name);
    if (name === "braces") assert.deepEqual([data.title, data.count], ["Nightly", 3]);
  }
});

test("a mission whose header has no fields takes a status and keeps its text", async () => {
  const { POST } = await import("../app/api/missions/move/route");
  const { parseFrontmatter } = await import("../lib/frontmatter.mjs");
  for (const [slug, text] of [["words", "---\nAll is well\n---\nmore\n"], ["list", LIST]] as const) {
    put(`missions/${slug}/README.md`, text);
    assert.equal((await POST(send("POST", { slug, toStatus: "active" }))).status, 200, slug);
    const { data, content: body } = parseFrontmatter(read(`missions/${slug}/README.md`));
    assert.deepEqual([data, body], [{ status: "active" }, text], slug);
  }
});

test("a link to a heading follows the renamed note", async () => {
  const { PATCH } = await import("../app/api/inbox/note/route");
  put("inbox/plan.md", "---\ntitle: Plan\n---\n## Costs\n");
  put("missions/a/README.md", "---\ntitle: A\nstatus: active\n---\n[the costs](../../inbox/plan.md#costs)\n");
  (await import("../lib/links")).invalidateLinkCache();
  assert.deepEqual((await json(await PATCH(send("PATCH", { id: "inbox/plan.md", name: "budget" })))).relinked, ["missions/a/README.md"]);
  assert.match(read("missions/a/README.md"), /\(\.\.\/\.\.\/inbox\/budget\.md#costs\)/);
  put("inbox/C#.md", "---\ntitle: Sharp\n---\nx\n");
  put("missions/a/README.md", "---\ntitle: A\nstatus: active\n---\n[a](../../inbox/C#.md) [b](../../inbox/C#.md#costs)\n");
  (await import("../lib/links")).invalidateLinkCache();
  await PATCH(send("PATCH", { id: "inbox/C#.md", name: "sharp" }));
  assert.match(read("missions/a/README.md"), /\[a\]\(\.\.\/\.\.\/inbox\/sharp\.md\) \[b\]\(\.\.\/\.\.\/inbox\/sharp\.md#costs\)/);
});
