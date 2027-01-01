// @selftest react-server
// Self-test: nothing of an Inbox note gets lost when it is filed as another kind or renamed (POST /api/items/move-inbox,
// PATCH /api/inbox/note), over a made-up workspace.
//   - a one-line note keeps its text, which stands only in its title, as every kind there is; its properties go along;
//   - its header goes along as it was typed, and empty fields in it make no lesson that Dodd refuses;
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

test("what a note's header says goes along as it was typed", async () => {
  const { POST } = await import("../app/api/items/move-inbox/route");
  const { captureSpecFor } = await import("../lib/content-model");
  const { splitFrontmatter } = await import("@dodd/tasks");
  /** The lines of the header of what the note became. */
  const header = async (name: string, toKind: string, note: string) => {
    put(`inbox/${name}.md`, note);
    const answer = await POST(send("POST", "/api/items/move-inbox", { id: `inbox/${name}.md`, toKind, toDomain: captureSpecFor(toKind)?.domains?.[0] }));
    const made = (await answer.json()) as { id: string; error?: string };
    assert.equal(answer.status, 200, made.error);
    const text = read(made.id);
    return { lines: text.slice(0, text.indexOf("\n---", 3)).split("\n").slice(1), ...splitFrontmatter(text) };
  };
  const typed = ["phone: 0105551234", "version: 1.10", "exp: 1e3", "hex: 0x1F", "time: 12:30", "day: 2026-12-28", "answer: yes", "nothing: null", 'agent: "007"',
    "big: 12345678901234567890", "room: 0042   # as on the door", "", "# about the next", "nested:", "    zip: 01234", "    deep: {v: 2.50,  w: 1}", "list:", "- 1.10", "-   0x1F", "flow: [1.10,  007]", "words: |", "  one", "", "  two"];
  for (const kind of ["mission", "learning", "lesson"]) for (const [end, eol] of [["lf", "\n"], ["crlf", "\r\n"]]) {
    const { lines, data } = await header(`typed-${kind}-${end}`, kind, ["---", "type: inbox", "title: Call", ...typed, "---", "", "text", ""].join(eol));
    const cr = eol.slice(0, -1);
    assert.deepEqual(lines.slice(-typed.length), typed.map((line) => line + cr), `${kind}, ${end}`);
    assert.ok(lines.every((line) => line.endsWith(cr)), "one kind of line end in the header");
    assert.equal(data.type, kind);
    assert.equal(lines.some((line) => line.startsWith("title:")), kind === "lesson", "a title only where the kind has one");
    // What stands above is what the kind sets, and nothing else.
    const plain = await header(`plain-${kind}-${end}`, kind, "---\ntype: inbox\ntitle: Call\n---\n\ntext\n");
    assert.deepEqual(lines.slice(0, -typed.length).map((line) => line.trimEnd().replace("typed-", "plain-")), plain.lines);
  }

  // A field that the kind sets is there once, with the kind's value; one that it leaves empty is the note's.
  const both = await header("both", "mission", "---\nstatus: 1.10 # mine\ntags: [1.10,  a] # two\nphone: 0105551234\n---\n\ntext\n");
  assert.deepEqual(both.lines.filter((line) => /^(status|tags|phone)/.test(line)), ["status: draft", "tags: [1.10,  a] # two", "phone: 0105551234"]);
  assert.match(both.lines.join("\n"), /started: '\d{4}-\d\d-\d\d'\nslug: \S+-both\n/);

  const empty = await header("empty", "mission", "---\ntags:\nmood: urgent\n---\n\ntext\n");
  assert.deepEqual(empty.lines.filter((line) => /^(tags|mood)/.test(line)), ["tags: []", "mood: urgent"], "an empty field doesn't take the place of the kind's");

  // Fields without lines of their own get them, with the numbers as they were typed.
  const braces = await header("braces", "mission", "---\n{type: inbox, phone: 0105551234, m: {v: 1.10}}\n---\n\ntext\n");
  assert.deepEqual(braces.lines.slice(-2), ["phone: 0105551234", "m: {v: 1.10}"]);
  const json = await header("json", "mission", '---json\n{"type": "inbox", "big": 12345678901234567890, "v": 1.10}\n---\n\ntext\n');
  assert.deepEqual(json.lines.slice(-2), ['"big": 12345678901234567890', '"v": 1.10']);
  // A value that another field points to: the header is written anew, and none is lost.
  const anchor = await header("anchor", "mission", "---\ntype: &t inbox\nsame: *t\nmood: urgent\n---\n\ntext\n");
  assert.deepEqual([anchor.data.type, anchor.data.same, anchor.data.mood], ["mission", "inbox", "urgent"]);
});

test("a note with empty fields becomes a lesson that can be used", async () => {
  const { POST } = await import("../app/api/items/move-inbox/route");
  const { parseFrontmatter, validateLesson } = await import("@dodd/lessons");
  put("inbox/small-pot.md", "---\ntype: inbox\ntitle: Coffee\nsummary: Use the small pot\nguard:\nrecurrences:\nsuperseded_by:\ntags:\n---\n\ntext\n");
  const answer = await POST(send("POST", "/api/items/move-inbox", { id: "inbox/small-pot.md", toKind: "lesson" }));
  const made = (await answer.json()) as { id: string };
  assert.deepEqual(validateLesson(parseFrontmatter(read(made.id)), "small-pot").errors, []);
  for (const [name, line] of [["words", "guard: ''"], ["list", "guard: []"], ["again", 'recurrences: ""']]) {
    put(`inbox/pot-${name}.md`, `---\ntype: inbox\ntitle: Coffee\nsummary: Use the small pot\n${line}\n---\n\ntext\n`);
    const { id } = (await (await POST(send("POST", "/api/items/move-inbox", { id: `inbox/pot-${name}.md`, toKind: "lesson" }))).json()) as { id: string };
    assert.deepEqual(validateLesson(parseFrontmatter(read(id)), `pot-${name}`).errors, [], line);
  }
});

test("the search goes on when a summary is a number, a time or a date", async () => {
  const { searchItems } = await import("../lib/scan");
  for (const [name, summary] of [["number", "7"], ["time", "12:30"], ["day", "2026-12-28"]]) put(`missions/summary-${name}/README.md`, `---\ntype: mission\ntitle: Quartz ${name}\nsummary: ${summary}\n---\n\ntext\n`);
  assert.equal(searchItems("quartz").length, 3);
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
