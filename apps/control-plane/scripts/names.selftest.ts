// @selftest react-server
// The search's name index on a made-up workspace (lib/names.ts, lib/data/names.ts, GET /api/names): every kind by
// title, key and id; each ranking rule; a renamed, new and deleted record at the next question; every source missing,
// damaged, not allowed and with a file in place of its folder; and no file opened again between two questions.
// "Not allowed" is a read in a child process of this file, with ops/scripts/lib/fault-preload.mjs.
//
//   node --conditions=react-server --import tsx scripts/names.selftest.ts
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { cleanQuery, fold, prepareName, searchNames, type NameKind, type NameRecord, type NameSearch } from "../lib/names";

const CHILD = process.env.NAMES_ASK;
const workspace = CHILD ? process.env.DODD_HOME! : fs.mkdtempSync(path.join(tmpdir(), "dodd-names-"));
// The sessions are the workspace's own, never this PC's.
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0", DODD_SESSION_SOURCE: "workspace" });
for (const key of ["DODD_WORKSPACE", "DODD_STAGING", "DODD_GH_ACCOUNTS"]) delete process.env[key];

const at = (rel: string) => path.join(workspace, rel);
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), typeof text === "string" ? text : JSON.stringify(text, null, 1));
};

let passed = 0, failed = 0;
const check = async (name: string, fn: () => unknown) => {
  try {
    await fn();
    passed += 1;
    // As the dashboard's other tests print it, so that a run on GitHub can be named as evidence.
    console.log(`OK   ${name}`);
  } catch (error) {
    failed += 1;
    process.exitCode = 1;
    console.log(`FAIL ${name}\n${(error as Error).message.split("\n").slice(0, 16).join("\n")}`);
  }
};

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Until nothing is in flight any more, so that a read beside an answer has ended: no child process, no file request, no
 *  turn given away. Never longer than `most`, which is also what a wrong "still busy" costs. */
async function idle(most: number) {
  const end = performance.now() + most;
  for (let still = 0; still < 5 && performance.now() < end; ) {
    await pause(10);
    still = process.getActiveResourcesInfo().some((r) => /^(Process|Immediate|FSReq)/.test(r)) ? 0 : still + 1;
  }
}
/** How often a file watcher of this process has reported something: the product's own, seen as it starts them. */
let news = 0;
const open = new Set<fs.FSWatcher>();
const realWatch = fs.watch;
(fs as unknown as Record<string, unknown>).watch = (...args: Parameters<typeof fs.watch>) => {
  const watcher = realWatch(...args);
  const close = watcher.close.bind(watcher);
  open.add(watcher);
  watcher.close = () => { open.delete(watcher); close(); };
  watcher.on("change", () => { news += 1; });
  return watcher;
};
syncBuiltinESMExports();
/** A file watcher's news travels: until it has arrived and no more follows, and 300 ms where none arrives at all.
 *  With no watcher open there is none to wait for: the next question starts them and reads everything. */
async function travelled() {
  if (!open.size) return;
  const from = news, end = performance.now() + 300;
  for (let seen = from, at = 0; performance.now() < end; ) {
    await pause(10);
    if (news !== seen) [seen, at] = [news, performance.now()];
    else if (seen !== from && performance.now() - at >= 30) return;
  }
}
/** The sessions are kept by age, not by file dates: move the clock on, so that the next question reads them again. */
const realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;
const age = () => { ahead += 31_000; };

/** The child's part: the same question twice, and how many calls had failed after the first. */
async function ask(kind: NameKind) {
  const { closeNameWatchers, loadNames } = await import("../lib/data/names");
  const { closeContentWatchers } = await import("../lib/content-watch");
  const one = await loadNames({ q: "zebra", kind }), log = process.env.DODD_FAULT_LOG;
  const calls = log && fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").length - 1 : 0;
  const two = await loadNames({ q: "zebra", kind });
  // What waits and the sessions are read again beside the answer: the question after that has it.
  if (kind === "review" || kind === "session") {
    age();
    await loadNames({ q: "zebra", kind });
    await idle(2_000);
  }
  const three = await loadNames({ q: "zebra", kind });
  closeContentWatchers();
  closeNameWatchers();
  process.stdout.write(`\n${JSON.stringify([one, two, calls, three])}\n`);
}

// ---------- the pure part ----------

