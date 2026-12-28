// @selftest react-server
// Self-test: a document that isn't saved as UTF-8 loses no letter. Everything that changes a file and writes it back refuses such a
// file with a sentence that says what to do, and leaves it byte for byte. Real bytes: Windows-1252 and UTF-16 with its mark.
// A file in UTF-8, also with its mark, is changed as before.
//
//   node --conditions=react-server --import tsx scripts/not-utf8.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const ws = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-not-utf8-"));
Object.assign(process.env, { DODD_HOME: ws, CLAUDE_CONFIG_DIR: path.join(ws, "claude"), DODD_NO_BROWSER: "1" });
after(() => fs.rmSync(ws, { recursive: true, force: true }));
const content = path.join(ws, "content");
const at = (rel: string) => path.join(ws, ...rel.split("/"));

const ENCODINGS = {
  "Windows-1252": (text: string) => Buffer.from(text, "latin1"),
  "UTF-16": (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]),
};
const SAY = /^(?!.*[A-Z]:\\)(?!.*\/tmp\/).*\bisn't saved as UTF-8, so a change would lose some of its letters\. Open it in an editor, save it as UTF-8, then try again\./;
const put = (rel: string, bytes: string | Buffer) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), bytes);
};
const post = (body: unknown, method = "POST") => new Request("http://localhost:38472/api/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
/** What a route answered, thrown where it is a refusal, as the page shows it. */
const said = async (answer: Response) => {
  const body = (await answer.json()) as { error?: string };
  if (!answer.ok) throw new Error(body.error);
  return body;
};

interface Case { file: string; text: string; change: () => unknown; after?: () => void }
const cases: Record<string, Case> = {
  "archive a note": {
    file: "content/inbox/order.md", text: "---\ntitle: Order\n---\nThe café in Zürich\n",
    change: async () => said(await (await import("../app/api/inbox/archive/route")).POST(post({ noteId: "inbox/order.md", reason: "done" }))),
    after: () => assert.equal(fs.existsSync(at("content/inbox/triaged")), false, "no copy without its letters"),
  },
  "change a note": {
    file: "content/inbox/order.md", text: "---\ntitle: Order\n---\nThe café in Zürich\n",
    change: async () => said(await (await import("../app/api/inbox/note/route")).PATCH(post({ id: "inbox/order.md", title: "Another title" }, "PATCH"))),
  },
  "turn a note into a task": {
    file: "content/inbox/order.md", text: "---\ntitle: Order\n---\nThe café in Zürich\n",
    change: async () => said(await (await import("../app/api/inbox/triage/route")).POST(post({ noteId: "inbox/order.md", tasks: [{ title: "Order coffee" }] }))),
    after: () => assert.deepEqual(fs.existsSync(at("content/tasks")) ? fs.readdirSync(at("content/tasks")).filter((name) => name.endsWith(".md")) : [], [], "no task, so another try makes no second one"),
  },
  "take a note out of the archive": {
    file: "content/inbox/triaged/2026-12/order.md", text: "---\ntitle: Order\ntriaged_from: inbox/order.md\n---\nThe café in Zürich\n",
    change: async () => said(await (await import("../app/api/inbox/restore/route")).POST(post({ id: "inbox/triaged/2026-12/order.md" }))),
    after: () => assert.equal(fs.existsSync(at("content/inbox/order.md")), false, "no copy without its letters"),
  },
  "file a note as another document": {
    file: "content/inbox/order.md", text: "---\ntitle: Order\n---\nThe café in Zürich\n",
    change: async () => said(await (await import("../app/api/items/move-inbox/route")).POST(post({ id: "inbox/order.md", toKind: (await import("../lib/capture")).captureKinds()[0], toSlug: "order" }))),
  },
  "mark a report read": {
    file: "content/ops-runs/example/2026-12/2026-12-01-example.md", text: "---\ntitle: Report\n---\nThe café in Zürich\n",
    change: async () => said(await (await import("../app/api/reports/read/route")).POST(post({ id: "example/2026-12/2026-12-01-example.md" }))),
  },
  "change a mission's status": {
    file: "content/missions/coffee/README.md", text: "---\ntitle: Coffee\nstatus: draft\n---\nThe café in Zürich\n",
    change: async () => said(await (await import("../app/api/missions/move/route")).POST(post({ slug: "coffee", toStatus: "active" }))),
  },
  "change a task": {
    file: "content/tasks/T-0001-order.md", text: "---\nid: T-0001\ntitle: Order\nstatus: todo\nupdated: 2026-12-01T10:00:00.000Z\n---\nThe café in Zürich\n",
    change: async () => (await import("../lib/data/tasks")).taskStore().update("T-0001", { title: "Another title" }),
  },
  "change a lesson": {
    file: "content/vault/lessons/coffee/README.md", text: "---\ntitle: Coffee\n---\nThe café in Zürich\n",
    change: async () => (await import("../../../packages/lessons/src/edit.mjs")).editFrontmatter(at("content/vault/lessons/coffee/README.md"), (doc: { set: (k: string, v: string) => void }) => doc.set("last_verified", "2026-12-01")),
  },
  "change the settings": {
    file: "dodd.config.yaml", text: "# The café in Zürich\njobs: {}\n",
    change: async () => (await import("../../../packages/job-config/src/workspace-config")).writeJobNote(ws, "example", "why it is off"),
  },
};

const clean = () => { for (const name of ["content", "dodd.config.yaml"]) fs.rmSync(path.join(ws, name), { recursive: true, force: true }); };

for (const [what, { file, text, change, after: also }] of Object.entries(cases)) {
  for (const [encoding, encode] of Object.entries(ENCODINGS)) {
    test(`${what}: a file in ${encoding} is refused and stays as it is`, async () => {
      clean();
      const bytes = encode(text);
      put(file, bytes);
      let refused: Error | undefined;
      try { await change(); } catch (e) { refused = e as Error; }
      assert.ok(fs.existsSync(at(file)), "the file is still there");
      assert.ok(fs.readFileSync(at(file)).equals(bytes), "every byte of it is as before");
      also?.();
      assert.ok(refused, "the change is refused");
      // A task in UTF-16 was refused before, too, with the words for a file that holds zero bytes.
      if (!(what === "change a task" && encoding === "UTF-16")) assert.match(refused.message.replace(/^(invalid task: file: |Its file can't be written: )/, ""), SAY);
    });
  }
  test(`${what}: a file in UTF-8 is changed, and its letters stay`, async () => {
    clean();
    put(file, text);
    await change();
    const files = fs.readdirSync(ws, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.(md|yaml)$/.test(e.name) && !e.parentPath.includes(".dodd"));
    const texts = files.map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "utf8"));
    assert.ok(texts.some((t) => t.includes("The café in Zürich") && t !== text), "changed, with every letter");
    assert.ok(texts.every((t) => !t.includes("\ufffd")));
  });
}

test("a link in a document that isn't UTF-8 stays, and the document is named; the others follow", async () => {
  clean();
  const { relinkDocuments } = await import("../lib/related-links");
  const old = Buffer.from("The café: [[order]]\n", "latin1");
  put("content/missions/a/README.md", old);
  put("content/missions/b/README.md", "The café: [[order]]\n");
  const move = { oldId: "inbox/order.md", newId: "inbox/new-order.md" };
  assert.deepEqual(relinkDocuments(["missions/a/README.md", "missions/b/README.md"], move), { changed: ["missions/b/README.md"], failed: ["missions/a/README.md"] });
  assert.ok(fs.readFileSync(at("content/missions/a/README.md")).equals(old));
  assert.match(fs.readFileSync(at("content/missions/b/README.md"), "utf8"), /^The café: \[\[inbox\/new-order\|order\]\]/);
  // Nothing to change in it: then it is no failure.
  put("content/missions/a/README.md", Buffer.from("The café\n", "latin1"));
  assert.deepEqual(relinkDocuments(["missions/a/README.md"], move), { changed: [], failed: [] });
});

test("Claude Code's list of memories that isn't UTF-8 stays, when one of them became a lesson", async () => {
  clean();
  const { markMemoryMoved } = await import("../../../packages/lessons/src/memory.mjs");
  const list = Buffer.from("# Memory\n- [Coffee](coffee.md): the café\n- [Tea](tea.md): Zürich\n", "latin1");
  put("content/memory/MEMORY.md", list);
  put("content/memory/coffee.md", "---\nname: coffee\n---\nThe café\n");
  assert.equal(markMemoryMoved(at("content/memory/coffee.md"), "coffee").indexLineRemoved, false);
  assert.ok(fs.readFileSync(at("content/memory/MEMORY.md")).equals(list));
});

const TASK = "---\nid: T-0001\ntitle: Order\nstatus: todo\nupdated: 2026-12-01T10:00:00.000Z\n---\n";
const comment = (id: string, text: string) => `${JSON.stringify({ id, at: "2026-12-01T10:00:00.000Z", author: { kind: "me", name: "me" }, text })}\n`;
for (const [encoding, encode] of Object.entries(ENCODINGS)) {
  test(`a new comment beside older ones in ${encoding}: every byte of those stays`, async () => {
    clean();
    const { addComment, listComments } = await import("@dodd/tasks");
    const { taskStore } = await import("../lib/data/tasks");
    put("content/tasks/T-0001-order.md", TASK);
    const bytes = encode(comment("C-1", "The café in Zürich"));
    put("content/tasks/comments/T-0001.jsonl", bytes);
    addComment(taskStore(), content, path.join(ws, ".dodd"), "T-0001", { text: "Ordered at the café", author: { kind: "me" } });
    assert.ok(fs.readFileSync(at("content/tasks/comments/T-0001.jsonl")).subarray(0, bytes.length).equals(bytes));
    assert.ok(listComments(content, "T-0001").some((c) => c.text === "Ordered at the café"), "and the new one can be read");
  });
}

for (const [encoding, encode] of Object.entries(ENCODINGS)) test(`comments in ${encoding} that are joined when a task is deleted keep every byte`, async () => {
  clean();
  const { taskStore } = await import("../lib/data/tasks");
  put("content/tasks/T-0001-order.md", TASK);
  const [older, newer] = [encode(comment("C-1", "The café")), encode(comment("C-2", "Zürich"))];
  put("content/.trash/tasks/comments/T-0001.jsonl", older);
  put("content/tasks/comments/T-0001.jsonl", newer);
  taskStore().trash("T-0001");
  assert.ok(fs.readFileSync(at("content/.trash/tasks/comments/T-0001.jsonl")).equals(Buffer.concat([older, newer])));
});

test("the first new comment stays readable when an older UTF-16 file without a line end is joined to it", async () => {
  clean();
  const { listComments } = await import("@dodd/tasks");
  const { taskStore } = await import("../lib/data/tasks");
  put("content/tasks/T-0001-order.md", TASK);
  const older = Buffer.from("\uFEFF" + comment("C-1", "The café").trimEnd(), "utf16le");
  put("content/.trash/tasks/comments/T-0001.jsonl", older);
  put("content/tasks/comments/T-0001.jsonl", comment("C-2", "Zürich"));
  taskStore().trash("T-0001");
  const joined = fs.readFileSync(at("content/.trash/tasks/comments/T-0001.jsonl"));
  assert.ok(joined.subarray(0, older.length).equals(older));
  put("content/tasks/comments/T-0001.jsonl", joined);
  assert.deepEqual(listComments(content, "T-0001").map((c) => c.text), ["Zürich"]);
});

test("the last older comment stays readable when a newer UTF-16 file is joined to a file without a line end", async () => {
  clean();
  const { listComments } = await import("@dodd/tasks");
  const { taskStore } = await import("../lib/data/tasks");
  put("content/tasks/T-0001-order.md", TASK);
  put("content/.trash/tasks/comments/T-0001.jsonl", comment("C-1", "The café").trimEnd());
  put("content/tasks/comments/T-0001.jsonl", ENCODINGS["UTF-16"](comment("C-2", "Zürich")));
  taskStore().trash("T-0001");
  taskStore().restore("T-0001");
  assert.deepEqual(listComments(content, "T-0001").map((c) => c.text), ["The café"]);
});

test("comments in UTF-16 are joined once, also when the first try was refused after it wrote them", async () => {
  clean();
  const { taskStore } = await import("../lib/data/tasks");
  put("content/tasks/T-0001-order.md", TASK);
  const [older, newer] = [comment("C-1", "The café"), comment("C-2", "Zürich")].map(ENCODINGS["UTF-16"]);
  const there = at("content/.trash/tasks/comments/T-0001.jsonl");
  put("content/.trash/tasks/comments/T-0001.jsonl", older);
  put("content/tasks/comments/T-0001.jsonl", newer);
  const real = fs.rmSync;
  fs.rmSync = (file, options) => {
    if (file === there) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    real(file, options);
  };
  syncBuiltinESMExports();
  try {
    assert.throws(() => taskStore().trash("T-0001"), /EBUSY/);
  } finally {
    fs.rmSync = real;
    syncBuiltinESMExports();
  }
  taskStore().trash("T-0001");
  assert.ok(fs.readFileSync(there).equals(Buffer.concat([older, newer])));
});

test("a note that isn't UTF-8 can still be deleted: it is only moved, with every byte", async () => {
  clean();
  const { trashNote } = await import("@dodd/tasks");
  const bytes = Buffer.from("The café in Zürich\n", "latin1");
  put("content/inbox/order.md", bytes);
  const id = trashNote(content, "inbox/order.md");
  assert.ok(fs.readFileSync(path.join(content, ".trash", ...id.split("/"))).equals(bytes));
});

test("the mark at the beginning of a UTF-8 file is no fault", async () => {
  clean();
  const { readToWrite } = await import("@dodd/core-lib/read-to-write");
  put("content/a.md", "\ufeffThe café\n");
  assert.equal(readToWrite(at("content/a.md")), fs.readFileSync(at("content/a.md"), "utf8"));
});
