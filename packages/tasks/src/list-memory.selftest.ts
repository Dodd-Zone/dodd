// list() keeps what it parsed of an unchanged file. A stale list could overwrite the owner's text, so each rule
// that keeps it honest has a case here that fails without the rule. Throwaway folders only.
//
//   pnpm --filter @dodd/tasks selftest

import { execFileSync } from "node:child_process";
import fs, { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync, type BigIntStats } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect, isDeepStrictEqual } from "node:util";
import { answerPreconditionOf, askDecision, claimAnswer, getDecision, listDecisions, taskResolver } from "./decisions.ts";
import { DEFAULT_SETTINGS, saveTaskSettings } from "./settings.ts";
import { openTaskStore, TaskConflictError, TaskNotFoundError } from "./store.ts";
import { check, pass, total } from "../../core-lib/src/selftest-check.mjs";

// What the store sees of the disk and the clock can be changed here, to make the rare cases happen every time.
const realRead = fs.readFileSync;
const realStat = fs.statSync;
const realNow = Date.now;
// The types call these read-only; syncBuiltinESMExports() hands what is set here to the store's own imports.
const disk = fs as { readFileSync: typeof fs.readFileSync; statSync: typeof fs.statSync };
/** Task files read since the last call of readsOf(). */
let reads: string[] = [];
/** A path whose next read fails, as while another program holds the file. */
let busyOnce: string | undefined;
/** A path that no read gets through to until this is cleared. */
let held: string | undefined;
/** Runs right after the next read of a path: something replaces the file while it is being read. */
let afterRead: { path: string; run: () => void } | undefined;
/** Paths whose dates, size and file number stay as told, whatever happens to them. */
const frozen = new Map<string, BigIntStats>();
let clockSkew = 0;

disk.readFileSync = ((path: string, ...rest: unknown[]) => {
  if (path === busyOnce || path === held) {
    busyOnce = undefined;
    throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
  }
  const out = (realRead as (...a: unknown[]) => unknown)(path, ...rest);
  if (String(path).endsWith(".md")) reads.push(String(path));
  if (path === afterRead?.path) {
    const { run } = afterRead;
    afterRead = undefined;
    run();
  }
  return out;
}) as typeof fs.readFileSync;
disk.statSync = ((path: string, options?: { bigint?: boolean }) =>
  (options?.bigint && frozen.get(path)) || (realStat as (...a: unknown[]) => unknown)(path, options)) as typeof fs.statSync;
syncBuiltinESMExports();
Date.now = () => realNow() + clockSkew;

const readsOf = <T>(run: () => T): [T, number] => {
  reads = [];
  return [run(), reads.length];
};

const stampNow = (path: string): BigIntStats => {
  const s = realStat(path, { bigint: true });
  const { mtimeNs, ctimeNs, mtimeMs, ctimeMs, size, ino, dev } = s;
  return { mtimeNs, ctimeNs, mtimeMs, ctimeMs, size, ino, dev } as BigIntStats;
};
/** From now on the file looks unchanged to stat, so memory holds the old version and believes it. */
const freeze = (path: string) => void frozen.set(path, stampNow(path));

const sleep = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const roots: string[] = [];

/** A task file. Titles of the same length give files of the same size. */
const taskText = (title: string, fields: Record<string, string> = {}, body = "Notes.\n") => {
  const all = { id: "T-0001", title, status: "todo", owner: "me", created: "2026-12-01T00:00:00.000Z", updated: "2026-12-01T00:00:00.000Z", ...fields };
  return `---\n${Object.entries(all).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n\n${body}`;
};

/** A workspace of its own with one task file. */
function workspace(text = taskText("Alpha")) {
  const root = mkdtempSync(join(tmpdir(), "dodd-list-memory-"));
  roots.push(root);
  const contentDir = join(root, "content");
  const stateDir = join(root, ".dodd");
  mkdirSync(join(contentDir, "tasks"), { recursive: true });
  const file = join(contentDir, "tasks", "T-0001-task.md");
  writeFileSync(file, text);
  // A new store on every call, as the dashboard and the MCP server do.
  const open = (scopedReads = false) => openTaskStore({ contentDir, stateDir, scopedReads });
  return { contentDir, stateDir, file, open, list: () => open().list(), title: () => open().list()[0]?.title };
}

