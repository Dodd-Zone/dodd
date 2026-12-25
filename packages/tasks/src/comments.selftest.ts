// Task comments and inbox notes keep their text and separators exactly while the end
// of an existing file or note is trimmed, and a long run of blanks costs nothing.
//
//   pnpm --filter @dodd/tasks selftest
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { addComment, listComments } from "./comments.ts";
import { captureNote, readNote, updateNote } from "./inbox.ts";
import { openTaskStore } from "./store.ts";
import { StoreBusyError, withStoreWrite } from "./write-lock.ts";

const WRITES = 10;
const [, , mode, childState, childContent, childTask, startAt] = process.argv;
if (mode === "writer") {
  // One of two agents commenting on the same task: both start at the same moment and try again when told it is busy.
  const store = openTaskStore({ stateDir: childState, contentDir: childContent });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, Number(startAt) - Date.now()));
  for (let i = 0; i < WRITES; ) {
    try {
      addComment(store, childContent, childState, childTask, { text: `${process.pid} #${i}`, author: { kind: "agent", name: "writer" } });
      i++;
    } catch (error) {
      if (!(error instanceof StoreBusyError)) throw error;
    }
  }
  process.exit(0);
}

const root = fs.mkdtempSync(join(tmpdir(), "dodd-comments-"));
const stateDir = join(root, ".dodd"), contentDir = join(root, "content");
fs.mkdirSync(contentDir, { recursive: true });
let passed = 0;
const check = (name: string, run: () => void) => { run(); passed++; console.log(`PASS ${name}`); };
const me = { kind: "me" as const, name: "me" };

/** The file text the former addComment wrote: the trailing blanks of what was there went, the rest stayed. */
const formerFile = (existing: string, line: string) => {
  const before = existing.replace(/\s*$/, "");
  return `${before ? `${before}\n` : ""}${line}\n`;
};

/** Steady under load: the first run under the limit passes; a run over four times the limit is a
 *  real slowdown and fails at once; one in between is tried again (up to three runs). */
const LIMIT_MS = 500;
function steady(fn: () => void): { ok: boolean; ms: number } {
  let ms = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const t0 = process.hrtime.bigint();
    fn();
    ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (ms < LIMIT_MS) return { ok: true, ms };
    if (ms > 4 * LIMIT_MS) break;
  }
  return { ok: false, ms };
}

