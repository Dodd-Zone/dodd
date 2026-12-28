// Self-test: an event stream begins with the time of the last change (lib/folder-events.ts, lib/heard-changes.ts), so that a page
// that was read before a change, and opened its stream after it, knows that it is old.
//   - a file that was written, moved in or deleted before the stream was open, also the first stream of a folder;
//   - a file that doesn't count, and a time without a change, say nothing;
//   - a second stream shares the watcher, and still hears after the first has gone and after the folder was replaced.
// Run: node --import tsx scripts/heard-changes.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { folderEvents } from "../lib/folder-events";
import { closeHeardChanges } from "../lib/heard-changes";

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-heard-")));
/** Also after a test that failed: the clock of an open stream keeps this process alive. */
const streams = new Set<AbortController>();
after(() => {
  for (const stream of streams) stream.abort();
  closeHeardChanges();
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function folder(name: string) {
  const dir = path.join(base, name);
  fs.mkdirSync(path.join(dir, "inner"), { recursive: true });
  fs.writeFileSync(path.join(dir, "a.md"), "one");
  return dir;
}

/** A page's stream. `began`: the time it begins with. */
async function open(dir: string, file?: string) {
  const stop = new AbortController();
  streams.add(stop);
  const reader = folderEvents(new Request("http://localhost/api/x/events", { signal: stop.signal }), [dir], { file }).body!.getReader();
  const next = async () => /^data: (\d+)$/m.exec(new TextDecoder().decode((await reader.read()).value))?.[1];
  return { began: Number(await next()), next, close: () => stop.abort() };
}

test("the first stream of a folder knows what changed before it", async () => {
  const dir = folder("first");
  await pause(60);
  const quiet = Date.now();
  await pause(60);
  const one = await open(dir);
  assert.ok(one.began < quiet, "nothing changed since the page was read");
  one.close();
  closeHeardChanges();
  const read = Date.now();
  await pause(60);
  fs.writeFileSync(path.join(dir, "inner", "b.md"), "new");
  const two = await open(dir);
  assert.ok(two.began >= read, "a file came after the page was read");
  two.close();
});

const CHANGES: [string, (dir: string) => void, boolean][] = [
  ["written", (dir) => fs.writeFileSync(path.join(dir, "a.md"), "two"), true],
  ["made in a folder", (dir) => fs.writeFileSync(path.join(dir, "inner", "c.md"), "new"), true],
  ["deleted", (dir) => fs.rmSync(path.join(dir, "a.md")), true],
  ["given another name", (dir) => fs.renameSync(path.join(dir, "a.md"), path.join(dir, "z.md")), true],
  ["of another kind", (dir) => fs.writeFileSync(path.join(dir, "a.tmp"), "x"), false],
];
for (const [what, change, counts] of CHANGES) {
  test(`between the reading of a page and its stream: a file ${what}`, async () => {
    const dir = folder(what);
    const before = await open(dir);
    before.close();
    await pause(300); // macOS tells of the files above a little later
    const read = Date.now();
    change(dir);
    // A busy Mac tells later: a page that opens then is told by its stream. Here the next stream is asked.
    let began = 0;
    for (const end = Date.now() + (counts ? 10_000 : 300); began < read && Date.now() < end; await pause(50)) {
      const now = await open(dir);
      began = now.began;
      now.close();
    }
    assert.equal(began >= read, counts);
  });
}

for (const [what, change] of [
  ["deleted", (file) => fs.rmSync(file)],
  ["replaced by an older one", (file) => { fs.writeFileSync(`${file}.old`, "z"); fs.utimesSync(`${file}.old`, 1e9, 1e9); fs.renameSync(`${file}.old`, file); }],
] as [string, (file: string) => void][]) {
  test(`between the reading of a page and its stream: the one file outside the folders ${what}`, async () => {
    const dir = folder(`file ${what}`), file = path.join(folder(`beside ${what}`), "report.html");
    fs.writeFileSync(file, "x");
    await pause(60);
    const read = Date.now();
    change(file);
    const now = await open(dir, file);
    assert.ok(now.began >= read);
    now.close();
  });
}

test("streams share a watcher, and each hears for as long as it is open", async () => {
  const dir = folder("shared");
  const [one, two] = [await open(dir), await open(dir)];
  const watched = (globalThis as Record<symbol, unknown>)[Symbol.for("dodd.heard-changes")] as Map<string, unknown>;
  assert.equal([...watched.keys()].filter((key) => key.endsWith(dir)).length, 1);
  one.close();
  await pause(300);
  let heard = two.next();
  fs.writeFileSync(path.join(dir, "a.md"), "two");
  assert.ok(Number(await heard) > two.began);
  two.close();
  if (process.platform === "win32") return; // a watched folder can't be replaced there
  fs.rmSync(dir, { recursive: true });
  folder("shared");
  const three = await open(dir);
  await pause(300);
  heard = three.next();
  fs.writeFileSync(path.join(dir, "a.md"), "three");
  assert.ok(await heard, "the folder that stands there now");
  three.close();
});
