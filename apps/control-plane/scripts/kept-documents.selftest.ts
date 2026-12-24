// @selftest react-server
// Self-test (T-0437): what the lists need of each document stays across starts, and a list is never
// different from a fresh read (lib/data/kept.ts, lib/data/doc-cache.ts, lib/data/read-ahead.ts).
// Run: node --conditions=react-server --import tsx scripts/kept-documents.selftest.ts
import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-kept-")));
process.env.DODD_HOME = root;
process.env.PORT = "1";

const at = (rel: string) => path.join(root, rel);
const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), text);
};
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const doc = (title: string, extra = "") => `---\ntitle: ${title}\n${extra}---\n\n# Heading\n\nThe first paragraph of ${title}.\n`;
const note = (name: string) => `content/vault/learnings/${name}/README.md`;

/** Stat answers for these files as a file system could: given file numbers, or no change date. Every faked
 *  file has the same dates. Returns how to put stat back. */
function fakeStat(faked: Map<bigint, { ino?: bigint; ctimeNs?: bigint }>): () => void {
  type Stat = (p: fs.PathLike, o?: { bigint?: boolean }) => fs.BigIntStats;
  const disk = fs as unknown as { statSync: Stat };
  const later = fs.promises as unknown as { stat: (p: fs.PathLike, o?: { bigint?: boolean }) => Promise<object> };
  const real = { sync: disk.statSync, later: later.stat };
  const ms = Date.parse("2026-01-01T00:00:00Z");
  const answer: Stat = (p, o) => {
    const exact = real.sync(p, { ...o, bigint: true });
    const as = exact && faked.get(exact.ino);
    if (!as) return real.sync(p, o);
    const ns = BigInt(ms) * 1_000_000n;
    if (o?.bigint) return Object.assign(exact, { ino: as.ino ?? exact.ino, mtimeNs: ns, ctimeNs: as.ctimeNs ?? ns });
    return Object.assign(real.sync(p), { ino: Number(as.ino ?? exact.ino), mtimeMs: ms, ctimeMs: ms }) as unknown as fs.BigIntStats;
  };
  disk.statSync = answer;
  later.stat = async (p, o) => answer(p, o);
  syncBuiltinESMExports();
  return () => {
    disk.statSync = real.sync;
    later.stat = real.later;
    syncBuiltinESMExports();
  };
}