try {
  const store = openTaskStore({ stateDir, contentDir });
  const fileOf = (id: string) => join(contentDir, "tasks", "comments", `${id}.jsonl`);

  check("trimEnd() trims exactly what /\\s*$/ and /\\s+$/ did, for every code point", () => {
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      const c = String.fromCodePoint(cp);
      for (const x of [`${c}`, `a${c}`, `${c}a${c}${c}`, `${c}${c}`, `a${c}b`]) {
        const t = x.trimEnd();
        assert.equal(t, x.replace(/\s*$/, ""), `U+${cp.toString(16)} in ${JSON.stringify(x)}`);
        assert.equal(t, x.replace(/\s+$/, ""), `U+${cp.toString(16)} in ${JSON.stringify(x)}`);
      }
    }
  });

  check("words, spaces, tabs and inner newlines are stored exactly, and the separator stays one newline", () => {
    const task1 = store.create({ title: "Spacing" });
    const texts = [
      "two  spaces and\ttab, one trailing   ",
      "first line\n\nsecond   line  \n  third line with   a run\n",
      "  leading kept?  \r\nCRLF line  \r\nlast words   run   together?",
    ];
    let expected = "";
    for (const text of texts) {
      const c = addComment(store, contentDir, stateDir, task1.id, { text, author: me });
      expected = formerFile(expected, JSON.stringify(c));
      assert.equal(fs.readFileSync(fileOf(task1.id), "utf8"), expected);
    }
    const stored = listComments(contentDir, task1.id).map((c) => c.text);
    assert.deepEqual(stored, texts.map((t) => t.replace(/\r\n/g, "\n").trim()));
    assert.equal(stored[0], "two  spaces and\ttab, one trailing");
    assert.equal(stored[1], "first line\n\nsecond   line  \n  third line with   a run");
    assert.equal(stored[2], "leading kept?  \nCRLF line  \nlast words   run   together?");
    assert.equal(fs.readFileSync(fileOf(task1.id), "utf8").split("\n").length, 4, "one line per comment and a final newline");
  });

  check("only the blanks at the very end of an existing file go; blanks inside it and before it stay", () => {
    const task2 = store.create({ title: "Existing file" });
    const dir = join(contentDir, "tasks", "comments");
    fs.mkdirSync(dir, { recursive: true });
    // Blanks and a blank line lead the file, sit between its lines and trail it.
    const seed = ` \n\t  {"id":"C-seed0001","text":"a  b \\t c"}  \n \n\t{"id":"C-seed0002","text":"x   y"}  \t\n\n \n`;
    fs.writeFileSync(fileOf(task2.id), seed);
    const c = addComment(store, contentDir, stateDir, task2.id, { text: "next  one", author: me });
    const file = fs.readFileSync(fileOf(task2.id), "utf8");
    assert.equal(file, formerFile(seed, JSON.stringify(c)));
    assert.ok(file.startsWith(` \n\t  {"id":"C-seed0001","text":"a  b \\t c"}  \n \n\t{"id":"C-seed0002"`), "blanks before and between lines stay");
    assert.ok(file.includes(`"x   y"}\n{"id":"${c.id}"`), "one newline between the last comment and the new one");
    assert.ok(listComments(contentDir, task2.id).some((x) => x.text === "next  one"));
  });

  check("a long run of blanks in earlier comments does not slow the next write", () => {
    const task3 = store.create({ title: "Blank runs" });
    for (let i = 0; i < 5; i++) addComment(store, contentDir, stateDir, task3.id, { text: `a${" ".repeat(19_000)}b`, author: me });
    let last = "";
    const { ok, ms } = steady(() => { last = addComment(store, contentDir, stateDir, task3.id, { text: "after the runs", author: me }).id; });
    assert.ok(ok, `${ms.toFixed(1)} ms`);
    assert.equal(listComments(contentDir, task3.id).at(-1)!.id, last);
    assert.equal(listComments(contentDir, task3.id)[0]!.text, `a${" ".repeat(19_000)}b`, "the run itself is kept");
    // A file edited by hand to hold one very long run is just as cheap.
    const task4 = store.create({ title: "Hand edited" });
    fs.mkdirSync(join(contentDir, "tasks", "comments"), { recursive: true });
    fs.writeFileSync(fileOf(task4.id), `{"id":"C-seed0003","text":"a${" ".repeat(96 * 1024)}b"}\n`);
    const second = steady(() => { addComment(store, contentDir, stateDir, task4.id, { text: "one more", author: me }); });
    assert.ok(second.ok, `${second.ms.toFixed(1)} ms`);
  });

  check("while another write holds the task lock, a comment is refused as busy and nothing is written", () => {
    const held = store.create({ title: "Held" });
    addComment(store, contentDir, stateDir, held.id, { text: "first", author: me });
    const before = fs.readFileSync(fileOf(held.id), "utf8");
    withStoreWrite(stateDir, "task", () => {
      assert.throws(() => addComment(store, contentDir, stateDir, held.id, { text: "second", author: me }), StoreBusyError);
    });
    assert.equal(fs.readFileSync(fileOf(held.id), "utf8"), before);
    addComment(store, contentDir, stateDir, held.id, { text: "second", author: me });
    assert.deepEqual(listComments(contentDir, held.id).map((c) => c.text), ["first", "second"], "the lock is free again");
  });

  check("comments that a half-done restore left in the trash stand before the later ones, each once, and a move joins them", () => {
    const task5 = store.create({ title: "Half restored" });
    const texts = () => listComments(contentDir, task5.id).map((c) => c.text);
    for (const text of ["old one", "old two"]) addComment(store, contentDir, stateDir, task5.id, { text, author: me });
    const [live, left] = [fileOf(task5.id), join(contentDir, ".trash", "tasks", "comments", `${task5.id}.jsonl`)];
    fs.mkdirSync(join(left, ".."), { recursive: true });
    fs.renameSync(live, left); // the task was moved back, its comments were refused (0.65.0)
    assert.deepEqual(texts(), ["old one", "old two"], "without a later comment");
    addComment(store, contentDir, stateDir, task5.id, { text: "new", author: me });
    fs.appendFileSync(live, `${fs.readFileSync(left, "utf8").split("\n")[1]}\n`);
    assert.deepEqual(texts(), ["old one", "old two", "new"], "with one, and a line that stands in both files");
    assert.equal(fs.readFileSync(live, "utf8").includes("old one"), false, "reading writes nothing");

    // Another task whose id begins the same lies in the trash: it is not this one.
    fs.writeFileSync(join(contentDir, ".trash", "tasks", `${task5.id}0-another.md`), "---\ntitle: Another\n---\n");
    assert.equal(texts().length, 3);
    store.trash(task5.id);
    assert.equal(fs.existsSync(live), false);
    store.restore(task5.id);
    assert.deepEqual([texts(), fs.existsSync(left)], [["old one", "old two", "new"], false], "deleted and restored: the same, in one file");
  });

  check("comments in the trash belong to the task that lies there, and ones that can't be read are not called none", () => {
    const task6 = store.create({ title: "Made again by hand" });
    addComment(store, contentDir, stateDir, task6.id, { text: "of the deleted one", author: me });
    store.trash(task6.id);
    fs.writeFileSync(join(contentDir, "tasks", `${task6.id}-again.md`), `---\nid: ${task6.id}\ntitle: Again\nstatus: next\nowner: me\n---\n`);
    assert.deepEqual(listComments(contentDir, task6.id), []);

    const task7 = store.create({ title: "A folder in the place of the file" });
    fs.mkdirSync(join(contentDir, ".trash", "tasks", "comments", `${task7.id}.jsonl`), { recursive: true });
    assert.throws(() => listComments(contentDir, task7.id), { code: "EISDIR" });
    addComment(store, contentDir, stateDir, task7.id, { text: "later", author: me });
    const unread: unknown[] = [];
    assert.deepEqual(listComments(contentDir, task7.id, (file, what) => unread.push(file, (what as NodeJS.ErrnoException).code)).map((c) => c.text), ["later"], "the later ones are still shown to who asks what is missing");
    assert.deepEqual(unread, [join(contentDir, ".trash", "tasks", "comments", `${task7.id}.jsonl`), "EISDIR"]);
    fs.writeFileSync(join(contentDir, ".trash", "tasks", `${task7.id}-other.md`), "---\ntitle: Other\n---\n");
    assert.equal(listComments(contentDir, task7.id).length, 1, "what belongs to the task in the trash is no fault of this one");
    fs.rmSync(join(contentDir, ".trash", "tasks", `${task7.id}-other.md`));
  });

  check("a folder in the trash that refuses to be opened is a fault, not a task without comments", () => {
    const task8 = store.create({ title: "Behind a closed folder" });
    addComment(store, contentDir, stateDir, task8.id, { text: "still there", author: me });
    const trash = join(contentDir, ".trash", "tasks"), folder = join(trash, "comments"), aside = join(root, "aside");
    // A link that leads to itself: every system refuses it, also to an administrator.
    const closed = (run: () => void) => {
      fs.renameSync(folder, aside);
      fs.symlinkSync(folder, folder, "junction");
      try { run(); } finally { fs.unlinkSync(folder); fs.renameSync(aside, folder); }
    };
    closed(() => assert.throws(() => listComments(contentDir, task8.id), { code: "ELOOP", path: join(folder, `${task8.id}.jsonl`) }));
    store.trash(task8.id);
    closed(() => assert.throws(() => store.restore(task8.id), { code: "ELOOP" }));
    assert.deepEqual([store.get(task8.id) ?? null, fs.existsSync(join(folder, `${task8.id}.jsonl`))], [null, true], "both or neither");
    store.restore(task8.id);
    assert.deepEqual(listComments(contentDir, task8.id).map((c) => c.text), ["still there"]);
  });

  check("a line that is no comment is passed over and counted, by the file it stands in", () => {
    const task9 = store.create({ title: "Torn" });
    addComment(store, contentDir, stateDir, task9.id, { text: "whole", author: me });
    fs.appendFileSync(fileOf(task9.id), '{"id":\n{"id":"C-1"}\n');
    const left = join(contentDir, ".trash", "tasks", "comments", `${task9.id}.jsonl`);
    fs.writeFileSync(left, "torn\n");
    const torn: unknown[] = [];
    assert.deepEqual(listComments(contentDir, task9.id, (file, lines) => torn.push([file, lines])).map((c) => c.text), ["whole"]);
    assert.deepEqual(torn, [[left, 1], [fileOf(task9.id), 2]]);
  });

  const busy = store.create({ title: "Two writers" });
  const startTogether = String(Date.now() + 3_000);
  await Promise.all([1, 2].map(() => new Promise<void>((done, fail) => {
    const p = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "writer", stateDir, contentDir, busy.id, startTogether], { stdio: ["ignore", "ignore", "inherit"], windowsHide: true });
    p.on("error", fail);
    p.on("exit", (code) => (code === 0 ? done() : fail(new Error(`writer exit ${code}`))));
  })));
  check("two processes commenting at the same moment lose nothing", () => {
    const texts = listComments(contentDir, busy.id).map((c) => c.text);
    assert.equal(texts.length, 2 * WRITES);
    assert.equal(new Set(texts).size, 2 * WRITES);
  });

  check("an inbox note keeps its words and inner blanks; only its trailing blanks go", () => {
    const note = captureNote(contentDir, "seed note");
    const file = join(contentDir, note.id);
    const head = fs.readFileSync(file, "utf8").replace(/\s*$/, "");
    const body = "two  words\tand\n\n  indented   line with  trailing  \t";
    fs.writeFileSync(file, `${head}\n\n${body}\n \n\t `);
    assert.equal(readNote(contentDir, note.id).body, "two  words\tand\n\n  indented   line with  trailing");
    const edited = updateNote(contentDir, note.id, { body: "kept  inner   blanks \n \n" });
    assert.equal(edited.body, "kept  inner   blanks");
    assert.equal(updateNote(contentDir, note.id, { body: "kept  inner   blanks" }).body, "kept  inner   blanks");
  });

  check("a long run of blanks in a note does not slow reading or editing it", () => {
    const note = captureNote(contentDir, "blank run note");
    const file = join(contentDir, note.id);
    fs.appendFileSync(file, `\na${" ".repeat(96 * 1024)}b\n`);
    const read = steady(() => { readNote(contentDir, note.id); });
    assert.ok(read.ok, `${read.ms.toFixed(1)} ms`);
    const edit = steady(() => { updateNote(contentDir, note.id, { body: "short" }); });
    assert.ok(edit.ok, `${edit.ms.toFixed(1)} ms`);
  });

  console.log(`${passed} comment and note checks passed`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
