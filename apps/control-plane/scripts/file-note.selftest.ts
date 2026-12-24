// @selftest react-server
// Self-test: nothing of an Inbox note gets lost when it is filed as another kind or renamed (POST /api/items/move-inbox,
// PATCH /api/inbox/note), over a made-up workspace.
//   - a one-line note keeps its text, which stands only in its title, as every kind there is; its properties go along;
//   - the note itself goes to the archive and names what it became;
//   - one that can't be read is refused, and nothing is written;
//   - one that can't be taken out of the Inbox stays there once, and the answer says so;
//   - a rename is saved although one of the linking documents can't be written, and the answer names that one.
// Run: node --conditions=react-server --import tsx scripts/file-note.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-file-note-"));
process.env.DODD_HOME = root;
process.env.CLAUDE_CONFIG_DIR = path.join(root, "claude");
process.env.DODD_NO_BROWSER = "1";
after(() => fs.rmSync(root, { recursive: true, force: true }));
const content = path.join(root, "content");
const at = (id: string) => path.join(content, ...id.split("/"));
const read = (id: string) => fs.readFileSync(at(id), "utf8");
const put = (id: string, text: string) => {
  fs.mkdirSync(path.dirname(at(id)), { recursive: true });
  fs.writeFileSync(at(id), text);
};
const files = () => fs.readdirSync(content, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort();
const send = (method: string, url: string, body: unknown) => new Request(`http://localhost:38472${url}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
/** While `go` runs, `what` fails for one file, as it does for one that another program holds. */
async function failing<T>(what: "unlinkSync" | "renameSync", id: string, code: string, go: () => Promise<T>): Promise<T> {
  const real = fs[what] as (...args: unknown[]) => void;
  Object.assign(fs, { [what]: (...args: unknown[]) => {
    if (args.at(-1) === at(id)) throw Object.assign(new Error(`${code}: made up`), { code });
    real(...args);
  } });
  syncBuiltinESMExports();
  try {
    return await go();
  } finally {
    Object.assign(fs, { [what]: real });
    syncBuiltinESMExports();
  }
}

test("a note is filed whole", async () => {
  const { POST } = await import("../app/api/items/move-inbox/route");
  const { captureKinds } = await import("../lib/capture");
  const { captureSpecFor } = await import("../lib/content-model");
  const { splitFrontmatter } = await import("@dodd/tasks");
  const file = async (body: Record<string, unknown>) => {
    const answer = await POST(send("POST", "/api/items/move-inbox", body));
    return { status: answer.status, ...((await answer.json()) as { id: string; archivedAs?: string; warning?: string; error?: string }) };
  };

  const kinds = captureKinds().filter((kind) => kind !== "inbox-item");
  assert.ok(kinds.includes("learning") && kinds.includes("mission"), kinds.join());
  for (const kind of kinds) {
    const id = `inbox/one-line-${kind}.md`;
    put(id, `---\ntype: inbox\ntitle: "Rates change in March: ask"\ncaptured: 2026-12-10T08:00:00.000Z\nsource: capture bar\nproject: ATLAS\nmood: urgent\n---\n`);
    const made = await file({ id, toKind: kind, toDomain: captureSpecFor(kind)?.domains?.[0] });
    assert.equal(made.status, 200, `${kind}: ${made.error}`);
    const { data, body } = splitFrontmatter(read(made.id));
    assert.equal(body.trim(), "# Rates change in March: ask", kind);
    assert.deepEqual([data.source, data.project, data.mood, data.captured, data.type === "inbox"], ["capture bar", "ATLAS", "urgent", "2026-12-10T08:00:00.000Z", false], kind);
    assert.equal(fs.existsSync(at(id)), false, `${kind}: it left the Inbox`);
    const kept = splitFrontmatter(read(made.archivedAs!)).data;
    assert.deepEqual([kept.title, kept.filed_as, kept.filed_kind, kept.triaged_from], ["Rates change in March: ask", made.id, kind, id], kind);
  }

  // A captured text of several lines begins with its title, cut or whole: it stands there once, and the rest below it.
  const long = "The accountant wants every receipt of the year in one folder before the end of January";
  put("inbox/lines.md", `---\ntype: inbox\ntitle: The accountant wants every receipt of the year in one folder before the end of…\n---\n\n${long}\nand the bank as well\n`);
  assert.equal(splitFrontmatter(read((await file({ id: "inbox/lines.md", toKind: "learning" })).id)).body.trim(), `# ${long}\n\nand the bank as well`);
  put("inbox/named.md", "---\ntitle: Receipts\n---\n\none folder\n");
  assert.equal(splitFrontmatter(read((await file({ id: "inbox/named.md", toKind: "learning" })).id)).body.trim(), "# Receipts\n\none folder");

  put("inbox/damaged.md", "---\ntitle: Idea: more: of it\n---\n\nthe text\n");
  let before = files();
  const refused = await file({ id: "inbox/damaged.md", toKind: "learning" });
  assert.deepEqual([refused.status, files()], [409, before]);
  assert.match(refused.error!, /^content\/inbox\/damaged\.md can't be read: .*Nothing was changed\.$/);

  put("inbox/held.md", "---\ntitle: Held by an editor\n---\n");
  before = files();
  const held = await failing("unlinkSync", "inbox/held.md", "EPERM", () => file({ id: "inbox/held.md", toKind: "learning" }));
  assert.match(held.warning!, /still in the Inbox, because it could not be moved \(EPERM\)/);
  assert.deepEqual(files(), [...before, at(held.id)].sort(), "the new item, and one note");
});

test("a rename is saved although a document that links to it can't be written", async () => {
  const { PATCH } = await import("../app/api/inbox/note/route");
  put("inbox/old-name.md", "---\ntitle: Old name\n---\n\ntext\n");
  for (const name of ["a", "b", "c"]) put(`vault/learnings/${name}/README.md`, `# ${name}\n\nSee [[inbox/old-name]].\n`);
  (await import("../lib/links")).invalidateLinkCache();
  // ENOSPC: writeFileAtomic tries EPERM again for a while.
  const answer = await failing("renameSync", "vault/learnings/b/README.md", "ENOSPC", () => PATCH(send("PATCH", "/api/inbox/note", { id: "inbox/old-name.md", name: "new-name" })));
  const saved = (await answer.json()) as { id: string; relinked: string[]; notRelinked?: string[] };
  assert.deepEqual([answer.status, saved.id, saved.relinked.sort(), saved.notRelinked], [200, "inbox/new-name.md", ["vault/learnings/a/README.md", "vault/learnings/c/README.md"], ["vault/learnings/b/README.md"]]);
  assert.deepEqual(["a", "b", "c"].map((name) => /\[\[(.*)\]\]/.exec(read(`vault/learnings/${name}/README.md`))![1]), ["inbox/new-name", "inbox/old-name", "inbox/new-name"]);
});
