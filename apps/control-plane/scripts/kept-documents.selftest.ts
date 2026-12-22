// Self-test (T-0437): what the lists need of each document stays across starts, and a list is never
// different from a fresh read (lib/data/kept.ts, lib/data/doc-cache.ts, lib/data/read-ahead.ts).
// Run: node --conditions=react-server --import tsx scripts/kept-documents.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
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
  put("content/ops-runs/digest/2026-12/2026-12-01-digest.md", "---\njob: digest\ndate: 2026-12-01\nreviewed: false\n---\n\n# Digest\n\nThree notes.\n");
  put("content/ops-runs/digest/loose.md", "# Beside the months\n\nA report the Library does not list.\n");
  // A whole-second date, so that it can be put back exactly.
  const OLD = new Date("2026-01-01T00:00:00Z");
  fs.utimesSync(at(note("same-size")), OLD, OLD);
  await pause(2100); // a file changed less than 2 seconds before it was read is not kept

  const { itemsList, reportsList } = await import("../lib/scan");
  const { clearDocCache, docCacheStats } = await import("../lib/data/doc-cache");
  const { keepDocuments, saveKept, stopKeeping } = await import("../lib/data/kept");
  const { closeContentWatchers } = await import("../lib/content-watch");
  const { readAhead, startKeptDocuments } = await import("../lib/data/read-ahead");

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
  for (const name of ["broken-yaml", "unclosed", "zeros", "empty", "numbers", "look-alike"]) {
    assert.ok(!keptNames().includes(note(name)), `${name} is read at each start, never kept`);
  }
  assert.ok(keptNames().includes(note("dates")), "a header with dates is kept");

  // The next one opens only what is not kept, and says the same.
  const second = start();
  assert.equal(second.opened, all - keptNames().length, "kept documents are not opened");
  assert.ok(second.opened < all / 2);
  same(second.got, "a start from the kept file");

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
  keepDocuments(place);
  forget();
  lists();
  await saveKept();
  assert.ok(!keptNames().includes(note("just-now")));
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

  // A stop in the middle of writing leaves a temporary file: gone at the next start, another port's stays.
  await good();
  fs.writeFileSync(`${file}.999.1.tmp`, "half");
  put(".dodd/cache/kept/documents-2.json.999.1.tmp", "half");
  start();
  assert.ok(!fs.existsSync(`${file}.999.1.tmp`) && fs.existsSync(at(".dodd/cache/kept/documents-2.json.999.1.tmp")));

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
  await assert.rejects(saveKept());
  same(blocked.got, "a folder that cannot be written");
  fs.rmSync(at(".dodd/cache/kept"));

  // Reading ahead reads what the lists read: the first page then opens nothing.
  keepDocuments({ ...place, file: at(".dodd/cache/kept/documents-3.json") });
  forget();
  await readAhead();
  const ahead = docCacheStats().misses;
  const page = lists();
  assert.equal(docCacheStats().misses, ahead, "the lists open nothing after reading ahead");
  same(page, "after reading ahead");

  // What instrumentation.ts starts: reads ahead and writes the file by itself.
  stopKeeping();
  forget();
  startKeptDocuments();
  for (let i = 0; i < 100 && !fs.existsSync(file); i++) await pause(100);
  assert.ok(fs.existsSync(file), "the dashboard's own start writes the kept file");
  assert.ok(keptNames().includes(note("stays")) && keptNames().includes("content/ops-runs/digest/loose.md"));

  stopKeeping();
  closeContentWatchers();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  console.log("kept documents selftest: a start from the kept file lists what a fresh read lists");
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