async function pure() {
  const record = (id: string, title: string, more: Partial<NameRecord> = {}) => prepareName({ kind: "task", id, title, hint: null, href: `/x/${id}`, keys: [id], closed: false, at: 1, ...more });
  const order = (names: ReturnType<typeof record>[], q: string) => searchNames(names, { q })[0]?.hits.map((h) => h.id) ?? [];

  await check("ranking: whole key or id, title start, word starts, anywhere in the title, then in an id", () => {
    const names = [
      record("in-meta-6", "nothing here"),
      record("e", "somemeta-6 word"),
      record("d", "about meta-6"),
      record("c", "Meta-6 starts it"),
      record("T-9", "other", { keys: ["T-9", "META-6"] }),
    ];
    assert.deepEqual(order(names, "meta-6"), ["T-9", "c", "d", "e", "in-meta-6"]);
    assert.deepEqual(order([record("a", "one two-three"), record("b", "xtwo xthree one")], "thr two"), ["a"], "every word at a word start");
    assert.deepEqual(order([record("a", "the athree two"), record("b", "the two three")], "two thr"), ["b"]);
  });
  await check("ranking: at the same rank open before closed, then the newest", () => {
    assert.deepEqual(order([record("a", "zed", { closed: true, at: 9 }), record("b", "zed", { at: 1 })], "zed"), ["b", "a"]);
    assert.deepEqual(order([record("a", "zed", { at: 1 }), record("b", "zed", { at: 2 })], "zed"), ["b", "a"]);
  });
  await check("a project, mission or roadmap with exactly the name asked for comes first, however old", () => {
    const of = (kind: NameKind, id: string, title: string, more: Partial<NameRecord> = {}) => record(id, title, { kind, ...more });
    const names = [
      of("task", "t", "Kite river", { at: 9 }),
      of("mission", "newer", "Kite river, the first try", { at: 9 }),
      of("library", "kite river", "Notes on the kite", { at: 9 }),
      of("roadmap", "r", "Kite River", { at: 8 }),
      of("mission", "exact", "kite river", { at: 1 }),
      of("project", "p", "Kite River", { at: 0 }),
    ];
    const found = searchNames(names, { q: "  kite   RIVER " });
    assert.deepEqual(found.map((g) => g.kind), ["project", "mission", "roadmap", "library", "task"]);
    assert.deepEqual(found[1].hits.map((h) => h.id), ["exact", "newer"], "also inside its kind");
    assert.deepEqual(found[0].hits[0].match, [[0, 10]]);
    // Part of a name is no whole name, and of the other kinds a whole title is a title start as before.
    assert.deepEqual(searchNames(names, { q: "kite rive" }).map((g) => g.kind)[0], "task");
    // An open one before a closed one, whatever the kind.
    assert.deepEqual(searchNames([of("project", "p", "Owl", { closed: true }), of("roadmap", "r", "Owl")], { q: "owl" }).map((g) => g.kind), ["roadmap", "project"]);
  });
  await check("a whole name is one also with two spaces, a non-breaking space or more than 100 characters", () => {
    const long = `Kite ${"river ".repeat(20)}end`;
    for (const title of ["Kite  river", "Kite\u00a0river", long, long.replace(" ", "  ")]) {
      const [first] = searchNames([record("t", `${title} and more`, { at: 9 }), record("p", title, { kind: "project" })], { q: title.replace(/\s+/g, " ") });
      assert.equal(first.kind, "project", JSON.stringify(title));
      assert.equal(first.hits[0].match.length, 1, "and is marked");
    }
  });
  await check("names that say the same but for a number stand by the number", () => {
    assert.deepEqual(order([10, 2, 1, 11].map((n) => record(`n${n}`, `Zebra ${n}`)), "zebra"), ["n1", "n2", "n10", "n11"]);
  });
  await check("groups are ordered by their best hit; limit, total and kind", () => {
    const names = [record("a", "about zed"), record("b", "zed first", { kind: "job" }), ...Array.from({ length: 8 }, (_, i) => record(`m${i}`, "about zed", { kind: "mission" }))];
    const groups = searchNames(names, { q: "zed" });
    assert.deepEqual(groups.map((g) => [g.kind, g.total, g.hits.length]), [["job", 1, 1], ["task", 1, 1], ["mission", 8, 6]]);
    assert.equal(searchNames(names, { q: "zed", limit: 2 })[2].hits.length, 2);
    assert.deepEqual(searchNames(names, { q: "zed", kind: "mission" }).map((g) => g.kind), ["mission"]);
  });
  await check("case and accents make no difference; Russian and Armenian are found; й is not и", () => {
    const names = [record("ru", "Ёжик и Йод"), record("hy", "Զեբրա Ճանապարհ"), record("fr", "Café Ångström"), record("nfd", "Café noir")];
    assert.deepEqual(order(names, "ежик"), ["ru"]);
    assert.deepEqual(order(names, "ЙОД"), ["ru"]);
    assert.deepEqual(order([record("x", "мой")], "мои"), []);
    assert.deepEqual(order(names, "զեբրա"), ["hy"]);
    assert.deepEqual(order(names, "ճանապարհ"), ["hy"]);
    assert.deepEqual(order(names, "angstrom"), ["fr"]);
    assert.deepEqual(order(names, "CAFÉ").sort(), ["fr", "nfd"]);
    assert.deepEqual(order([record("g", "οδός")], "ΟΔΟΣ"), ["g"]);
    assert.deepEqual(order([record("h", "Բարև")], "ԲԱՐԵՎ"), ["h"]);
  });
  await check("match marks the written title, also with accents written apart", () => {
    const hit = (title: string, q: string) => searchNames([record("a", title)], { q })[0].hits[0].match;
    assert.deepEqual(hit("Café noir", "café n"), [[0, 7]]);
    assert.deepEqual(hit("big red dog", "dog big"), [[0, 3], [8, 3]]);
    assert.deepEqual(hit("abcdef", "cd"), [[2, 2]]);
    assert.deepEqual(searchNames([record("META-1", "Title")], { q: "meta-1" })[0].hits[0].match, []);
  });
  await check("a query is a text, never a pattern, at most 100 characters; an empty one has no groups", () => {
    assert.deepEqual(order([record("a", "a.b* (c)"), record("b", "axbbb c")], "a.b* ("), ["a"]);
    assert.equal(cleanQuery(`  ${"x".repeat(150)}`).length, 100);
    assert.equal(cleanQuery("x".repeat(150)).length, 100);
    assert.deepEqual(searchNames([record("a", "abc")], { q: "   " }), []);
    assert.equal(fold("ABC").text, "abc");
  });
}