void (async () => {
  put("dodd.config.yaml", "moduleRoots: []\n");
  for (const name of ["changed", "deleted", "renamed", "same-size", "stays"]) put(note(name), doc(name));
  // Headers that hold more than text: dates, numbers JSON has no word for, a look-alike of a written date.
  put(note("dates"), doc("2026-01-02", "date: 2026-02-03\nreviewed_at: 2026-02-04T05:06:07Z\ntags: [one, 2026-03-04]\nmetrics: { at: 2026-03-05, n: 3 }\naliases: [other]\nproject: ATL\n"));
  put(note("numbers"), doc("numbers", "metrics: { a: .nan, b: .inf, c: -0.0 }\n"));
  put(note("look-alike"), doc("look alike", "metrics: { $d: 5 }\n"));
  put(note("bom"), `\uFEFF${doc("bom").replaceAll("\n", "\r\n")}`);
  put(note("no-header"), "# Only a heading\n\nAnd a line.\n");
  put(note("broken-yaml"), "---\ntitle: [unclosed\n---\n\n# Broken\n");
  put(note("unclosed"), "---\ntitle: never closed\n\n# Unclosed\n");
  put(note("zeros"), "\0\0\0\0");
  put(note("empty"), "");
  // Within the limits, and over them: many short values, one long text, one long heading.
  put(note("some-values"), doc("some values", `metrics: [${Array(900).fill(1).join(",")}]\n`));
  put(note("many-values"), doc("many values", `metrics: [${Array(1_000).fill(1).join(",")}]\n`));
  put(note("long-text"), doc("long text", `summary: ${"a".repeat(70_000)}\n`));
  put(note("long-heading"), `---\ntitle: long heading\n---\n\n# ${"h".repeat(70_000)}\n\nText.\n`);
  put("content/ops-runs/digest/2026-12/2026-12-01-digest.md", "---\njob: digest\ndate: 2026-12-01\nreviewed: false\n---\n\n# Digest\n\nThree notes.\n");
  put("content/ops-runs/digest/loose.md", "# Beside the months\n\nA report the Library does not list.\n");
  // A whole-second date, so that it can be put back exactly.
  const OLD = new Date("2026-01-01T00:00:00Z");
  fs.utimesSync(at(note("same-size")), OLD, OLD);
  await pause(2100); // a file changed less than 2 seconds before it was read is not kept

  const { itemsList, reportsList } = await import("../lib/scan");
  const { clearDocCache, docCacheStats, readListing } = await import("../lib/data/doc-cache");
  const { keepDocuments, saveKept, stopKeeping } = await import("../lib/data/kept");
  const { bumpContentGeneration, closeContentWatchers } = await import("../lib/content-watch");
  const { readAhead, readAheadForHealth, startKeptDocuments } = await import("../lib/data/read-ahead");
  const { notesReadAhead, readDoc, readFilesAhead, textOf } = await import("../lib/data/doc-cache");
  const { loadHealth } = await import("../lib/data/health");
  const parsedLinks = () => (globalThis as unknown as Record<symbol, Map<string, unknown>>)[Symbol.for("dodd.file-links")]!;

  const file = at(".dodd/cache/kept/documents-1.json");
  const place = { file, version: "9.9.9+build", workspace: root };
  const forget = () => {
    clearDocCache();
    closeContentWatchers();
  };
  const lists = () => ({ items: itemsList(), reports: reportsList() });
  /** The lists as a dashboard without a kept file reads them. */
  const fresh = () => {
    stopKeeping();
    forget();
    return lists();
  };
  /** A start: nothing in memory, the kept file as it is. `opened` is how many documents it had to read. */
  const start = (other: Partial<typeof place> = {}) => {
    keepDocuments({ ...place, ...other });
    forget();
    const got = lists();
    return { got, opened: docCacheStats().misses };
  };
  const same = (got: ReturnType<typeof lists>, what: string) => assert.deepStrictEqual(got, fresh(), what);

  // The first start reads everything and keeps it.
  const first = start();
  const all = first.opened;
  await saveKept();
  same(first.got, "the first start");
  const kept = () => JSON.parse(fs.readFileSync(file, "utf8")) as { writtenAt: number; docs: [string, string, Record<string, unknown>, string | null, string | null][] };
  const keptNames = () => kept().docs.map((row) => path.relative(root, row[0]).split(path.sep).join("/")).sort();
  for (const name of ["broken-yaml", "unclosed", "zeros", "empty", "numbers", "look-alike", "many-values", "long-text", "long-heading"]) {
    assert.ok(!keptNames().includes(note(name)), `${name} is read at each start, never kept`);
  }
  for (const [name, title] of [["many-values", "many values"], ["long-text", "long text"], ["long-heading", "long heading"]]) {
    assert.equal(readListing(at(note(name)))?.data.title, title, `${name} is listed all the same`);
  }
  assert.ok(keptNames().includes(note("dates")), "a header with dates is kept");
  assert.ok(keptNames().includes(note("some-values")), "a header within the limits is kept");

  // The next one opens only what is not kept, and says the same.
  const second = start();
  assert.equal(second.opened, all - keptNames().length, "kept documents are not opened");
  assert.ok(second.opened < all / 2);
  same(second.got, "a start from the kept file");
  assert.equal(readListing(at(note("stays")))?.mtimeMs, fs.statSync(at(note("stays"))).mtimeMs, "the date the lists had before");

  // Between two starts: changed, new, deleted, renamed, and one of the same size with an old date.
  const old = fs.statSync(at(note("same-size")));
  put(note("same-size"), doc("SAME-SIZE"));
  fs.utimesSync(at(note("same-size")), OLD, OLD);
  const now = fs.statSync(at(note("same-size")));
  assert.deepEqual([now.size, now.mtimeMs], [old.size, old.mtimeMs], "only the change date tells them apart");
  put(note("changed"), doc("changed again"));
  put(note("new"), doc("new"));
  fs.rmSync(at(path.dirname(note("deleted"))), { recursive: true });
  fs.renameSync(at(path.dirname(note("renamed"))), at("content/vault/learnings/renamed-to"));
  const after = start();
  const titles = after.got.items.map((item) => item.title);
  assert.ok(titles.includes("SAME-SIZE") && titles.includes("changed again") && titles.includes("new"));
  assert.ok(!titles.includes("deleted") && titles.includes("renamed"));
  same(after.got, "after changes between two starts");

  // What is gone leaves the kept file.
  keepDocuments(place);
  forget();
  lists();
  await saveKept({ recheck: true });
  for (const gone of ["deleted", "renamed"]) assert.ok(!keptNames().includes(note(gone)), `${gone} left the kept file`);
  assert.ok(!fs.readFileSync(file, "utf8").includes("paragraph of deleted"), "nothing of a deleted note stays");

  // A file read right after it changed is not kept: a second save could leave its dates as they are.
  put(note("just-now"), doc("just now"));
  // Dated a minute ahead, so that it is "just now" however long the read takes.
  const soon = new Date(Date.now() + 60_000);
  fs.utimesSync(at(note("just-now")), soon, soon);
  keepDocuments(place);
  forget();
  lists();
  await saveKept();
  assert.ok(!keptNames().includes(note("just-now")));
  fs.utimesSync(at(note("just-now")), OLD, OLD);
  await pause(2100);

  // Any doubt about the kept file and all of it is ignored, then written new.
  const good = () => {
    fs.rmSync(file, { force: true });
    start();
    return saveKept();
  };
  await good();
  const whole = fs.readFileSync(file, "utf8");
  const reads = start().opened;
  const total = (() => { fresh(); return docCacheStats().misses; })();
  assert.ok(reads < total);
  const doubt = async (what: string, text: string | null, other: Partial<typeof place> = {}) => {
    if (text !== null) fs.writeFileSync(file, text);
    const run = start(other);
    assert.equal(run.opened, total, `${what}: everything is read`);
    same(run.got, what);
  };
  await doubt("cut off", whole.slice(0, whole.length - 40));
  await doubt("not JSON", "\0".repeat(64));
  await doubt("another version", whole, { version: "9.9.10+build" });
  await doubt("another workspace", whole, { workspace: `${root}-other` });
  await doubt("another schema", whole.replace('"schema":1', '"schema":2'));
  await doubt("written later than now", whole.replace(/"writtenAt":\d+/, `"writtenAt":${Date.now() + 3_600_000}`));
  await doubt("a row of another shape", whole.replace('"docs":[', '"docs":[["x"],'));
  if (process.platform !== "win32") {
    fs.writeFileSync(file, whole);
    fs.chmodSync(file, 0o666);
    await doubt("one others may write", null);
    fs.chmodSync(file, 0o600);
    await good();
    assert.equal(fs.statSync(file).mode & 0o777, 0o600, "only the user reads it");
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  }

  // Somebody else's file: what it says of a path the walk does not find is never used or opened.
  const forged = JSON.parse(whole) as ReturnType<typeof kept>;
  forged.docs.push([at("outside-the-library.md"), "1 1 1 1 1", { title: "planted" }, null, null]);
  forged.docs = forged.docs.map((row) => (row[0].includes("stays") ? [row[0], "1 1 1 1 1", { title: "forged" }, null, null] : row));
  fs.writeFileSync(file, JSON.stringify(forged));
  const planted = start();
  assert.ok(!planted.got.items.some((item) => item.title === "planted" || item.title === "forged"));
  same(planted.got, "rows that fit no file on disk");

  // A clock that falls behind in small steps empties nothing; one set back at once does.
  await good();
  const rows = kept().docs.length;
  const clock = Date.now;
  let behind = 0;
  Date.now = () => clock() - behind;
  for (let i = 0; i < 8; i++) {
    behind += 100;
    await saveKept({ recheck: true });
  }
  assert.equal(kept().docs.length, rows, "slow drift");
  behind += 600;
  await saveKept({ recheck: true });
  assert.equal(kept().docs.length, 0, "a clock set back");
  Date.now = clock;

  // A stop in the middle of writing leaves a temporary file: gone at the next start, another port's stays.
  // Another port's kept file goes once nothing has written it for a week.
  await good();
  fs.writeFileSync(`${file}.999.1.tmp`, "half");
  put(".dodd/cache/kept/documents-2.json.999.1.tmp", "half");
  put(".dodd/cache/kept/documents-8.json", "{}");
  put(".dodd/cache/kept/documents-9.json", "{}");
  put(".dodd/cache/kept/documents-7.json.999.1.tmp", "half");
  const weekAgo = new Date(Date.now() - 8 * 24 * 3_600_000);
  for (const name of ["documents-9.json", "documents-7.json.999.1.tmp"]) fs.utimesSync(at(`.dodd/cache/kept/${name}`), weekAgo, weekAgo);
  start();
  assert.ok(!fs.existsSync(`${file}.999.1.tmp`) && fs.existsSync(at(".dodd/cache/kept/documents-2.json.999.1.tmp")));
  assert.ok(!fs.existsSync(at(".dodd/cache/kept/documents-9.json")) && fs.existsSync(at(".dodd/cache/kept/documents-8.json")));
  assert.ok(!fs.existsSync(at(".dodd/cache/kept/documents-7.json.999.1.tmp")), "another port's old temporary file");

  // Two dashboards on one workspace each keep their own file.
  const mine = fs.readFileSync(file, "utf8");
  const second2 = at(".dodd/cache/kept/documents-2.json");
  start({ file: second2 });
  await saveKept();
  assert.ok(fs.existsSync(second2));
  assert.equal(fs.readFileSync(file, "utf8"), mine, "the other one's file is not touched");

  // No way to write: the lists are the same, only slower next time.
  fs.rmSync(at(".dodd/cache/kept"), { recursive: true, force: true });
  put(".dodd/cache/kept", "a file where the folder should be");
  const blocked = start();
  await saveKept();
  await saveKept();
  await assert.rejects(saveKept(), "the third failure in a row is the one that is told");
  fs.rmSync(at(".dodd/cache/kept"));
  await saveKept();
  assert.ok(!fs.existsSync(at(".dodd/cache/kept")), "and nothing more is saved until the next start");
  same(blocked.got, "a folder that cannot be written");

  // Saving gives up while a kept file is there: the file goes, since nothing would take deletions out of it.
  await good();
  put(note("after-the-last-save"), doc("after the last save"));
  await pause(2100);
  start();
  const rename = fs.renameSync;
  (fs as { renameSync: typeof fs.renameSync }).renameSync = () => {
    throw Object.assign(new Error("no rename"), { code: "EIO" });
  };
  syncBuiltinESMExports();
  await saveKept();
  await saveKept();
  assert.ok(fs.existsSync(file), "kept while saving is still tried");
  await assert.rejects(saveKept());
  assert.ok(!fs.existsSync(file), "removed when saving gives up");
  (fs as { renameSync: typeof fs.renameSync }).renameSync = rename;
  syncBuiltinESMExports();

  // Two files with equal dates and size, and file numbers one apart where a number cannot tell them apart,
  // change places. And a file on a file system with no change date is never kept.
  put(note("swap-a"), doc("swap one"));
  put(note("swap-b"), doc("swap two"));
  put(note("undated"), doc("undated"));
  const inoOf = (name: string) => fs.statSync(at(note(name)), { bigint: true }).ino;
  const unfake = fakeStat(
    new Map([
      [inoOf("swap-a"), { ino: 2n ** 53n }],
      [inoOf("swap-b"), { ino: 2n ** 53n + 1n }],
      [inoOf("undated"), { ctimeNs: 1_240_428_288_000_000_000n }],
    ]),
  );
  const titleOfA = (got: ReturnType<typeof lists>) => got.items.find((item) => item.id.includes("/swap-a/"))?.title;
  keepDocuments(place);
  forget();
  assert.equal(titleOfA(lists()), "swap one");
  await saveKept();
  assert.ok(keptNames().includes(note("swap-a")) && keptNames().includes(note("swap-b")));
  assert.ok(!keptNames().includes(note("undated")), "no change date");
  forget();
  const folder = (name: string) => at(path.dirname(note(name)));
  fs.renameSync(folder("swap-a"), folder("swap-x"));
  fs.renameSync(folder("swap-b"), folder("swap-a"));
  fs.renameSync(folder("swap-x"), folder("swap-b"));
  const swapped = start();
  assert.equal(titleOfA(swapped.got), "swap two");
  same(swapped.got, "two files that changed places");
  keepDocuments(place);
  forget();
  lists();
  await saveKept({ recheck: true });
  assert.equal(titleOfA(start().got), "swap two", "and at the start after");
  unfake();

  // Reading ahead reads what the lists read: the first page then opens nothing.
  keepDocuments({ ...place, file: at(".dodd/cache/kept/documents-3.json") });
  forget();
  await readAhead();
  const ahead = docCacheStats().misses;
  const page = lists();
  assert.equal(docCacheStats().misses, ahead, "the lists open nothing after reading ahead");
  same(page, "after reading ahead");

  // Reading ahead for Health: the page then opens only what changed, and says what a page that reads everything says.
  stopKeeping();
  const links = async () => JSON.stringify((await loadHealth()).checks.filter((c) => c.id === "file-links" || c.id === "wiki-links"));
  const target = note("read-ahead");
  const before = doc("read ahead");
  put(target, before);
  // Notes that no list shows, and Health reads.
  put("content/missions/one/README.md", doc("one"));
  put("content/missions/one/sessions/2026-01-02-two/interaction-log.md", "# A full log\n");
  put("content/tasks/T-0001-one.md", doc("one"));
  put("content/roadmaps/road/notes.md", doc("notes"));
  forget();
  await readAheadForHealth(await readAhead());
  assert.ok(notesReadAhead());
  const parsed = docCacheStats().misses;
  const sound = await links();
  assert.equal(docCacheStats().misses, parsed, "Health parses no note again after reading ahead");
  put(target, `${before}\nSee [gone](not-there.md) and [[no-such-page]].\n`);
  closeContentWatchers();
  const broken = await links();
  assert.ok(broken !== sound && broken.includes("not-there.md") && broken.includes("no-such-page"), "a note that changed after it was read ahead is read again");
  forget();
  parsedLinks().clear();
  const [one, two] = await Promise.all([links(), links()]);
  assert.deepEqual([one, two], [broken, broken], "two pages at once that read everything themselves find the same");
  // Another text of the same length with the old date is another file all the same.
  await readAheadForHealth(await readAhead());
  const dated = fs.statSync(at(target));
  put(target, fs.readFileSync(at(target), "utf8").replace("not-there.md", "not-here!.md"));
  fs.utimesSync(at(target), dated.atime, dated.mtime);
  closeContentWatchers();
  assert.match(await links(), /not-here!\.md/);
  // One that nobody may read any more is named, and nothing is said of it from before (Windows has no such rights).
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    fs.chmodSync(at(target), 0);
    closeContentWatchers();
    const { checks, unread } = await loadHealth();
    fs.chmodSync(at(target), 0o644);
    assert.deepEqual([checks.find((c) => c.id === "file-links")!.items.filter((i) => i.detail?.includes("not-here!")), unread.length > 0], [[], true]);
  }
  // The task list can't be read: the notes are read ahead all the same.
  fs.rmSync(at("content/tasks"), { recursive: true, force: true });
  put("content/tasks", "a file, where a folder should be");
  forget();
  await readAheadForHealth(await readAhead());
  assert.ok(notesReadAhead() && docCacheStats().entries > 0);
  fs.rmSync(at("content/tasks"));
  put(target, before);
  forget();
  assert.equal(await links(), sound);

  // A text that was read ahead counts only while the file is still that one.
  forget();
  const texts = await readFilesAhead([{ file: at(target), document: false }, { file: at("content/not-there.md"), document: false }]);
  assert.deepEqual([[...texts.keys()], textOf(at(target), texts)], [[at(target)], before]);
  put(target, `${before}\nOne line more.\n`);
  assert.match(textOf(at(target), texts), /One line more/);
  readDoc(at(target));
  put(target, before);
  assert.equal(textOf(at(target), texts), before, "also when the text comes from the parsed document");
  assert.throws(() => textOf(at("content/not-there.md"), texts), { code: "ENOENT" });

  // What instrumentation.ts starts: reads ahead and writes the file by itself.
  stopKeeping();
  forget();
  fs.rmSync(file, { force: true });
  // The minute's rounds are run by hand.
  let round: (() => void) | undefined;
  const interval = globalThis.setInterval;
  globalThis.setInterval = ((run: () => void, ms: number) => {
    if (ms !== 60_000) return interval(run, ms);
    round = run;
    return { unref() {} };
  }) as unknown as typeof setInterval;
  startKeptDocuments();
  for (let i = 0; i < 100 && !fs.existsSync(file); i++) await pause(100);
  assert.ok(fs.existsSync(file), "the dashboard's own start writes the kept file");
  assert.ok(keptNames().includes(note("stays")) && keptNames().includes("content/ops-runs/digest/loose.md"));

  // Reading ahead for Health waits while a page is asked for.
  const asked = new EventEmitter();
  channel("http.server.request.start").publish({ response: asked });
  let done = false;
  const reading = readAheadForHealth([]).then(() => { done = true; });
  await pause(150);
  assert.equal(done, false, "it waits for the page");
  asked.emit("close");
  // Its own timers don't keep the process alive.
  for (let i = 0; i < 100 && !done; i++) await pause(50);
  assert.ok(done, "it goes on when the page has left");
  await reading;

  // A round that only saves has looked for nothing. A note is deleted while one waits for an open request, and
  // the next round is skipped because that one is busy: the round after takes the note's text out.
  for (let i = 0; i < 100 && !round; i++) await pause(20);
  assert.ok(round, "the rounds are started");
  const held = () => fs.readFileSync(file, "utf8").includes("paragraph of stays");
  const response = new EventEmitter();
  channel("http.server.request.start").publish({ response });
  round();
  fs.rmSync(at(path.dirname(note("stays"))), { recursive: true });
  bumpContentGeneration();
  round();
  response.emit("close");
  for (let i = 0; i < 100 && held(); i++) {
    await pause(20);
    round();
  }
  assert.ok(!held(), "the deleted note's text left the kept file");
  globalThis.setInterval = interval;

  stopKeeping();
  closeContentWatchers();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  console.log("kept documents selftest: a start from the kept file lists what a fresh read lists");
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
