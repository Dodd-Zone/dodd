// Self-test: watching a folder with everything under it (lib/watch-folder.ts), over real folders.
//   - a folder that becomes a file, a file that becomes a folder, a folder that is shut: no error that nobody can catch, and what changes
//     there later is still told;
//   - a folder that was removed and made again, or replaced, is watched again;
//   - while a folder is shut the watcher says that it doesn't see everything, and when it is open again that it does.
// Nothing here catches an uncaught error: one ends the test.
// Run: node --import tsx scripts/watch-folder.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { watchFolder } from "../lib/watch-folder";

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-watch-folder-")));
after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const shutable = process.platform !== "win32" && process.getuid?.() !== 0;
let n = 0;

/** A folder with `a/one.md` and `b/one.md`, watched. `told`: a change of the file is told within 3 s. */
async function watched(run: (o: { at: (rel: string) => string; put: (rel: string, text?: string) => void; told: (what: string, rel: string, act: () => void) => Promise<void>; watcher: ReturnType<typeof watchFolder>; problems: string[] }) => Promise<void>) {
  const root = path.join(base, String(n += 1)), at = (rel: string) => path.join(root, rel), seen: string[] = [], problems: string[] = [];
  const put = (rel: string, text = String(Math.random())) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
  put("a/one.md");
  put("b/one.md");
  const watcher = watchFolder(root, (_type, file) => seen.push(String(file)), (err) => problems.push(err.message));
  const told = async (what: string, rel: string, act: () => void) => {
    await pause(150); // what came before is through
    seen.length = 0;
    act();
    for (let i = 0; i < 60 && !seen.includes(path.normalize(rel)); i++) await pause(50);
    assert.ok(seen.includes(path.normalize(rel)), `${what}: ${rel} is not among ${JSON.stringify(seen)}`);
  };
  try {
    await run({ at, put, told, watcher, problems });
  } finally {
    watcher.close();
  }
}

test("a file that is written, new, moved or deleted is told, also in a new folder", () => watched(async ({ at, put, told, watcher }) => {
  await told("written", "a/one.md", () => put("a/one.md"));
  await told("new", "a/two.md", () => put("a/two.md"));
  await told("moved", "a/three.md", () => fs.renameSync(at("a/two.md"), at("a/three.md")));
  await told("deleted", "a/three.md", () => fs.rmSync(at("a/three.md")));
  await told("in new folders", "c/d/one.md", () => put("c/d/one.md"));
  await told("later in them", "c/d/one.md", () => put("c/d/one.md"));
  assert.equal(watcher.complete(), true);
}));

test("a folder becomes a file, and a folder again", () => watched(async ({ at, put, told, watcher, problems }) => {
  for (let i = 0; i < 5; i++) {
    await told("a file in its place", "a", () => { fs.rmSync(at("a"), { recursive: true }); fs.writeFileSync(at("a"), ""); });
    await told("the folder again", "a", () => { fs.rmSync(at("a")); put("a/one.md"); });
    await told("a later change in it", "a/one.md", () => put("a/one.md"));
  }
  await told("a change beside it", "b/one.md", () => put("b/one.md"));
  assert.deepEqual([watcher.complete(), problems], [true, []]);
}));

test("a folder that is removed and made again at once, or replaced by another, is watched again", () => watched(async ({ at, put, told }) => {
  await told("made again", "a", () => { fs.rmSync(at("a"), { recursive: true }); put("a/one.md"); });
  await told("a later change in it", "a/one.md", () => put("a/one.md"));
  put("next/one.md");
  await told("replaced", "a", () => { fs.renameSync(at("a"), at("away")); fs.renameSync(at("next"), at("a")); });
  await told("a later change in the new one", "a/one.md", () => put("a/one.md"));
  await told("and in the one that was moved away", "away/one.md", () => put("away/one.md"));
}));

test("a folder that is shut and opened again", { skip: !shutable && "rights don't hold here" }, () => watched(async ({ at, put, told, watcher, problems }) => {
  try {
    for (let i = 0; i < 5; i++) {
      // A file written at the last moment: by the time it is told, nobody may ask for it.
      await told("shut", "a", () => { put("a/one.md"); fs.chmodSync(at("a"), 0); });
      if (process.platform === "linux") assert.deepEqual([watcher.complete(), problems.length > i], [false, true], "it says that it can't see everything");
      await told("a change beside it", "b/one.md", () => put("b/one.md"));
      await told("open again", "a", () => fs.chmodSync(at("a"), 0o755));
      assert.equal(watcher.complete(), true);
      await told("a later change in it", "a/one.md", () => put("a/one.md"));
    }
  } finally {
    fs.chmodSync(at("a"), 0o755);
  }
}));

test("the watched folder itself is shut, and removed", { skip: !shutable && "rights don't hold here" }, () => watched(async ({ at, put, told }) => {
  try {
    fs.chmodSync(at("."), 0);
    await pause(150);
  } finally {
    fs.chmodSync(at("."), 0o755);
  }
  await told("a later change", "a/one.md", () => put("a/one.md"));
  fs.rmSync(at("."), { recursive: true });
  fs.writeFileSync(at("."), "");
  await pause(150);
}));

test("a link tells what changes in the folder it points to", { skip: process.platform !== "linux" && "a watcher of a whole tree doesn't follow links" }, () => watched(async ({ at, put, told, watcher }) => {
  fs.mkdirSync(path.join(base, "outside"));
  await told("the link", "link", () => fs.symlinkSync(path.join(base, "outside"), at("link")));
  await told("a file behind it", "link", () => fs.writeFileSync(path.join(base, "outside/one.md"), ""));
  await told("a link to nowhere", "lost", () => fs.symlinkSync(path.join(base, "nowhere"), at("lost")));
  await told("a change beside it", "a/one.md", () => put("a/one.md"));
  assert.equal(watcher.complete(), true);
}));

test("nothing is told after it is closed, and a folder that isn't there can't be watched", () => watched(async ({ put, watcher }) => {
  let told = 0;
  const other = watchFolder(path.join(base, String(n)), () => { told += 1; });
  other.close();
  put("a/one.md");
  await pause(200);
  assert.deepEqual([told, watcher.complete()], [0, true]);
  assert.throws(() => watchFolder(path.join(base, "none"), () => {}));
}));