const WEB = { ...DEFAULT_SETTINGS, projects: [{ key: "WEB", name: "Web" }] };
const PARKED = { ...DEFAULT_SETTINGS, statuses: [...DEFAULT_SETTINGS.statuses, { id: "parked", label: "Parked", category: "waiting" as const }] };
const OLD = new Date("2026-01-01T00:00:00.000Z");

try {
  // Every file is made first, so one wait is enough for all of them to be old enough to keep.
  const used = workspace();
  const future = workspace();
  utimesSync(future.file, new Date(realNow() + 3_600_000), new Date(realNow() + 3_600_000));
  const applied = workspace(taskText("Alpha", { priority: "p1" }));
  const edited = workspace();
  const putInPlace = workspace();
  utimesSync(putInPlace.file, OLD, OLD);
  const dateSetBack = workspace();
  utimesSync(dateSetBack.file, OLD, OLD);
  const fields = (["mtimeNs", "ctimeNs", "size", "ino", "dev"] as const).map((field) => ({ field, ws: workspace() }));
  const coarse = workspace();
  const clockBack = workspace();
  const whileRead = workspace();
  const otherProcess = workspace();
  const copies = workspace(taskText("Alpha", { labels: "[a, b]", sessions: "[s1]", links: "[l1]", worker: "{session: s1, harness: h1}", custom: "{list: [1]}" }));
  const conflict = workspace();
  const byKey = workspace(taskText("Alpha", { key: "WEB-1", project: "WEB" }));
  saveTaskSettings(byKey.contentDir, WEB);
  const nextKey = workspace(taskText("Alpha", { key: "WEB-1", project: "WEB" }));
  saveTaskSettings(nextKey.contentDir, WEB);
  const moved = workspace();
  saveTaskSettings(moved.contentDir, PARKED);
  const broken = workspace("---\nid: T-0001\ntitle: Alpha\n");
  const busy = workspace();
  const asked = workspace(taskText("Alpha", { key: "WEB-1", project: "WEB" }));
  saveTaskSettings(asked.contentDir, WEB);
  const odd = ["x: !!merge <<", "x: !!binary aGVsbG8="].map((line) => workspace(taskText("Alpha").replace("status: todo", `status: todo\n${line}`)));
  const scoped = workspace();
  const scopedFirst = workspace();
  const gone = workspace();
  // Four tasks with a key each, for the look-up by key.
  const keyed = () => {
    const ws = workspace(taskText("Alpha", { key: "WEB-1", project: "WEB" }));
    const file = (n: number) => (n === 1 ? ws.file : join(ws.contentDir, "tasks", `T-000${n}-task.md`));
    const text = (n: number, key: string, title = "Alpha") => taskText(title, { id: `T-000${n}`, key, project: "WEB" });
    for (const n of [2, 3, 4]) writeFileSync(file(n), text(n, `WEB-${n}`));
    return { ...ws, file, text, get: (key: string, scopedReads = false) => ws.open(scopedReads).get(key)?.id };
  };
  const [lookUp, lookGone, lookHeld, lookTwins, lookScoped, lookOther] = Array.from({ length: 6 }, keyed);
  const big = workspace();
  for (let n = 2; n <= 430; n += 1) {
    const id = `T-${String(n).padStart(4, "0")}`;
    const body = `## Goal\n\n${"A line of notes about this task, long enough to look like a real one.\n".repeat(20)}\n- [ ] one\n- [x] two\n`;
    writeFileSync(join(big.contentDir, "tasks", `${id}-task.md`), taskText(`Task ${n}`, { id, priority: "p2", labels: "[a, b]", sessions: "[s1, s2]" }, body));
  }
  sleep(2100);

  // Memory is used at all, and across stores.
  {
    const [first, a] = readsOf(used.list);
    const [second, b] = readsOf(used.list);
    check("an unchanged file is read once, and the next store gets the same task without reading it", a === 1 && b === 0 && isDeepStrictEqual(first, second), `${a} then ${b}`);
    writeFileSync(used.file, taskText("Bravo"));
    const [, c] = readsOf(used.list);
    const [, d] = readsOf(used.list);
    check("a file changed less than 2 seconds ago is not kept", c === 1 && d === 1, `${c} then ${d}`);
    const [, e] = readsOf(future.list);
    const [, f] = readsOf(future.list);
    check("a file dated in the future, as after the clock went back, is not kept", e === 1 && f === 1, `${e} then ${f}`);
  }
  {
    const [before] = readsOf(applied.list);
    saveTaskSettings(applied.contentDir, {
      ...DEFAULT_SETTINGS,
      // "todo" becomes a waiting status; the settings need another open one then.
      statuses: [...DEFAULT_SETTINGS.statuses.map((s) => (s.id === "todo" ? { ...s, category: "waiting" as const } : s)), { id: "later", label: "Later", category: "open" as const }],
      priorities: [...DEFAULT_SETTINGS.priorities].reverse(),
    });
    const [after, n] = readsOf(applied.list);
    check("new settings count at once for a task that is not read again",
      n === 0 && before[0].category === "open" && after[0].category === "waiting" && before[0].priority_rank === 0 && after[0].priority_rank === 2,
      `${n} reads, ${after[0].category} ${after[0].priority_rank}`);
  }

  // Check 1: an edit from outside shows in the next list().
  {
    edited.list();
    writeFileSync(edited.file, taskText("Bravo"));
    check("check 1: other text of the same length shows", edited.title() === "Bravo", edited.title());

    putInPlace.list();
    const before = stampNow(putInPlace.file);
    const next = `${putInPlace.file}.new`;
    writeFileSync(next, taskText("Bravo"));
    utimesSync(next, OLD, OLD);
    renameSync(next, putInPlace.file);
    const after = stampNow(putInPlace.file);
    check("check 1: a file put in place with the old date and size shows",
      before.mtimeNs === after.mtimeNs && before.size === after.size && putInPlace.title() === "Bravo", putInPlace.title());

    dateSetBack.list();
    const was = stampNow(dateSetBack.file);
    writeFileSync(dateSetBack.file, taskText("Bravo"));
    utimesSync(dateSetBack.file, OLD, OLD);
    const is = stampNow(dateSetBack.file);
    check("check 1: the same file rewritten with its date set back shows",
      was.mtimeNs === is.mtimeNs && was.size === is.size && was.ino === is.ino && dateSetBack.title() === "Bravo", dateSetBack.title());
  }
  for (const { field, ws } of fields) {
    ws.list();
    freeze(ws.file);
    writeFileSync(ws.file, taskText("Bravo"));
    const kept = ws.title();
    const stamp = frozen.get(ws.file)!;
    frozen.set(ws.file, { ...stamp, [field]: stamp[field] + 1n } as BigIntStats);
    check(`check 1: another ${field} alone reads the file again`, kept === "Alpha" && ws.title() === "Bravo", `${kept} then ${ws.title()}`);
    frozen.delete(ws.file);
  }
  {
    // Whole-second dates: both saves carry the same stamp.
    writeFileSync(coarse.file, taskText("Alpha"));
    const second = Math.floor(realNow() / 1000) * 1000;
    frozen.set(coarse.file, { ...stampNow(coarse.file), mtimeMs: BigInt(second), ctimeMs: BigInt(second), mtimeNs: BigInt(second) * 1_000_000n, ctimeNs: BigInt(second) * 1_000_000n } as BigIntStats);
    const first = coarse.title();
    writeFileSync(coarse.file, taskText("Bravo"));
    check("check 1: two edits within one second on whole-second dates both show", first === "Alpha" && coarse.title() === "Bravo", `${first} then ${coarse.title()}`);
    frozen.delete(coarse.file);

    clockBack.list();
    freeze(clockBack.file);
    writeFileSync(clockBack.file, taskText("Bravo"));
    clockSkew = -3_600_000;
    check("check 1: after the clock went back, nothing kept from before is used", clockBack.title() === "Bravo", clockBack.title());
    clockSkew = 0;
    frozen.delete(clockBack.file);

    // A file server whose clock is behind: a file just written looks old, so only the order of stat and read helps.
    clockSkew = 60_000;
    afterRead = { path: whileRead.file, run: () => writeFileSync(whileRead.file, taskText("Bravo")) };
    const during = whileRead.title();
    check("check 1: a file replaced while it was read shows the next time", during === "Alpha" && whileRead.title() === "Bravo", `${during} then ${whileRead.title()}`);
    clockSkew = 0;
  }

  // Check 2: a second process writes, the first sees it.
  {
    otherProcess.list();
    const code = `const [store, contentDir, stateDir] = process.argv.slice(1);
      const { openTaskStore } = await import(store);
      openTaskStore({ contentDir, stateDir }).update("T-0001", { title: "Bravo" });`;
    execFileSync(process.execPath, ["--import", import.meta.resolve("tsx"), "--input-type=module", "-e", code, new URL("./store.ts", import.meta.url).href, otherProcess.contentDir, otherProcess.stateDir]);
    check("check 2: what a second process wrote shows", otherProcess.title() === "Bravo", otherProcess.title());
  }

  // Check 3: a caller can change what it got without changing what the next one gets.
  {
    const first = copies.list()[0];
    const original = structuredClone(first);
    const spoil = (t: typeof first) => {
      t.title = "spoiled";
      t.body = "spoiled";
      t.labels!.push("spoiled");
      t.sessions!.push("spoiled");
      t.links!.push("spoiled");
      t.worker!.harness = "spoiled";
      (t.extra.custom as { list: unknown[] }).list.push("spoiled");
      t.extra.added = "spoiled";
    };
    spoil(first);
    const [second, n] = readsOf(() => copies.list()[0]);
    check("check 3: changing a task that was just read changes nothing for the next caller", n === 0 && isDeepStrictEqual(second, original), JSON.stringify(second));
    spoil(second);
    const third = copies.list()[0];
    check("check 3: nor does changing one that came from memory", isDeepStrictEqual(third, original), JSON.stringify(third));
  }

  // Check 4: whatever writes reads the disk, also while memory holds an old version.
  {
    const seen = conflict.list()[0].updated;
    freeze(conflict.file);
    const theirs = taskText("Bravo", { updated: "2026-12-02T00:00:00.000Z" }, "The owner's new text.\n");
    writeFileSync(conflict.file, theirs);
    const stale = conflict.list()[0];
    let error: unknown;
    try { conflict.open().update("T-0001", { body: "An agent's text.\n" }, seen); } catch (e) { error = e; }
    check("check 4: if_updated refuses a stale edit although memory holds the old version",
      stale.updated === seen && error instanceof TaskConflictError && realRead(conflict.file, "utf8") === theirs, String(error));

    byKey.list();
    freeze(byKey.file);
    writeFileSync(byKey.file, taskText("Alpha", { key: "WEB-7", project: "WEB" }));
    let missing: unknown;
    try { byKey.open().update("WEB-1", { title: "Bravo" }); } catch (e) { missing = e; }
    check("check 4: a write by key finds the task by what is on disk", byKey.list()[0].key === "WEB-1" && missing instanceof TaskNotFoundError, String(missing));
    check("check 4: trash returns what is on disk", byKey.open().trash("T-0001").key === "WEB-7");

    nextKey.list();
    freeze(nextKey.file);
    writeFileSync(nextKey.file, taskText("Alpha", { key: "WEB-7", project: "WEB" }));
    const created = nextKey.open().create({ title: "Second", project: "WEB" });
    check("check 4: a new key is counted from what is on disk", created.key === "WEB-8", created.key);

    moved.list();
    freeze(moved.file);
    writeFileSync(moved.file, taskText("Alpha", { status: "parked" }));
    const saved = moved.open().saveSettings(DEFAULT_SETTINGS);
    check("check 4: saving the settings moves tasks by what is on disk",
      saved.moved === 1 && /^status: todo$/m.test(readFileSync(moved.file, "utf8")), `${saved.moved} moved`);
  }

  // Check 5: a broken file is shown as broken, and is fine again after the repair.
  {
    const [first, a] = readsOf(() => broken.list()[0]);
    const [, b] = readsOf(broken.list);
    check("check 5: a broken file is shown as broken and is read every time", !!first.broken && a === 1 && b === 1, `${a} then ${b}`);
    writeFileSync(broken.file, taskText("Alpha"));
    check("check 5: it is fine after the repair", broken.title() === "Alpha" && !broken.list()[0].broken, broken.title());
    writeFileSync(broken.file, "---\nid: T-0001\ntitle: Alpha\n");
    check("check 5: and broken again when it breaks again", !!broken.list()[0].broken);

    busyOnce = busy.file;
    const held = busy.list()[0];
    const free = busy.list()[0];
    check("check 5: a file another program held for a moment is fine again, though nothing about it changed",
      !!held.broken && !free.broken && free.title === "Alpha", `${held.broken} then ${free.broken}`);
  }

  // A question is tied to its task for good, so "there is no such task" must come from the disk.
  {
    const ask = (resolve: boolean) => askDecision(asked.stateDir, { question: "Ship it?", options: ["yes", "no"], asked_by: { kind: "task", ref: "WEB-1" } },
      resolve ? { resolveTask: taskResolver(asked.open()) } : {});
    const refused = (run: () => unknown) => { try { run(); return false; } catch (e) { return String(e).includes("can't tell which task WEB-1 is"); } };
    const older = ask(false); // as saved before questions kept their task's id
    asked.list();
    held = asked.file;
    const shown = asked.title();
    const noAsk = refused(() => ask(true));
    check("a question about a task whose file is held is refused, not saved without its task",
      shown === "Alpha" && noAsk && listDecisions(asked.stateDir).length === 1, `${shown}, refused ${noAsk}, ${listDecisions(asked.stateDir).length} saved`);
    const answer = () => claimAnswer(asked.stateDir, older.id, { choice: "yes", requestId: "held-file-0001", expected: answerPreconditionOf(getDecision(asked.stateDir, older.id)!) }, { resolveTask: taskResolver(asked.open()) });
    const noAnswer = refused(answer);
    check("an answer to it is refused too, and nothing is saved", noAnswer && !getDecision(asked.stateDir, older.id)?.answer, `refused ${noAnswer}`);
    held = undefined;
    check("both work once the file is free", ask(true).task_id === "T-0001" && !refused(answer) && getDecision(asked.stateDir, older.id)?.answer?.task_id === "T-0001");
  }

  // What can't be copied faithfully is not kept, and does not make a readable task look broken. Compared as text:
  // every parse makes a merge symbol of its own.
  for (const ws of odd) {
    const fromDisk = ws.open().listFromDisk()[0];
    const [first] = readsOf(ws.list);
    const [second, n] = readsOf(ws.list);
    const line = realRead(ws.file, "utf8").split("\n").find((l) => l.startsWith("x:"));
    check(`a task with "${line}" is the same as on disk, and read every time`,
      !fromDisk.broken && n === 1 && inspect(first[0]) === inspect(fromDisk) && inspect(second[0]) === inspect(fromDisk), `${n} reads, ${second[0].broken ?? "not broken"}`);
  }

  // A scoped read neither uses the memory nor fills it.
  {
    scoped.list();
    freeze(scoped.file);
    writeFileSync(scoped.file, taskText("Bravo"));
    const granted = scoped.open(true).list()[0].title;
    check("a scoped read reads the disk", scoped.title() === "Alpha" && granted === "Bravo", granted);
    scopedFirst.open(true).list();
    const [, n] = readsOf(scopedFirst.list);
    check("a scoped read keeps nothing", n === 1, `${n} reads`);
  }

  // A file that is gone leaves the memory.
  {
    gone.list();
    freeze(gone.file);
    const aside = `${gone.file}.aside`;
    renameSync(gone.file, aside);
    const without = gone.list().length;
    writeFileSync(aside, taskText("Bravo"));
    renameSync(aside, gone.file);
    check("a file that was gone is read again when it is back", without === 0 && gone.title() === "Bravo", `${without}, ${gone.title()}`);
  }

  // A look-up by key opens the file it finds, and all of them only when that one has another key or none was found.
  {
    const { file, text, get } = lookUp;
    const [cold, a] = readsOf(() => lookUp.open().idOf("WEB-3"));
    const [warm, b] = readsOf(() => lookUp.open().idOf("web-3"));
    const [got, c] = readsOf(() => get("WEB-3"));
    check("by key: the first look-up reads each file once, the next one only the file it finds",
      cold === "T-0003" && warm === "T-0003" && got === "T-0003" && a === 4 && b === 1 && c === 2, `${a}, then ${b}, get ${c}`);
    const [none, d] = readsOf(() => lookUp.open().idOf("WEB-99"));
    check("by key: before it says that there is no such task, it reads every file", none === "WEB-99" && d === 4, `${none}, ${d} reads`);

    writeFileSync(file(3), text(3, "WEB-8"));
    check("by key: a key changed by hand a moment ago is found, the old one no more", get("WEB-8") === "T-0003" && get("WEB-3") === undefined, `${get("WEB-8")} ${get("WEB-3")}`);
    writeFileSync(file(3), text(3, "WEB-9"));
    check("by key: also when it is changed again at once", get("WEB-9") === "T-0003" && get("WEB-8") === undefined);

    // A change that the file's dates don't show.
    lookUp.list();
    freeze(file(4));
    writeFileSync(file(4), text(4, "WEB-7"));
    const listed = lookUp.list().find((t) => t.id === "T-0004")?.key;
    check("by key: a new key is found although the remembered list still has the old one", listed === "WEB-4" && get("WEB-7") === "T-0004" && get("WEB-4") === undefined, `${listed}, ${get("WEB-7")}, ${get("WEB-4")}`);
  }
  {
    const { file, text, get } = lookGone;
    lookGone.list();
    rmSync(file(2));
    check("by key: a deleted task is not found, the others are", get("WEB-2") === undefined && get("WEB-3") === "T-0003");
    // Deleted between the look at the list and the read: the list reads file 1, which has changed, and file 3 goes then.
    writeFileSync(file(1), text(1, "WEB-1", "Bravo"));
    afterRead = { path: file(1), run: () => rmSync(file(3)) };
    check("by key: one deleted during the look-up is not found either, and nothing breaks", get("WEB-3") === undefined && afterRead === undefined);
  }
  {
    const { file, get } = lookHeld;
    lookHeld.list();
    busyOnce = file(2);
    const [found] = readsOf(() => lookHeld.open().idOf("WEB-2"));
    check("by key: a file held for one moment is found by the second read", found === "T-0002" && busyOnce === undefined, found);
    held = file(2);
    const during = get("WEB-2");
    held = undefined;
    check("by key: one that stays held is not found, as on disk, and is found once it is free", during === undefined && get("WEB-2") === "T-0002", `${during}`);
  }
  {
    const { file, text } = lookTwins;
    writeFileSync(file(4), text(4, "WEB-2"));
    lookTwins.list();
    const onDisk = () => lookTwins.open().listFromDisk().filter((t) => t.key === "WEB-2").map((t) => t.id);
    const both = onDisk();
    check("by key: of two tasks with one key it is the same one as on disk", both.length === 2 && lookTwins.open().idOf("WEB-2") === both[0], `${both}`);
    const first = Number(both[0].slice(-1));
    freeze(file(first));
    writeFileSync(file(first), text(first, "WEB-6"));
    check("by key: when that one has another key by now, it is the second", lookTwins.open().idOf("WEB-2") === both[1], lookTwins.open().idOf("WEB-2"));
  }
  {
    const { file, text, get } = lookScoped;
    lookScoped.list();
    freeze(file(2));
    writeFileSync(file(2), text(2, "WEB-7"));
    const [scopedOld, n] = readsOf(() => lookScoped.open(true).idOf("WEB-2"));
    check("by key: a scoped read asks the disk, not what is remembered", scopedOld === "WEB-2" && n === 4 && get("WEB-7", true) === "T-0002", `${scopedOld}, ${n} reads`);
  }
  {
    const code = `const [store, contentDir, stateDir, file, text] = process.argv.slice(1);
      const { openTaskStore } = await import(store);
      (await import("node:fs")).writeFileSync(file, text);
      console.log(openTaskStore({ contentDir, stateDir }).create({ title: "Made elsewhere", project: "WEB" }).key);`;
    saveTaskSettings(lookOther.contentDir, WEB);
    lookOther.list();
    const key = execFileSync(process.execPath, ["--import", import.meta.resolve("tsx"), "--input-type=module", "-e", code, new URL("./store.ts", import.meta.url).href,
      lookOther.contentDir, lookOther.stateDir, lookOther.file(2), lookOther.text(2, "WEB-20")], { encoding: "utf8" }).trim();
    check("by key: what a second process made or changed is found, its old key is not",
      key === "WEB-21" && lookOther.get(key) === "T-0005" && lookOther.get("WEB-20") === "T-0002" && lookOther.get("WEB-2") === undefined, key);
  }

  // Check 6: 430 tasks, on the real disk functions.
  {
    disk.readFileSync = realRead;
    disk.statSync = realStat;
    syncBuiltinESMExports();
    const timed = () => {
      const from = performance.now();
      const n = big.list().length;
      return { n, ms: performance.now() - from };
    };
    const first = timed();
    const second = [timed(), timed(), timed()].reduce((a, b) => (b.ms < a.ms ? b : a));
    check(`check 6: with ${first.n} tasks the second list() takes under a quarter of the first (${first.ms.toFixed(0)} ms, then ${second.ms.toFixed(0)} ms)`,
      first.n === 430 && second.n === 430 && second.ms < first.ms / 4);
  }
} finally {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
}

console.log(`\n${pass}/${total} list memory checks passed`);
process.exit(pass === total ? 0 : 1);
