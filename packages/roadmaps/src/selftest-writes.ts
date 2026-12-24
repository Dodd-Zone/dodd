// Part of selftest.ts: what a write keeps of a file, what it refuses, and writes by several processes at once.
// The same file is also the program those other processes run (`child` below).
import assert from "node:assert/strict";
import { spawn, type ChildProcessByStdio } from "node:child_process";
import fs, { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { localDate } from "@dodd/core-lib/local-date";
import { openTaskStore } from "@dodd/tasks";
import { parseDocument } from "yaml";
import { auditRoadmaps, getRoadmap, listRoadmaps, syncRoadmap, updateRoadmapStep } from "./index.ts";

const WRITERS = 6;
const EACH = 8;

interface Workspace {
  contentDir: string;
  stateDir: string;
  /** Writes a file of a roadmap, its path from content/roadmaps/. */
  put: (path: string, text: string | Buffer) => string;
  at: (slug: string) => { contentDir: string; stateDir: string; slug: string };
}

function workspace(root: string): Workspace {
  const contentDir = join(root, "content");
  const stateDir = join(root, ".dodd");
  mkdirSync(join(contentDir, "roadmaps"), { recursive: true });
  return {
    contentDir,
    stateDir,
    put: (path, text) => {
      const file = join(contentDir, "roadmaps", path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
      return file;
    },
    at: (slug) => ({ contentDir, stateDir, slug }),
  };
}

const read = (file: string) => readFileSync(file, "utf8");
/** The file with the stamps of a write taken out: they differ from run to run. */
const unstamped = (text: string) => text.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, "NOW");

/** Comments, quotes, order and unknown fields all stay: after a write only the lines of the change differ. */
function keepsTheFile(ws: Workspace, eol: "\n" | "\r\n", bom: "" | "\uFEFF"): void {
  const written = (text: string) => bom + text.replaceAll("\n", eol);
  const text = `# Who reads this: the owner. Keep the order.
stream: alpha
title: 'Alpha'   # the name on the card
updated: "2026-11-24T10:00:00Z"  # stamped by Dodd
custom_field: {a: 1,   b: [ x , y ]}

phases:
  # The first phase
  - id: "1"
    title: Foundation
    items:
      - step: 1.10   # unquoted, stays so
        title: One
        status: "doing"  # why it is doing
        note: |  # what was seen
          first line
          # not a comment
        weight: 007
      # Two waits for the vendor.
      - step: '1.2'
        title: Two
        note:
        links:
          # the old one
          - https://example.com/a   # merged
          - https://example.com/b
      - { step: "1.3", title: Three, status: todo }  # short form
      - step: "1.4"
        title: Four
        status: todo
        links: [ https://example.com/c ]
  # Nothing below yet.
`;
  const file = ws.put("kept/streams/alpha.yaml", written(text));
  const step = (stepId: string, change: object) => updateRoadmapStep({ ...ws.at("kept"), streamId: "alpha", stepId, ...change });
  let expected = text.replace("2026-11-24T10:00:00Z", "2026-01-01T00:00:00.000Z");
  const then = (what: string, from: string, to: string) => {
    assert.ok(expected.includes(from), `${what}: the test names lines that are there`);
    expected = expected.replace(from, to);
    assert.equal(unstamped(read(file)), unstamped(written(expected)), what);
  };

  step("1.10", { status: "waiting" });
  then("a quoted status keeps its quotes and comment", 'status: "doing"  # why', 'status: "waiting"  # why');
  step("1.10", { note: "Proof: opened it\nand again" });
  then("a block text stays one", "note: |  # what was seen\n          first line\n          # not a comment\n", "note: |-  # what was seen\n          Proof: opened it\n          and again\n");
  step("1.2", { note: "Asked: the vendor" });
  then("an empty value is filled", "        note:\n", '        note: "Asked: the vendor"\n');
  step("1.2", { links: ["https://example.com/b", "https://example.com/d"] });
  then(
    "a list keeps the lines of what stays, and every comment",
    "          - https://example.com/a   # merged\n          - https://example.com/b\n",
    "          - https://example.com/b\n          - https://example.com/d\n          # merged\n",
  );
  step("1.3", { status: "doing", note: "a, b" });
  then("a step written on one line stays on one", "status: todo }  # short form", 'status: doing, note: "a, b" }  # short form');
  step("1.4", { links: ["https://example.com/c", "https://example.com/e"], task: "T-0001" });
  then("a short list stays short, and a new key is one more line", "links: [ https://example.com/c ]\n", "links: [ https://example.com/c, https://example.com/e ]\n        task: T-0001\n");
  step("1.4", { note: "Two\nlines" });
  then("a new text of two lines", "        task: T-0001\n", "        task: T-0001\n        note: |-\n          Two\n          lines\n");
  assert.deepEqual(getRoadmap(ws.contentDir, ws.stateDir, "kept")!.streams[0].phases[0].items.map((i) => [i.effectiveStatus, i.note ?? null]), [
    ["waiting", "Proof: opened it\nand again"], ["todo", "Asked: the vendor"], ["doing", "a, b"], ["todo", "Two\nlines"],
  ]);

  // A stream written in roadmap.yaml itself, and a roadmap written in one file.
  const listed = `# the plan\ntitle: Inline\nstreams:\n  - stream: one   # first\n    title: One\n    phases:\n      - items:\n          - id: a\n            title: A\n            status: todo\n  # - stream: two, later\n`;
  const inline = ws.put("inline/roadmap.yaml", written(listed));
  updateRoadmapStep({ ...ws.at("inline"), streamId: "one", stepId: "a", status: "doing" });
  assert.equal(
    unstamped(read(inline)),
    unstamped(written(listed.replace("status: todo", "status: doing").replace("            status: doing\n", "            status: doing\n    updated: 2026-01-01T00:00:00.000Z\n"))),
    "the stream's stamp is one more line of the stream",
  );
  const single = `title: Single  # one file\n\nphases:\n  - items:\n      - id: a\n        title: A\n        status: todo\n`;
  const one = ws.put("single/roadmap.yaml", written(single));
  updateRoadmapStep({ ...ws.at("single"), streamId: "main", stepId: "a", status: "doing" });
  assert.equal(unstamped(read(one)), unstamped(written(`${single.replace("status: todo", "status: doing")}updated: 2026-01-01T00:00:00.000Z\n`)));

  // A comment behind a value stays on the first line of a longer one, and a text's blank last line is kept.
  const late = ws.put("late/streams/s.yaml", written("stream: s\nphases:\n  - items:\n      - id: a\n        title: A\n        note: old   # why\n"));
  const lateText = (note: string) => written(`stream: s\nphases:\n  - items:\n      - id: a\n        title: A\n        note: ${note}\nupdated: 2026-01-01T00:00:00.000Z\n`);
  updateRoadmapStep({ ...ws.at("late"), streamId: "s", stepId: "a", note: "new\nlines" });
  assert.equal(unstamped(read(late)), unstamped(lateText("|-   # why\n          new\n          lines")));
  writeFileSync(late, written("stream: s\nphases:\n  - items:\n      - id: a\n        title: A\n"));
  updateRoadmapStep({ ...ws.at("late"), streamId: "s", stepId: "a", note: "ends blank\n\n" });
  assert.equal(unstamped(read(late)), unstamped(lateText('"ends blank\\n\\n"')));

  // A sync writes the same way.
  const done = openTaskStore({ contentDir: ws.contentDir, stateDir: ws.stateDir }).create({ title: "Closed", status: "done", owner: "ai" });
  const synced = `stream: s  # kept\nphases:\n  - items:\n      - title: A   # its task closed\n        status:   doing # so\n        task: ${done.id}\n`;
  const sync = ws.put("synced/streams/s.yaml", written(synced));
  assert.deepEqual(syncRoadmap(ws.at("synced")), { updatedCount: 1, remainingDrifts: 0 });
  assert.equal(unstamped(read(sync)), unstamped(written(`${synced.replace("status:   doing", "status:   done")}updated: 2026-01-01T00:00:00.000Z\n`)));
}

/** A change that would reach past its own lines is refused. */
function refusesWhatItCannotKeep(ws: Workspace): void {
  const cases: [string, string, object][] = [
    ["a value another step repeats", "      - { id: a, title: A, status: &s todo }\n      - { id: b, title: B, status: *s }\n", { status: "doing" }],
    ["a list with comments inside it, emptied", "      - id: a\n        title: A\n        links: [ # inside\n          https://example.com/a ]\n", { links: [] }],
  ];
  for (const [why, items, change] of cases) {
    const text = `stream: s\nphases:\n  - items:\n${items}`;
    const file = ws.put("refused/streams/s.yaml", text);
    assert.throws(() => updateRoadmapStep({ ...ws.at("refused"), streamId: "s", stepId: "a", ...change }), /streams\/s\.yaml was not changed: .*Edit it by hand/, why);
    assert.equal(read(file), text, why);
  }
}

/** Damaged, missing and not allowed: nothing is replaced, and the caller is told why. */
function refusesWhatItCannotRead(ws: Workspace): void {
  const good = "stream: a\nphases:\n  - items:\n      - { id: x, title: X, status: todo }\n";
  const update = (slug: string, streamId = "a") => updateRoadmapStep({ ...ws.at(slug), streamId, stepId: "x", status: "doing" });
  const untouched = (file: string, before: Buffer, why: string) => assert.deepEqual(readFileSync(file), before, why);
  const refused = (slug: string, file: string, message: RegExp) => {
    const before = readFileSync(file);
    assert.throws(() => update(slug), message);
    untouched(file, before, String(message));
  };

  refused("damaged", ws.put("damaged/streams/a.yaml", `${good}title: a: b\n`), /Stream not found: a\. Nothing was written\. Not read: streams\/a\.yaml \(.+line 5/);
  refused("list", ws.put("list/streams/a.yaml", "- just\n- a list\n"), /streams\/a\.yaml \(not a mapping\)/);
  refused("latin1", ws.put("latin1/streams/a.yaml", Buffer.concat([Buffer.from(`# caf`), Buffer.from([0xe9]), Buffer.from(`\n${good}`)])), /streams\/a\.yaml was not changed: it is not UTF-8 text/);
  const gone = ws.put("gone/roadmap.yaml", "streams:\n  - file: streams/gone.yaml\n");
  refused("gone", gone, /streams\/gone\.yaml \(File not found\)/);
  assert.equal(existsSync(join(dirname(gone), "streams", "gone.yaml")), false, "a missing file is not made");
  // With nothing else to show, a sync of a roadmap file that can't be read says so.
  const torn = ws.put("torn/roadmap.yaml", "title: [\n");
  assert.throws(() => syncRoadmap(ws.at("torn")), /Nothing was written: Could not parse roadmap\.yaml/);
  assert.equal(read(torn), "title: [\n");

  // Rights are real: not on Windows, where chmod takes no such right away, and not as root, who has them all.
  if (process.platform === "win32" || process.getuid?.() === 0) return;
  const without = (path: string, mode: number, check: () => void) => {
    const was = fs.statSync(path).mode & 0o777;
    chmodSync(path, mode);
    try {
      check();
    } finally {
      chmodSync(path, was);
    }
  };
  const file = ws.put("locked/streams/a.yaml", good);
  const folder = dirname(file);
  const before = readFileSync(file);
  without(file, 0o000, () => {
    assert.throws(() => update("locked"), /streams\/a\.yaml \(File can't be read \(EACCES\)\)/);
    assert.deepEqual(syncRoadmap(ws.at("locked")).skipped?.map((s) => s.reason), ["File can't be read (EACCES)"]);
  });
  without(folder, 0o444, () => {
    assert.throws(() => update("locked"), /Nothing was written: streams\/ can't be read \(EACCES\)/);
    assert.throws(() => syncRoadmap(ws.at("locked")), /streams\/ can't be read \(EACCES\)/);
  });
  without(dirname(folder), 0o444, () => assert.throws(() => update("locked"), /Nothing was written: the roadmap's folder can't be read \(EACCES\)/));
  without(folder, 0o555, () => assert.throws(() => update("locked"), /streams\/a\.yaml was not changed: it can't be written \(EACCES\)/));
  untouched(file, before, "no right, no change");
  assert.deepEqual(readdirSync(folder), ["a.yaml"], "and nothing is left beside it");
  mkdirSync(join(ws.stateDir, "run"), { recursive: true });
  without(join(ws.stateDir, "run"), 0o000, () => assert.throws(() => update("locked"), /Nothing was written: the roadmap write lock can't be taken/));
  untouched(file, before, "no lock, no change");
  assert.equal(update("locked").updated, true);
}

/** With a roadmap file that can't be read, what stands in streams/ may be an old copy: nothing is written. */
function neverTheOldCopy(ws: Workspace): void {
  const closed = openTaskStore({ contentDir: ws.contentDir, stateDir: ws.stateDir }).create({ title: "Closed", status: "done", owner: "ai" });
  const old = `stream: a\nphases:\n  - items:\n      - { id: x, title: X, status: todo, task: ${closed.id} }\n`;
  for (const [slug, root] of [["torn", "streams: [\n"], ["listed", "- not\n- a mapping\n"], ["empty", ""]]) {
    ws.put(`${slug}/roadmap.yaml`, root);
    const file = ws.put(`${slug}/streams/a.yaml`, old);
    assert.throws(() => updateRoadmapStep({ ...ws.at(slug), streamId: "a", stepId: "x", status: "doing" }), /Nothing was written.*roadmap\.yaml/, slug);
    assert.throws(() => syncRoadmap(ws.at(slug)), /Nothing was written.*roadmap\.yaml/, slug);
    assert.equal(read(file), old, slug);
  }
}

/** A stream a sync can't write is named, and the others are still written. */
function skipsWhatItCannotWrite(ws: Workspace): void {
  const closed = openTaskStore({ contentDir: ws.contentDir, stateDir: ws.stateDir }).create({ title: "Closed", status: "done", owner: "ai" });
  const stream = (id: string, more = "") => `stream: ${id}\nphases:\n  - items:\n      - { id: x, title: X, status: todo, task: ${closed.id} }\n${more}`;
  // An accented byte that is no UTF-8, and a status another step repeats.
  const latin1 = ws.put("mixed/streams/a.yaml", Buffer.concat([Buffer.from("# caf"), Buffer.from([0xe9]), Buffer.from(`\n${stream("a")}`)]));
  const aliased = ws.put("mixed/streams/b.yaml", `stream: b\nphases:\n  - items:\n      - { id: x, title: X, status: &s todo, task: ${closed.id} }\n      - { id: y, title: Y, status: *s }\n`);
  const fine = ws.put("mixed/streams/c.yaml", stream("c"));
  const before = [readFileSync(latin1), readFileSync(aliased)];
  const result = syncRoadmap(ws.at("mixed"));
  assert.equal(result.updatedCount, 1, "the stream behind the two is written");
  assert.deepEqual(result.skipped?.map((s) => [s.stream, s.file]), [["a", "streams/a.yaml"], ["b", "streams/b.yaml"]]);
  assert.match(result.skipped![0].reason, /not UTF-8/);
  assert.match(result.skipped![1].reason, /Edit it by hand/);
  assert.deepEqual([readFileSync(latin1), readFileSync(aliased)], before);
  assert.match(read(fine), /status: done/);
  assert.equal(result.remainingDrifts, 2);
}

/** An owner action counts once, also in a roadmap written in one file. */
function countsOnce(ws: Workspace): void {
  const closed = openTaskStore({ contentDir: ws.contentDir, stateDir: ws.stateDir }).create({ title: "Closed", status: "done", owner: "me" });
  ws.put("one/roadmap.yaml", `title: One\nowner_actions:\n  - title: Decide\n  - title: Old\n    task: ${closed.id}\nphases:\n  - items:\n      - { title: A, status: doing }\n`);
  const rm = getRoadmap(ws.contentDir, ws.stateDir, "one")!;
  assert.deepEqual(rm.waitingOnOwner.map((w) => [w.title, w.streamId]), [["Decide", "main"]]);
  assert.deepEqual(rm.staleOwnerActions.map((w) => w.title), ["Old"]);
  assert.equal(listRoadmaps(ws.contentDir, ws.stateDir).find((r) => r.slug === "one")!.waitingCount, 1);
  assert.equal(auditRoadmaps(ws.contentDir, ws.stateDir).filter((p) => p.kind === "stale-action").length, 1);
}

/** Health's words for a shared name, closing dates, and an alias in a reason. */
function smallThings(ws: Workspace): void {
  mkdirSync(join(ws.contentDir, "tasks"), { recursive: true });
  writeFileSync(join(ws.contentDir, "tasks", "settings.yaml"), "projects:\n  - key: WEB\n    name: Web\n    aliases: [Shop]\n  - key: APP\n    name: App\n    aliases: [Shop]\n");
  const steps = "phases:\n  - items:\n      - { title: A, status: doing }\n";
  ws.put("shared-name/roadmap.yaml", `project: Shop\n${steps}`);
  const problem = auditRoadmaps(ws.contentDir, ws.stateDir).find((p) => p.slug === "shared-name" && p.kind === "unknown-project")!;
  assert.match(problem.message, /"Shop", and more than one project has that name or alias \(WEB, APP\): write the key/);

  const status = (slug: string) => getRoadmap(ws.contentDir, ws.stateDir, slug)!.status;
  const day = (ahead: number) => {
    const d = new Date();
    d.setDate(d.getDate() + ahead);
    return localDate(d);
  };
  for (const [slug, ahead] of [["closed-today", 0], ["closed-tomorrow", 1]] as const) ws.put(`${slug}/roadmap.yaml`, `status: complete\nclosed: ${day(ahead)}\n${steps}`);
  assert.deepEqual([status("closed-today"), status("closed-tomorrow")], ["complete", "active"], "a day to come closes nothing yet");

  // The roadmap file wins over the README, so while it can't be parsed the README's closing lines wait.
  ws.put("unparsed/README.md", `---\nstatus: complete\nclosed: ${day(-1)}\n---\n`);
  ws.put("unparsed/streams/a.yaml", `stream: a\n${steps}`);
  assert.equal(status("unparsed"), "complete", "with no roadmap file the README closes it");
  ws.put("unparsed/roadmap.yaml", "status: active\ntitle: [\n");
  assert.equal(status("unparsed"), "active");

  ws.put("alias/streams/a.yaml", "stream: a\ntitle: *ClientName\n");
  ws.put("alias/streams/b.yaml", "stream: b\ntitle: !ClientName!x y\n");
  ws.put("alias/streams/c.yaml", 'stream: c\ntitle: "x" ] ClientName\n');
  const errors = listRoadmaps(ws.contentDir, ws.stateDir).find((r) => r.slug === "alias")!.streamErrors!;
  assert.deepEqual(errors.map((e) => e.stream), ["a", "b", "c"]);
  assert.equal(errors[0].reason, "An alias in the file can't be resolved");
  for (const e of errors) assert.doesNotMatch(e.reason, /ClientName/, e.stream);
}

type Child = ChildProcessByStdio<Writable, Readable, null>;

/** Another process of this file, started as `child` below reads it. */
function start(role: string, ...args: string[]): { proc: Child; says: (word: string) => Promise<void>; ended: Promise<number | NodeJS.Signals | null> } {
  const self = fileURLToPath(import.meta.url);
  const proc = spawn(process.execPath, ["--import", "tsx", self, role, ...args], { cwd: dirname(dirname(self)), stdio: ["pipe", "pipe", "inherit"], timeout: 60_000 });
  const ended = new Promise<number | NodeJS.Signals | null>((resolve) => proc.on("close", (code, signal) => resolve(code ?? signal)));
  let out = "";
  proc.stdout.on("data", (d) => (out += d));
  const says = (word: string) =>
    new Promise<void>((resolve, reject) => {
      const look = () => out.includes(word) && resolve();
      proc.stdout.on("data", look);
      proc.on("close", () => reject(new Error(`the process ended without saying "${word}"`)));
      look();
    });
  return { proc, says, ended };
}

/** Many writes at once, from several processes: none is missing, and the file is whole at every moment. */
async function losesNothing(ws: Workspace): Promise<void> {
  const task = openTaskStore({ contentDir: ws.contentDir, stateDir: ws.stateDir }).create({ title: "Closed", status: "done", owner: "ai" });
  const ids = Array.from({ length: WRITERS * EACH }, (_, i) => `w${Math.floor(i / EACH)}-${i % EACH}`);
  // The first writer's steps name a closed task: it writes their status with a sync.
  const items = ids.map((id) => `      - id: ${id}   # ${id}\n        title: ${id}\n        status: todo\n${id.startsWith("w0-") ? `        task: ${task.id}\n` : ""}`);
  const file = ws.put("busy/streams/s.yaml", `# many write here\nstream: s\nphases:\n  - items:\n${items.join("")}`);
  const writers = Array.from({ length: WRITERS }, (_, i) => start("write", ws.contentDir, ws.stateDir, String(i)));
  try {
    await Promise.all(writers.map((w) => w.says("ready")));
    let running = true;
    const all = Promise.all(writers.map((w) => w.ended)).finally(() => (running = false));
    for (const w of writers) w.proc.stdin.end("go\n");
    let looks = 0;
    while (running) {
      const doc = parseDocument(read(file));
      assert.deepEqual([doc.errors.length, doc.toJS().phases[0].items.length], [0, ids.length], "the file is whole at every moment");
      looks += 1;
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    assert.deepEqual(await all, writers.map(() => 0));
    assert.ok(looks > 10, "the file was looked at while they wrote");
  } finally {
    for (const w of writers) w.proc.kill("SIGKILL");
  }
  const steps = getRoadmap(ws.contentDir, ws.stateDir, "busy")!.streams[0].phases[0].items;
  assert.deepEqual(steps.filter((s) => s.note !== `by ${s.id}`).map((s) => s.id), [], "no write is missing");
  assert.deepEqual(steps.filter((s) => s.task && s.status !== "done").map((s) => s.id), [], "no sync is missing");
  assert.equal(read(file).match(/# w\d-\d\n/g)?.length, ids.length, "every comment is there");
}

/** A sync that comes while another process is writing waits, and writes on top of what that one wrote. */
async function syncWaits(ws: Workspace): Promise<void> {
  const task = openTaskStore({ contentDir: ws.contentDir, stateDir: ws.stateDir }).create({ title: "Closed", status: "done", owner: "ai" });
  const file = ws.put("held/streams/a.yaml", `stream: a\nphases:\n  - items:\n      - { id: x, title: X, status: todo }\n      - { id: y, title: Y, status: doing, task: ${task.id} }\n`);
  const writer = start("slow", ws.contentDir, ws.stateDir);
  try {
    await writer.says("holding");
    assert.equal(syncRoadmap(ws.at("held")).updatedCount, 1);
    assert.equal(await writer.ended, 0);
  } finally {
    writer.proc.kill("SIGKILL");
  }
  assert.match(read(file), /id: x, title: X, status: waiting \}\n.*id: y, title: Y, status: done,/, "the write and the sync are both there");
}

/** A process that holds the lock keeps others out with a clear error; one that dies holding it blocks nobody. */
async function survivesAHolder(ws: Workspace): Promise<void> {
  const text = "stream: a\nphases:\n  - items:\n      - { id: x, title: X, status: todo }\n";
  const file = ws.put("held/streams/a.yaml", text);
  const update = () => updateRoadmapStep({ ...ws.at("held"), streamId: "a", stepId: "x", status: "doing" });
  const holder = start("hold", ws.contentDir, ws.stateDir);
  try {
    await holder.says("holding");
    assert.throws(update, /Nothing was written: another roadmap write is in progress/);
    assert.equal(read(file), text, "nothing is written without the lock");
  } finally {
    holder.proc.kill("SIGKILL"); // in the middle of its write
  }
  await holder.ended;
  assert.equal(read(file), text, "the file it was writing is as it was");
  assert.equal(update().updated, true);
}

export async function checkWrites(root: string): Promise<void> {
  await losesNothing(workspace(join(root, "busy")));
  await syncWaits(workspace(join(root, "waits")));
  await survivesAHolder(workspace(join(root, "held")));
  keepsTheFile(workspace(join(root, "kept")), "\n", "");
  keepsTheFile(workspace(join(root, "kept-windows")), "\r\n", "\uFEFF");
  refusesWhatItCannotKeep(workspace(join(root, "refused")));
  refusesWhatItCannotRead(workspace(join(root, "unread")));
  neverTheOldCopy(workspace(join(root, "old-copy")));
  skipsWhatItCannotWrite(workspace(join(root, "skips")));
  countsOnce(workspace(join(root, "once")));
  smallThings(workspace(join(root, "small")));
}

/** The other processes. Each is made slow or stopped where the file is replaced, the moment a lock is for. */
async function child(role: string, contentDir: string, stateDir: string, me: string): Promise<void> {
  const disk = fs as { renameSync: typeof fs.renameSync; fsyncSync: typeof fs.fsyncSync };
  const wait = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  if (role === "hold" || role === "slow") {
    const rename = disk.renameSync;
    disk.renameSync = (from, to) => {
      writeSync(1, "holding\n");
      wait(role === "slow" ? 500 : 30_000); // "hold" is killed here; the limit is for a test that died first
      rename(from, to);
    };
    syncBuiltinESMExports();
    updateRoadmapStep({ contentDir, stateDir, slug: "held", streamId: "a", stepId: "x", status: "waiting" });
    return;
  }
  // A write takes long enough that the others' reads fall inside it.
  const fsync = disk.fsyncSync;
  disk.fsyncSync = (fd) => {
    wait(10);
    fsync(fd);
  };
  syncBuiltinESMExports();
  writeSync(1, "ready\n");
  await new Promise((resolve) => process.stdin.once("data", resolve));
  process.stdin.destroy();
  const at = { contentDir, stateDir, slug: "busy" };
  for (let n = 0; n < EACH; n++) {
    const stepId = `w${me}-${n}`;
    updateRoadmapStep({ ...at, streamId: "s", stepId, note: `by ${stepId}`, ...(me === "0" ? { status: "todo" as const } : {}) });
    if (me === "0") syncRoadmap(at);
  }
}

const [role, contentDir, stateDir, me] = process.argv.slice(2);
if (role === "write" || role === "hold" || role === "slow") await child(role, contentDir, stateDir, me);
