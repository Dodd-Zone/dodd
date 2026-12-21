// Task comments keep their text and separators exactly, and a long run of blanks
// in earlier comments costs nothing on the next write.
//
//   pnpm --filter @dodd/tasks selftest
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addComment, listComments } from "./comments.ts";
import { openTaskStore } from "./store.ts";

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

try {
  const store = openTaskStore({ stateDir, contentDir });
  const fileOf = (id: string) => join(contentDir, "tasks", "comments", `${id}.jsonl`);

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

  check("only the blanks at the very end of an existing file go; blanks inside it stay", () => {
    const task2 = store.create({ title: "Existing file" });
    const dir = join(contentDir, "tasks", "comments");
    fs.mkdirSync(dir, { recursive: true });
    const seed = `{"id":"C-seed0001","text":"a  b \\t c"}  \n \n\t{"id":"C-seed0002","text":"x   y"}  \t\n\n \n`;
    fs.writeFileSync(fileOf(task2.id), seed);
    const c = addComment(store, contentDir, stateDir, task2.id, { text: "next  one", author: me });
    const file = fs.readFileSync(fileOf(task2.id), "utf8");
    assert.equal(file, formerFile(seed, JSON.stringify(c)));
    assert.ok(file.startsWith(`{"id":"C-seed0001","text":"a  b \\t c"}  \n \n\t{"id":"C-seed0002"`), "blanks between lines stay");
    assert.ok(file.includes(`"x   y"}\n{"id":"${c.id}"`), "one newline between the last comment and the new one");
    // Every comment line keeps its words apart.
    assert.ok(listComments(contentDir, task2.id).some((x) => x.text === "next  one"));
  });

  check("a long run of blanks in earlier comments does not slow the next write", () => {
    const task3 = store.create({ title: "Blank runs" });
    const run = `a${" ".repeat(19_000)}b`;
    for (let i = 0; i < 5; i++) addComment(store, contentDir, stateDir, task3.id, { text: run, author: me });
    const t0 = process.hrtime.bigint();
    const c = addComment(store, contentDir, stateDir, task3.id, { text: "after the runs", author: me });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.ok(ms < 100, `${ms.toFixed(1)} ms`);
    assert.equal(listComments(contentDir, task3.id).at(-1)!.id, c.id);
    assert.equal(listComments(contentDir, task3.id)[0]!.text, run, "the run itself is kept");
  });
  console.log(`${passed} comment checks passed`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