// ---------- the workspace ----------

const MISSION = "2026-01-01-zebra-walk";
const job = (name: string) => `name: ${name}\nplatform: claude-cowork\nfrequency: daily\ntime: "10:00"\ntimezone: UTC\nmodel: none\noutput: content/ops-runs/${name}/x.md\nrequired_connectors: []\ncreated: 2026-01-01\ndisplay:\n  name: Zebra count ${name.slice(-1)}\n  label: ZC\n  color: "#000000"\n  summary: Counts.\nrunner: node\nexec: {command: node, args: [run.mjs], base: job}\ntimeoutMin: 5\nenabled: false\ningestsExternalContent: false\ntrustedFixedPrompt: false\nmanagedBy: jobs\n`;
const doc = (title: string) => `---\nstatus: active\n---\n\n# ${title}\n`;
const SESSION = "11111111-1111-4111-8111-111111111111", SECOND = "22222222-2222-4222-8222-222222222222";
const transcript = (id: string) => `.dodd/provider-homes/claude/projects/C--work/${id}.jsonl`;
const session = (id: string, title: string) => put(transcript(id), `${JSON.stringify({ sessionId: id, cwd: workspace, entrypoint: "cli", timestamp: "2026-01-03T10:00:00.000Z", type: "user", message: { role: "user", content: title } })}\n`);

/** The same old date everywhere: what was read may be kept. */
const then = new Date(Date.now() - 60_000);
const quiet = (dir = workspace) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) quiet(path.join(dir, e.name));
    else fs.utimesSync(path.join(dir, e.name), then, then);
  }
  fs.utimesSync(dir, then, then);
};

