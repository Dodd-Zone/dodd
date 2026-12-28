// node packages/core-lib/src/file-memory.selftest.mjs
// What was made of a file is used again only while the file is the same. An old answer would show the owner something that
// isn't so, so each rule that prevents one has a case here that fails without the rule. Throwaway folder only.
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { folderMemory, SETTLED_MS } from "./file-memory.mjs";
import { listPresence } from "./presence.mjs";
import { check, pass, total } from "./selftest-check.mjs";

const dir = fs.mkdtempSync(path.join(tmpdir(), "dodd-file-memory-"));
const settle = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SETTLED_MS + 200);
const realNow = Date.now;
try {
  const file = path.join(dir, "a.json"), other = path.join(dir, "b.json");
  let made = 0;
  const make = (f) => { made += 1; return JSON.parse(fs.readFileSync(f, "utf8")); };
  /** One reader, as one call of a store has it: what it answers for each file, and how many files were opened. */
  const ask = (...files) => {
    made = 0;
    const known = folderMemory("test", dir), answers = files.map((f) => known.read(f, make));
    known.done();
    return { answers, made };
  };

  fs.writeFileSync(file, '{"n":1}');
  ask(file);
  check("a file written a moment ago is read again: a second save can leave its dates as they are", ask(file).made === 1);
  settle();
  ask(file);
  check("a file that stays the same is read once", ask(file).made === 0);
  check("another kind of answer from the same file is not mixed up with it", folderMemory("test-other", dir).read(file, () => "other") === "other");

  const before = fs.statSync(file);
  fs.writeFileSync(file, '{"n":2}');
  fs.utimesSync(file, before.atime, before.mtime);
  check("a change that keeps the size and the modification date is seen", ask(file).answers[0].n === 2);

  fs.writeFileSync(other, '{"n":3}');
  settle();
  ask(file, other);
  fs.renameSync(other, file);
  check("a file put in place of another is seen", ask(file).answers[0].n === 3);

  fs.writeFileSync(file, "{");
  settle();
  let threw = 0;
  for (let i = 0; i < 2; i += 1) try { ask(file); } catch { threw += made; }
  check("a file that can't be used is tried again each time, and its error reaches the caller", threw === 2, threw);

  fs.writeFileSync(file, '{"n":4}');
  settle();
  ask(file);
  ask();
  check("a file nobody asked for is forgotten", ask(file).made === 1);

  ask(file);
  Date.now = () => realNow() - 3_600_000;
  check("after the clock was set back nothing kept is used", ask(file).made === 1);
  Date.now = realNow;

  // A folder of its own for each roadmap: one that is deleted or renamed leaves nothing behind.
  const folders = ["one", "two", "three"].map((name) => path.join(dir, name)), held = () => [...globalThis[Symbol.for("dodd.file-memory")].kinds.get("folders").keys()];
  const visit = (folder) => { const known = folderMemory("folders", folder); for (const name of fs.readdirSync(folder)) known.read(path.join(folder, name), (f) => fs.readFileSync(f, "utf8")); known.done(); };
  for (const folder of folders) { fs.mkdirSync(folder); if (folder !== folders[2]) fs.writeFileSync(path.join(folder, "a.yaml"), "a"); }
  settle();
  folders.slice(0, 2).forEach(visit);
  fs.rmSync(folders[0], { recursive: true });
  visit(folders[2]);
  check("a folder that is gone is forgotten, and an empty one never kept", JSON.stringify(held()) === JSON.stringify([folders[1]]));

  // The presence feed is the one that is read most.
  const state = path.join(dir, "state"), record = path.join(state, "presence", "session-one.json");
  const put = (doing) => { fs.mkdirSync(path.dirname(record), { recursive: true }); fs.writeFileSync(record, JSON.stringify({ session: "session-one", lastSeen: new Date().toISOString(), lastEvent: "tool", note: { doing } })); };
  const rows = (options) => listPresence(state, { ...options, memory: folderMemory });
  put("first");
  settle();
  rows()[0].note.doing = "changed by a caller";
  check("presence: a caller that changes its row changes nobody else's", rows()[0].note.doing === "first");
  put("later");
  check("presence: a new record is seen at once", rows()[0].note.doing === "later");
  settle();
  rows();
  check("presence: the state follows the clock, not the file", rows({ now: Date.now() + 3 * 3_600_000, includeStale: true })[0].state === "stale");
  fs.rmSync(record);
  check("presence: a session whose record is gone is not listed", rows().length === 0);
} finally {
  Date.now = realNow;
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${pass}/${total} file memory checks passed`);
process.exit(pass === total ? 0 : 1);
