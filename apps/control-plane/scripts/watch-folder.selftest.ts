// Self-test: watching a folder with everything under it (lib/watch-folder.ts), over real folders.
//   - a folder that becomes a file, a file that becomes a folder, a folder that is shut: no error that nobody can catch, and what changes
//     there later is still told;
//   - a folder that was removed and made again, or replaced, is watched again;
//   - while a folder is shut the watcher says that it doesn't see everything, and when it is open again that it does.
// Nothing here catches an uncaught error: one ends the test.
// Run: node --import tsx scripts/watch-folder.selftest.ts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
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

test("what came and went before anything was heard is told: a page may have read it in between", () => watched(async ({ at, put, told }) => {
  await told("a file", "a/gone.md", () => { put("a/gone.md"); fs.rmSync(at("a/gone.md")); });
  await told("a folder", "gone", () => { put("gone/one.md"); fs.rmSync(at("gone"), { recursive: true }); });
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

test("many folders deleted at once don't have every path gone through for each of them", { skip: process.platform !== "linux" && "the system watches the tree there" }, () => watched(async ({ at, put, told, watcher }) => {
  for (let i = 0; i < 600; i++) put(`many/m${i}/s/one.md`);
  await told("made", "a/one.md", () => put("a/one.md"));
  await pause(300);
  const startsWith = String.prototype.startsWith;
  let asked = 0;
  String.prototype.startsWith = function (this: string, ...args: [string, number?]) { asked += 1; return startsWith.apply(this, args); };
  try {
    await told("deleted", "many", () => fs.rmSync(at("many"), { recursive: true }));
  } finally {
    String.prototype.startsWith = startsWith;
  }
  assert.ok(asked < 100_000, `${asked} paths compared for 1200 folders`);
  await told("made again", "many/m1/s/one.md", () => put("many/m1/s/one.md"));
  await told("a later change in it", "many/m1/s/one.md", () => put("many/m1/s/one.md"));
  assert.equal(watcher.complete(), true);
}));

/** Watches a folder while more is changed in one go than the system keeps. `lost`: how often everything was watched anew; `whole`: what complete() said before that. */
async function storm(act: (o: { at: (rel: string) => string; put: (rel: string) => void }) => void, watchers = 1) {
  const root = path.join(base, String(n += 1)), at = (rel: string) => path.join(root, rel), seen: string[] = [], whole: boolean[] = [];
  const put = (rel: string) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), String(Math.random())); };
  put("a/one.md");
  let lost = 0;
  const all = Array.from({ length: watchers }, () => watchFolder(root, (_type, file) => {
    if (file === null) lost += 1;
    else { seen.push(file); if (!lost) whole.push(all[0]!.complete()); }
  }));
  await pause(150);
  act({ at, put });
  for (let i = 0, before = -1; i < 100 && (before !== seen.length || !seen.length); i++) { before = seen.length; await pause(200); }
  const now = { lost, whole: whole.at(-1), after: all[0]!.complete() };
  seen.length = 0;
  put("last/one.md");
  for (let i = 0; i < 40 && !seen.includes(path.normalize("last/one.md")); i++) await pause(50);
  for (const watcher of all) watcher.close();
  fs.rmSync(root, { recursive: true });
  return { ...now, later: seen.includes(path.normalize("last/one.md")) };
}
const most = process.platform === "linux" ? Number(fs.readFileSync("/proc/sys/fs/inotify/max_queued_events", "utf8")) : 0;
const linux = { skip: !most && "the system watches the tree there" };

test("more changes than the system keeps: a folder among those that are lost is watched, and until then nothing says that all is", linux, async () => {
  // A new file is two changes, and all of this is one go: nothing is heard before the end of it.
  assert.deepEqual(await storm(({ put }) => { for (let i = 0; i <= most / 2; i++) put(`a/n${i}.md`); put("last/one.md"); }), { lost: 1, whole: false, after: true, later: true });
});

test("they are counted too where the folder they are in was watched anew first", linux, async () => {
  assert.deepEqual(await storm(({ at, put }) => { fs.chmodSync(at("a"), 0o700); for (let i = 0; i <= most / 2; i++) put(`a/n${i}.md`); put("last/one.md"); }), { lost: 1, whole: false, after: true, later: true });
});

test("a change that several watchers tell of counts once", linux, async () => {
  assert.deepEqual(await storm(({ put }) => { for (let i = 0; i < most / 8; i++) put(`a/n${i}.md`); }, 5), { lost: 0, whole: true, after: true, later: true });
});

test("the watched folder itself can't be watched any more: that is said, not thrown where nobody can catch it", () => {
  const root = path.join(base, String(n += 1)), watch = fs.watch, platform = Object.getOwnPropertyDescriptor(process, "platform")!, problems: string[] = [];
  let hear: ((type: string, name: string | null) => void) | undefined;
  fs.mkdirSync(root);
  Object.defineProperty(process, "platform", { ...platform, value: "linux" }); // the way that watches each folder
  fs.watch = ((_dir: string, _options: object, listener: typeof hear) => {
    if (hear) throw Object.assign(new Error("no more watchers"), { code: "ENOSPC" });
    hear = listener;
    return Object.assign(new EventEmitter(), { close() {} });
  }) as unknown as typeof fs.watch;
  try {
    const watcher = watchFolder(root, () => {}, (err) => problems.push(err.message));
    hear!("rename", null); // a change of the folder itself
    assert.deepEqual([watcher.complete(), problems], [false, ["no more watchers"]]);
    watcher.close();
  } finally {
    fs.watch = watch;
    Object.defineProperty(process, "platform", platform);
  }
});

test("nothing is told after it is closed, and a folder that isn't there can't be watched", () => watched(async ({ put, watcher }) => {
  let told = 0;
  const other = watchFolder(path.join(base, String(n)), () => { told += 1; });
  other.close();
  put("a/one.md");
  await pause(200);
  assert.deepEqual([told, watcher.complete()], [0, true]);
  assert.throws(() => watchFolder(path.join(base, "none"), () => {}));
}));