async function main() {
  await pure();

  put("dodd.config.yaml", "moduleRoots: [mods]\n");
  put("mods/demo/dodd.module.yaml", "name: demo\ndescription: Made up.\n");
  put("mods/demo/jobs/zebra-count-a/config.yaml", job("zebra-count-a"));
  put("mods/demo/jobs/zebra-count-a/run.mjs", "");
  put("content/tasks/settings.yaml", "projects:\n  - {key: ZEB, name: Zebra crossing}\n");
  put("content/projects/zebra/project.yaml", "version: 1\nkey: ZEB\nname: Zebra crossing\n");
  put(`content/missions/${MISSION}/README.md`, doc("Zebra walk"));
  put("content/roadmaps/zebra-road/README.md", doc("Zebra road"));
  put("content/vault/lessons/zebra-rule/README.md", doc("Zebra rule"));
  put("content/vault/learnings/zebra-note/README.md", doc("Zebra note"));
  session(SESSION, "Zebra session");

  const tasks = await import("@dodd/tasks");
  const stateDir = at(".dodd"), store = tasks.openTaskStore({ contentDir: at("content"), stateDir });
  const task = store.create({ title: "Zebra stripes", project: "ZEB" });
  const question = (text: string) => tasks.askDecision(stateDir, { question: text, options: ["Yes", "No"], asked_by: { kind: "job", ref: "nightly" } });
  const asked = question("Paint the zebra?");

  const { closeNameWatchers, loadNames } = await import("../lib/data/names");
  const { closeContentWatchers, bumpContentGeneration } = await import("../lib/content-watch");
  const { GET } = await import("../app/api/names/route");

  /** The next question, a moment later: a file watcher's news travels. */
  const next = async (q = "zebra", kind?: NameKind, limit = 20) => {
    await travelled();
    return loadNames({ q, kind, limit });
  };
  const hits = (found: NameSearch, kind: NameKind) => found.groups.find((g) => g.kind === kind)?.hits ?? [];
  const titles = (found: NameSearch, kind: NameKind) => hits(found, kind).map((h) => h.title).sort();
  const noPath = (found: NameSearch) => assert.ok(!JSON.stringify(found).includes(path.basename(workspace)), JSON.stringify(found));

  const Q = `question:${asked.id}`;
  const EXPECTED: [NameKind, string, string, string, string[]][] = [
    ["task", task.id, "Zebra stripes", `/tasks?task=${task.id}`, [task.id, task.key!.toLowerCase()]],
    ["project", "ZEB", "Zebra crossing", "/projects/ZEB", ["zeb"]],
    ["mission", MISSION, "Zebra walk", `/missions/${MISSION}`, [MISSION]],
    ["roadmap", "zebra-road", "Zebra road", "/roadmaps/zebra-road", ["zebra-road"]],
    ["review", Q, "Paint the zebra?", `/review?item=question%3A${asked.id}`, [Q, asked.id]],
    ["library", "vault/learnings/zebra-note/README.md", "Zebra note", "/library?item=vault%2Flearnings%2Fzebra-note%2FREADME.md", ["vault/learnings/zebra-note/readme.md", "zebra-note"]],
    ["lesson", "zebra-rule", "Zebra rule", "/library/lessons?lesson=zebra-rule", ["zebra-rule"]],
    ["job", "zebra-count-a", "Zebra count a", "/system?job=zebra-count-a", ["zebra-count-a"]],
    ["session", `claude-code:${SESSION}`, "Zebra session", `/sessions?session=claude-code%3A${SESSION}`, [SESSION, `claude-code:${SESSION}`]],
  ];
  /** Without the sessions, which go by age and have a check of their own. */
  const FILED = EXPECTED.filter(([kind]) => kind !== "session");

  await check("each kind is found by its title, key and id, and leads to its address", async () => {
    const all = await next();
    assert.deepEqual(all.unread, []);
    for (const [kind, id, title, href, keys] of EXPECTED) {
      assert.deepEqual(hits(all, kind).map((h) => [h.id, h.title, h.href]), [[id, title, href]], kind);
      for (const key of keys) {
        const found = await loadNames({ q: key.toUpperCase() });
        assert.equal(hits(found, kind)[0]?.id, id, `${kind} by ${key}`);
      }
    }
  });
  await check("beside the title: a mission's and a roadmap's project, and what a waiting item or a lesson is, in words", async () => {
    put("content/missions/2026-01-04-zebra-owned/README.md", "---\nproject: ZEB\n---\n\n# Zebra owned\n");
    put("content/roadmaps/zebra-written/README.md", "---\nproject: ZEB\n---\n\n# Zebra written\n");
    put("content/roadmaps/zebra-follows/README.md", "---\nmissions: [2026-01-04-zebra-owned]\n---\n\n# Zebra follows\n");
    // A template folder is no mission.
    put("content/missions/_zebra-template/README.md", doc("Zebra template"));
    const found = await next();
    const beside = (kind: NameKind) => Object.fromEntries(hits(found, kind).map((h) => [h.title, h.hint]));
    assert.deepEqual(beside("mission"), { "Zebra walk": null, "Zebra owned": "ZEB" });
    assert.deepEqual(beside("roadmap"), { "Zebra road": null, "Zebra written": "ZEB", "Zebra follows": "ZEB" });
    assert.deepEqual([beside("review"), beside("lesson")], [{ "Paint the zebra?": "Question" }, { "Zebra rule": "Lesson" }]);
    for (const dir of ["content/missions/2026-01-04-zebra-owned", "content/missions/_zebra-template", "content/roadmaps/zebra-written", "content/roadmaps/zebra-follows"]) fs.rmSync(at(dir), { recursive: true });
  });
  await check("a mission, lesson, task and roadmap are not found twice as Library items", async () => {
    assert.deepEqual(titles(await next(), "library"), ["Zebra note"]);
  });
  await check("a roadmap is closed by the store's rule: by its steps, or by hand with both lines", async () => {
    const steps = (status: string) => `stream: s\nphases:\n  - id: "1"\n    title: Work\n    items:\n      - { id: a, title: Step, status: ${status} }\n`;
    const made = { "word only": ["status: complete", "todo"], "date only": ["closed: 2026-01-05", "todo"], "both lines": ["status: complete\nclosed: 2026-01-05", "todo"], "steps done": ["", "done"], archived: ["status: archived", "todo"] };
    for (const [name, [header, step]] of Object.entries(made)) {
      put(`content/roadmaps/gnu-${name.replace(" ", "-")}/README.md`, `---\ntitle: Gnu ${name}\n${header}\n---\n`);
      put(`content/roadmaps/gnu-${name.replace(" ", "-")}/streams/s.yaml`, steps(step));
    }
    const titles = hits(await next("gnu"), "roadmap").map((h) => h.title.slice(4));
    assert.deepEqual([titles.slice(0, 2).sort(), titles.slice(2).sort()], [["date only", "word only"], ["archived", "both lines", "steps done"]], "the open ones first");
    for (const name of Object.keys(made)) fs.rmSync(at(`content/roadmaps/gnu-${name.replace(" ", "-")}`), { recursive: true });
  });
  await check("closed tasks and missions are found, after the open ones", async () => {
    const closed = store.create({ title: "Zebra stripes", project: "ZEB" });
    store.update(closed.id, { status: "done" });
    put("content/missions/2026-01-02-zebra-old/README.md", "---\nstatus: complete\n---\n\n# Zebra walk\n");
    const found = await next();
    assert.deepEqual(hits(found, "task").map((h) => h.id), [task.id, closed.id]);
    assert.deepEqual(hits(found, "mission").map((h) => h.id), [MISSION, "2026-01-02-zebra-old"]);
    store.trash(closed.id);
    fs.rmSync(at("content/missions/2026-01-02-zebra-old"), { recursive: true });
  });
  await check("the route: the answer of the function, no-store, and a wrong parameter is named", async () => {
    const call = async (query: string) => {
      const response = await GET(new Request(`http://127.0.0.1:1/api/names${query}`));
      assert.equal(response.headers.get("cache-control"), "no-store");
      return { status: response.status, body: await response.json() };
    };
    assert.deepEqual(await call("?q=zebra&limit=3"), { status: 200, body: JSON.parse(JSON.stringify(await loadNames({ q: "zebra", limit: 3 }))) });
    assert.deepEqual((await call("")).body, { query: "", groups: [], unread: [] });
    assert.deepEqual((await call("?q=zebra&kind=job")).body.groups.map((g: { kind: string }) => g.kind), ["job"]);
    for (const wrong of ["?q=a&limit=0", "?q=a&limit=21", "?q=a&kind=note"]) assert.equal((await call(wrong)).status, 400, wrong);
  });

  await check("a renamed record of each kind is right at the next question", async () => {
    await next();
    store.update(task.id, { title: "Quagga stripes" });
    put("content/tasks/settings.yaml", "projects:\n  - {key: ZEB, name: Quagga crossing}\n");
    put("content/projects/zebra/project.yaml", "version: 1\nkey: ZEB\nname: Quagga crossing\n");
    put(`content/missions/${MISSION}/README.md`, doc("Quagga walk"));
    put("content/roadmaps/zebra-road/README.md", doc("Quagga road"));
    put("content/vault/lessons/zebra-rule/README.md", doc("Quagga rule"));
    put("content/vault/learnings/zebra-note/README.md", doc("Quagga note"));
    put("mods/demo/jobs/zebra-count-a/config.yaml", job("zebra-count-a").replace("Zebra count", "Quagga count"));
    const file = at(`.dodd/decisions/${asked.id}.json`);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("Paint the zebra?", "Paint the quagga?"));
    const found = await next("quagga");
    assert.deepEqual(
      FILED.map(([kind]) => titles(found, kind)),
      [["Quagga stripes"], ["Quagga crossing"], ["Quagga walk"], ["Quagga road"], ["Paint the quagga?"], ["Quagga note"], ["Quagga rule"], ["Quagga count a"]],
    );
  });
  await check("a new and a deleted record of each kind are right at the next question", async () => {
    const made = store.create({ title: "Okapi task" });
    put("content/tasks/settings.yaml", "projects:\n  - {key: ZEB, name: Quagga crossing}\n  - {key: OKA, name: Okapi project}\n");
    put("content/missions/2026-02-01-okapi/README.md", doc("Okapi mission"));
    put("content/roadmaps/okapi/README.md", doc("Okapi road"));
    put("content/vault/lessons/okapi/README.md", doc("Okapi lesson"));
    put("content/vault/learnings/okapi/README.md", doc("Okapi note"));
    put("mods/demo/jobs/okapi-count-b/config.yaml", job("okapi-count-b").replace("Zebra", "Okapi"));
    put("mods/demo/jobs/okapi-count-b/run.mjs", "");
    const second = question("Feed the okapi?");
    const found = await next("okapi");
    assert.deepEqual(
      FILED.map(([kind]) => titles(found, kind)),
      [["Okapi task"], ["Okapi project"], ["Okapi mission"], ["Okapi road"], ["Feed the okapi?"], ["Okapi note"], ["Okapi lesson"], ["Okapi count b"]],
    );
    store.trash(made.id);
    put("content/tasks/settings.yaml", "projects:\n  - {key: ZEB, name: Quagga crossing}\n");
    for (const dir of ["content/missions/2026-02-01-okapi", "content/roadmaps/okapi", "content/vault/lessons/okapi", "content/vault/learnings/okapi", "mods/demo/jobs/okapi-count-b"]) fs.rmSync(at(dir), { recursive: true });
    fs.rmSync(at(`.dodd/decisions/${second.id}.json`));
    assert.deepEqual((await next("okapi")).groups, []);
  });

  await check("an agent's feedback report waits for the owner: found at the next question, gone when deleted", async () => {
    const { addFeedback, parseNewFeedback } = await import("@dodd/tasks/feedback");
    const report = addFeedback(stateDir, parseNewFeedback({ kind: "idea", happened: "An ibex for the list" }), { who: "agent", label: null, session: null });
    assert.deepEqual(hits(await next("ibex"), "review").map((h) => [h.title, h.href]), [["An ibex for the list", `/review?item=feedback%3A${report.id}`]]);
    fs.rmSync(at(`.dodd/feedback/${report.id}`), { recursive: true });
    assert.deepEqual((await next("ibex")).groups, []);
  });

  await check("a renamed, new and deleted session is right once the old names are 30 seconds old: the question after that", async () => {
    /** The first question after the age still answers with the old names and reads beside it. */
    const later = async (q: string) => {
      age();
      await loadNames({ q, kind: "session" });
      await idle(2_000);
      return titles(await loadNames({ q, kind: "session" }), "session");
    };
    session(SESSION, "Quagga session");
    assert.deepEqual(titles(await next("quagga", "session"), "session"), [], "not before the age");
    assert.deepEqual(await later("quagga"), ["Quagga session"]);
    session(SECOND, "Okapi session");
    assert.deepEqual(await later("okapi"), ["Okapi session"]);
    fs.rmSync(at(transcript(SECOND)));
    assert.deepEqual(await later("okapi"), []);
    session(SESSION, "Zebra session");
    assert.deepEqual(await later("zebra"), ["Zebra session"]);
  });

  await check("another folder in the place of a content folder is read, also on a drive whose file numbers need all 64 bits", async () => {
    const numbers = new Map<bigint, bigint>(), disk = fs as unknown as { statSync: (file: fs.PathLike, o?: { bigint?: boolean }) => { ino: bigint | number } | undefined }, real = disk.statSync;
    disk.statSync = (file, o) => {
      const stat = real(file, o);
      if (!stat) return stat;
      const ino = real(file, { ...o, bigint: true })!.ino as bigint;
      if (!numbers.has(ino)) numbers.set(ino, 2n ** 62n + BigInt(numbers.size)); // as plain numbers they are all the same
      return Object.assign(stat, { ino: o?.bigint ? numbers.get(ino) : Number(numbers.get(ino)) });
    };
    syncBuiltinESMExports();
    const missions = at("content/missions"), away = at("content/missions.away");
    try {
      put("content/missions/2026-04-01-ibex/README.md", doc("Ibex mission"));
      assert.deepEqual(titles(await next("ibex", "mission"), "mission"), ["Ibex mission"]);
      fs.renameSync(missions, away);
      fs.mkdirSync(missions);
      assert.deepEqual(titles(await next("ibex", "mission"), "mission"), [], "the empty folder's answer");
    } finally {
      disk.statSync = real;
      syncBuiltinESMExports();
      closeNameWatchers();
      if (fs.existsSync(away)) { fs.rmdirSync(missions); fs.renameSync(away, missions); }
      fs.rmSync(at("content/missions/2026-04-01-ibex"), { recursive: true, force: true });
    }
  });

  await check("a content folder that was deleted and made again is watched, also when the drive gives the new one the old number", async () => {
    const missions = at("content/missions"), away = at("content/missions.away"), disk = fs as unknown as { statSync: (file: fs.PathLike, o?: { bigint?: boolean }) => object | undefined }, real = disk.statSync;
    disk.statSync = (file, o) => {
      const stat = real(file, o);
      return stat && file === missions ? Object.assign(stat, { ino: o?.bigint ? 7n : 7 }) : stat; // as ext4 does
    };
    syncBuiltinESMExports();
    try {
      await next("okapi", "mission");
      fs.renameSync(missions, away);
      fs.mkdirSync(missions);
      assert.deepEqual(titles(await next("okapi", "mission"), "mission"), []);
      put("content/missions/2026-04-01-okapi/README.md", doc("Okapi mission"));
      assert.deepEqual(titles(await next("okapi", "mission"), "mission"), ["Okapi mission"], "a later change in the new folder");
    } finally {
      disk.statSync = real;
      syncBuiltinESMExports();
      closeNameWatchers();
      if (fs.existsSync(away)) { fs.rmSync(missions, { recursive: true }); fs.renameSync(away, missions); }
    }
  });

  await check("another folder's change, as an agent's record, walks the content tree no second time", async () => {
    quiet();
    await next("quagga");
    const walked: string[] = [];
    const real = fs.readdirSync;
    (fs as unknown as Record<string, unknown>).readdirSync = (dir: string, ...rest: unknown[]) => {
      if (String(dir).startsWith(at("content/vault/learnings"))) walked.push(String(dir));
      return (real as (...args: unknown[]) => unknown)(dir, ...rest);
    };
    syncBuiltinESMExports();
    try {
      put(".dodd/presence/agent-1.json", { session: "agent-1" });
      bumpContentGeneration();
      await next("quagga");
      assert.deepEqual(walked, []);
      put("content/vault/learnings/zebra-note/README.md", doc("Quagga note"));
      assert.deepEqual(titles(await next("quagga"), "library"), ["Quagga note"]);
      assert.ok(walked.length > 0, "a change in the content tree is seen");
    } finally {
      fs.readdirSync = real;
      syncBuiltinESMExports();
    }
  });

  await check("two questions one after the other open no file again", async () => {
    quiet();
    await next("quagga");
    quiet();
    await next("quagga");
    await new Promise((r) => setTimeout(r, 500));
    const opened: string[] = [];
    const real = { readFileSync: fs.readFileSync, openSync: fs.openSync };
    for (const name of ["readFileSync", "openSync"] as const) {
      (fs as unknown as Record<string, unknown>)[name] = (file: unknown, ...rest: unknown[]) => {
        if (String(file).includes(path.basename(workspace))) opened.push(path.relative(workspace, String(file)));
        return (real[name] as (...args: unknown[]) => unknown)(file, ...rest);
      };
    }
    syncBuiltinESMExports();
    try {
      const one = await loadNames({ q: "quagga" }), two = await loadNames({ q: "quag" });
      assert.deepEqual(opened, []);
      assert.equal(one.groups.length, two.groups.length);
      assert.equal(one.groups.length, FILED.length);
    } finally {
      Object.assign(fs, real);
      syncBuiltinESMExports();
    }
  });

  put("content/tasks/settings.yaml", "projects:\n  - {key: ZEB, name: Zebra crossing}\n");
  put("content/projects/zebra/project.yaml", "version: 1\nkey: ZEB\nname: Zebra crossing\n");
  store.update(task.id, { title: "Zebra stripes" });
  put(`content/missions/${MISSION}/README.md`, doc("Zebra walk"));
  put("content/roadmaps/zebra-road/README.md", doc("Zebra road"));
  put("content/vault/lessons/zebra-rule/README.md", doc("Zebra rule"));
  put("content/vault/learnings/zebra-note/README.md", doc("Zebra note"));
  put("mods/demo/jobs/zebra-count-a/config.yaml", job("zebra-count-a"));
  fs.writeFileSync(at(`.dodd/decisions/${asked.id}.json`), fs.readFileSync(at(`.dodd/decisions/${asked.id}.json`), "utf8").replace("quagga", "zebra"));

  /** The kinds that still have a hit for "zebra". */
  const kindsOf = (found: NameSearch) => found.groups.map((g) => g.kind).sort();
  const ALL = EXPECTED.map(([kind]) => kind).sort();
  const without = (...gone: NameKind[]) => ALL.filter((k) => !gone.includes(k));
  /** Before a folder is moved: no watcher may hold it. */
  const unwatch = () => {
    closeContentWatchers();
    closeNameWatchers();
  };
  const fresh = async (sessions = false) => {
    closeContentWatchers();
    if (sessions) {
      age();
      await loadNames({ q: "zebra" });
      await idle(2_000);
    }
    return next();
  };
  const whole = async (sessions = false) => {
    const found = await fresh(sessions);
    assert.deepEqual([found.unread, kindsOf(found)], [[], ALL]);
  };
  await check("the workspace is whole again", () => whole());

  await check("a header field that is no text keeps every document in the search", async () => {
    const odd = { number: "title: 2026", date: "title: 2026-12-24", list: "title: [a, b]\nstatus: [c]", yes: "title: true" };
    for (const [slug, header] of Object.entries(odd)) put(`content/vault/learnings/odd-${slug}/README.md`, `---\n${header}\n---\n\nText.\n`);
    await next();
    // A change after the odd ones is still seen: the walk did not stop at them.
    put("content/missions/2026-03-01-zebra-late/README.md", doc("Zebra late"));
    try {
      const found = await next();
      assert.deepEqual([found.unread, titles(found, "mission")], [[], ["Zebra late", "Zebra walk"]]);
      const listed = titles(await next("learnings/odd-", "library"), "library");
      assert.equal(listed.length, 4, JSON.stringify(listed));
      for (const title of ["2026", "2026-12-24", "true"]) assert.ok(listed.includes(title), JSON.stringify(listed));
    } finally {
      for (const slug of Object.keys(odd)) fs.rmSync(at(`content/vault/learnings/odd-${slug}`), { recursive: true });
      fs.rmSync(at("content/missions/2026-03-01-zebra-late"), { recursive: true });
    }
  });

  // ---- missing: empty, not unread
  const MISSING: [string, NameKind[]][] = [
    ["content/tasks", ["task"]],
    ["content/tasks/settings.yaml", []],
    ["content/projects", []],
    ["content/roadmaps", ["roadmap"]],
    ["content/missions", ["mission"]],
    ["content/vault", ["lesson", "library"]],
    ["content/vault/lessons", ["lesson"]],
    ["mods", ["job"]],
    [".dodd/decisions", ["review"]],
    [".dodd/provider-homes/claude", ["session"]],
  ];
  for (const [file, gone] of MISSING) {
    await check(`missing: ${file}`, async () => {
      unwatch();
      fs.renameSync(at(file), at(`${file}.away`));
      try {
        const now = await fresh(gone.includes("session"));
        assert.deepEqual(now.unread, []);
        // Project files and settings each name the project on their own.
        assert.deepEqual(kindsOf(now), without(...gone));
      } finally {
        unwatch();
        fs.renameSync(at(`${file}.away`), at(file));
      }
      await whole(gone.includes("session"));
    });
  }

  // ---- damaged, and a file in place of a folder (content null): named, the others stay, then fine again
  const broken = async (name: string, file: string, content: string | null, source: string, gone: NameKind[] = []) => {
    await check(`${content === null ? "a file in place of" : "damaged:"} ${name}`, async () => {
      unwatch();
      const full = at(file), was = fs.existsSync(full) && fs.statSync(full).isFile() ? fs.readFileSync(full) : null;
      const folder = fs.existsSync(full) && fs.statSync(full).isDirectory();
      if (folder) fs.renameSync(full, `${full}.was`);
      put(file, content ?? "not a folder");
      try {
        const now = await fresh(source === "session");
        assert.ok(now.unread.some((u) => u.source === source), JSON.stringify(now.unread));
        noPath(now);
        assert.deepEqual(kindsOf(now).filter((k) => !gone.includes(k)), without(...gone));
      } finally {
        unwatch();
        fs.rmSync(full, { recursive: true, force: true });
        if (folder) fs.renameSync(`${full}.was`, full);
        else if (was) fs.writeFileSync(full, was);
      }
      await whole(source === "session");
    });
  };
  await broken("a task file", "content/tasks/T-0099-bad.md", "---\n: [\n", "task");
  await broken("the tasks folder", "content/tasks", null, "task", ["task"]);
  await broken("the task settings", "content/tasks/settings.yaml", "projects: [\n", "project");
  await broken("a project file", "content/projects/bad/project.yaml", "version: 1\nkey: [\n", "project");
  await broken("the projects folder", "content/projects", null, "project");
  await broken("a roadmap", "content/roadmaps/zebra-road/roadmap.yaml", "a: [\n", "roadmap");
  await broken("the roadmaps folder", "content/roadmaps", null, "roadmap", ["roadmap"]);
  await broken("a mission", `content/missions/${MISSION}/README.md`, "---\nstatus: [\n---\n\n# Zebra walk\n", "mission");
  await broken("the missions folder", "content/missions", null, "mission", ["mission"]);
  await broken("a lesson", "content/vault/lessons/zebra-rule/README.md", "---\nx: [\n---\n\n# Zebra rule\n", "lesson");
  await broken("a Library item", "content/vault/learnings/zebra-note/README.md", "---\nx: [\n---\n\n# Zebra note\n", "library");
  await broken("the vault", "content/vault", null, "lesson", ["lesson", "library"]);
  await broken("a job definition", "mods/demo/jobs/zebra-count-a/config.yaml", "a: [\n", "job");
  await broken("the module root", "mods", null, "job", ["job"]);
  await broken("a question", ".dodd/decisions/Q-zzzzzzzz.json", "{", "review");
  await broken("the questions folder", ".dodd/decisions", null, "review", ["review"]);
  // The list over all agents keeps the names of the last time for a home that can't be read now.
  await broken("the sessions folder", ".dodd/provider-homes/claude/projects", null, "session");

  // ---- not allowed: the calls on a path fail as they do without the right to it, then work again
  const preload = new URL("../../../ops/scripts/lib/fault-preload.mjs", pathToFileURL(process.argv[1])).href;
  // Each case is a process of its own with its own faults and log, and only reads: they run side by side, a few at a time.
  const cases: { name: string; kind: NameKind; op: string; file: string; times: number; keeps: number }[] = [];
  const refused = (name: string, kind: NameKind, op: string, file: string, times: number, keeps: number) => void cases.push({ name, kind, op, file, times, keeps });
  const child = ({ kind, op, file, times }: (typeof cases)[number], faultLog: string) => new Promise<{ error: Error | null; stdout: string; stderr: string }>((resolve) => {
    execFile(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", preload, process.argv[1]], {
      encoding: "utf8",
      env: { ...process.env, NAMES_ASK: kind, DODD_FAULT_LOG: faultLog, DODD_FAULTS: JSON.stringify([{ op, match: at(file), code: "EACCES", times }]) },
    }, (error, stdout, stderr) => resolve({ error, stdout, stderr }));
  });
  const runRefused = async () => {
    closeContentWatchers();
    quiet();
    const runs: ReturnType<typeof child>[] = [], free: Promise<unknown>[] = Array.from({ length: Math.min(4, availableParallelism()) }, () => Promise.resolve());
    cases.forEach((of, i) => {
      const slot = i % free.length;
      free[slot] = runs[i] = free[slot].then(() => child(of, `${workspace}-faults-${i}.log`));
    });
    for (const [i, { name, kind, times, keeps }] of cases.entries()) await check(`not allowed: ${name}`, async () => {
      const run = await runs[i];
      assert.equal(run.error, null, run.stderr);
      const [one, two, calls, three] = JSON.parse(run.stdout.trim().split("\n").at(-1)!) as [NameSearch, NameSearch, number, NameSearch];
      assert.equal(calls, times, "every planned fault fired at the first question");
      assert.ok(one.unread.some((u) => u.source === kind), JSON.stringify(one.unread));
      [one, two, three].forEach(noPath);
      assert.equal(hits(one, kind).length, keeps, `hits while refused: ${JSON.stringify(one.groups)}`);
      // What waits, and the sessions, answer with the old read first.
      const after = kind === "review" || kind === "session" ? three : two;
      assert.deepEqual([after.unread, hits(after, kind).length], [[], 1], JSON.stringify(after));
    });
    cases.forEach((_, i) => fs.rmSync(`${workspace}-faults-${i}.log`, { force: true }));
  };
  refused("a task file", "task", "readFileSync", `content/tasks/${task.id}`, 1, 1);
  refused("the tasks folder", "task", "readdirSync", "content/tasks", 2, 0);
  refused("the task settings", "project", "readFileSync", "content/tasks/settings.yaml", 1, 1);
  refused("a project file", "project", "readFileSync", "content/projects/zebra/project.yaml", 1, 1);
  refused("the projects folder", "project", "readdirSync", "content/projects", 2, 1);
  // The roadmap is still found, by the name of its folder.
  refused("a roadmap's file", "roadmap", "readFileSync", "content/roadmaps/zebra-road/README.md", 1, 1);
  refused("the roadmaps folder", "roadmap", "readdirSync", "content/roadmaps", 2, 0);
  refused("a mission's file", "mission", "readFileSync", `content/missions/${MISSION}/README.md`, 1, 0);
  // On Linux, Node's recursive watcher lists a content folder itself as it starts, before the walk reads it.
  const listed = process.platform === "linux" ? 2 : 1;
  refused("the missions folder", "mission", "readdirSync", "content/missions", listed, 0);
  refused("a lesson's file", "lesson", "readFileSync", "content/vault/lessons/zebra-rule/README.md", 1, 0);
  refused("a Library item's folder", "library", "readdirSync", "content/vault/learnings", listed, 0);
  refused("a job's folder", "job", "statSync", "mods/demo/jobs/zebra-count-a/config.yaml", 1, 1);
  // The folder is listed for the dates here and for the counts, before the questions are read.
  refused("the questions folder", "review", "readdirSync", ".dodd/decisions", 3, 0);
  // It is looked at first for the kept list, then to read it.
  refused("the sessions folder", "session", "readdirSync", ".dodd/provider-homes/claude/projects", 2, 0);

  await runRefused();

  closeContentWatchers();
  closeNameWatchers();
  try {
    fs.rmSync(workspace, { recursive: true, force: true });
  } catch { /* Windows: a database of the dashboard is still open in it */ }
  console.log(`\n${passed} passed, ${failed} failed`);
}

void (CHILD ? ask(CHILD as NameKind) : main());
