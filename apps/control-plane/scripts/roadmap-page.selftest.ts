// @selftest react-server
// The page of one roadmap: how it counts its steps, and what its loader reads where a source is missing, damaged or not allowed.
// "Not allowed" is a read in a child process of this file, with ops/scripts/lib/fault-preload.mjs. The page in a browser is
// e2e/specs/39-roadmap-page.spec.mjs.
// Run: node --conditions=react-server --import tsx scripts/roadmap-page.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { countsHeld, progressOf } from "../lib/mission-checkpoints";
import { barOf, driftingSteps, driftTip, driftWords, lateDays, markOf, matches, prWords, sectionAfterClose, stepsOf, totalWords, type Step, type Stream } from "../lib/roadmap-view";
import { wordsOf } from "../lib/roadmap-words";

// Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

const asked = process.env.ROADMAP_ASK;
const root = asked ? process.env.DODD_HOME! : fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-roadmap-page-")));
process.env.DODD_HOME = root;
const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};

const step = (status: Step["status"], extra: Partial<Step> = {}): Step => ({ tie: null, title: "Retry payouts", status, ready: false, unproven: false, waitsOn: [], prs: [], links: [], files: [], ...extra });

function counting() {
  const today = "2026-12-23";
  assert.deepEqual([lateDays(step("doing", { due: "2026-12-20" }), today), lateDays(step("doing", { due: today }), today), lateDays(step("done", { due: "2026-12-01" }), today)], [3, 0, 0]);
  assert.deepEqual(
    [step("todo", { due: "2026-12-01" }), step("waiting", { due: "2026-12-01" }), step("blocked", { due: "2026-12-01" }), step("dropped", { due: "2026-12-01" })].map((s) => markOf(s, today)),
    ["late", "waiting", "blocked", "dropped"],
  );
  const steps = [step("done"), step("doing"), step("todo", { due: "2026-12-01" }), step("waiting"), step("blocked"), step("todo"), step("dropped")];
  const stream = { done: 1, total: 6, phases: [{ anchor: "a", title: "", steps }] } as unknown as Stream;
  // A late step is counted with the waiting ones, and a dropped one nowhere.
  assert.deepEqual(barOf(stream, today), { total: 6, done: 1, running: 1, waiting: 2, blocked: 1 });
  // The counts of a mission's bars, likewise: a held step leaves "in progress" for "waiting", a done one stays done.
  const checkpoints = steps as unknown as Parameters<typeof progressOf>[0];
  assert.deepEqual(countsHeld(checkpoints, (s) => s.status === "doing" || s.status === "done"), { ...progressOf(checkpoints), running: 0, waiting: progressOf(checkpoints).waiting + 1 });
  // A step that a question holds is waiting, also where its file says it is in progress.
  assert.deepEqual(barOf(stream, today, (s) => s.status === "doing"), { total: 6, done: 1, running: 0, waiting: 3, blocked: 1 });
  assert.equal(stepsOf(stream).filter((s) => matches(s, "open", "")).length, 5);
  assert.equal(stepsOf(stream).filter((s) => matches(s, "done", "")).length, 1);
  assert.equal(stepsOf(stream).filter((s) => matches(s, "all", "")).length, 7);
  assert.ok(matches(step("todo", { task: { id: "T-0001", key: "ATL-1" } }), "open", "retry atl-1"));
  assert.ok(!matches(step("todo"), "open", "refunds"));
  assert.equal(totalWords([stream], 1), "1 stream · 1 open step");
  assert.equal(driftWords(3), "Drifting: 3 steps");
  // A drifting step counts as done or dropped, so the page as it opens doesn't show it: a press on the warning leads there.
  assert.equal(driftTip(1), "1 step says something else than its task. Press to go to it.");
  assert.equal(driftTip(3), "3 steps say something else than their tasks. Press to go through them.");
  const drifts = (id: string, status: Step["status"]) => ({ ...step(status), title: id, drift: "It disagrees" });
  const two = (id: string, ...steps: Step[]) => ({ ...stream, id, phases: [{ anchor: `phase-${id}-1`, title: "", steps }] });
  assert.deepEqual(driftingSteps([two("a", step("todo"), drifts("first", "done")), two("b", drifts("second", "dropped"), step("done"))]).map((d) => [d.stream.id, d.step.title]), [["a", "first"], ["b", "second"]]);
  const now = Date.parse("2026-12-23T12:00:00Z");
  const ago = () => "2 days ago";
  const pr = { href: "x", number: 412, state: "open", checkedAt: "2026-12-21T11:00:00Z" };
  assert.equal(prWords(pr, now, ago), "PR #412 open, as of 2 days ago");
  assert.equal(prWords({ ...pr, checkedAt: "2026-12-23T11:00:00Z" }, now, ago), "PR #412 open");
  assert.equal(prWords({ ...pr, state: "merged" }, now, ago), "PR #412 merged");
  assert.equal(prWords({ href: "x", number: 7 }, now, ago), "PR #7 not checked");

  // A link of the task panel to a section of this page is followed when the task is closed; one that keeps the task open was followed at once.
  const after = (href: string) => sectionAfterClose(`http://here${href}`, "/roadmaps/pay");
  assert.deepEqual([after("/roadmaps/pay#stream-alpha"), after("/roadmaps/pay?status=all#phase-alpha-1")], ["stream-alpha", "phase-alpha-1"]);
  assert.deepEqual([after("/roadmaps/pay?task=T-0001#stream-alpha"), after("/roadmaps/other#stream-alpha"), after("/roadmaps/pay#top")], [null, null, null]);
  // A link without an address, or with one that is none, is followed by nobody.
  assert.deepEqual([sectionAfterClose("", "/roadmaps/pay"), sectionAfterClose("http://[bad", "/roadmaps/pay")], [null, null]);
}

// The marks go; words, addresses and signs that only look like marks stay.
{
  for (const [text, words] of [
    ["Proof: [CI run](https://ci.example.com/runs/42)", "Proof: CI run (https://ci.example.com/runs/42)"],
    ["[https://example.com/a_(b)](https://example.com/a_(b)), <https://example.com>", "https://example.com/a_(b), https://example.com"],
    ["See [the `plan`](content/plan.md)", "See the plan (content/plan.md)"],
    ["**Done:** _all_ of *it*, ~~not~~ **`a*b*`**.", "Done: all of it, not a*b*."],
    ["`**kept**` and ``a`b``", "**kept** and a`b"],
    ["two\n  lines", "two lines"],
    ["[section](plan.md#next) and [list](notes.txt#a.b)", "section (plan.md#next) and list (notes.txt#a.b)"],
    ["**.env** and **~60%**, *(maybe)*, [the plan](plan.txt)", ".env and ~60%, (maybe), the plan (plan.txt)"],
  ]) assert.equal(wordsOf(text!), words);
  for (const text of ["> 5 retries fail", "- 20% fee", "+ 3 days buffer", "# of open refunds: 4", "Call handlers[type](event) twice", "the [type](event)", "5 * 3 * 2", "a*b*c", "**/*.ts, *.js *", "*/5 * * * *", "Lint *.ts and src/*", "Delete *.log in tmp/* first", "Copy *.yaml, then check config/*.", "Lint **/*.ts and lib/**", "Move *tmp and src/*", "_app and pages/_", "snake_case_name, __init__.py", "a ` alone", "1. first", "x < 3 > y"]) assert.equal(wordsOf(text), text);
  const long = "word `code` ".repeat(400);
  assert.equal(wordsOf(long), "word code ".repeat(400).trim(), "a long text stays whole");
}

const stream = (id: string, items: string, extra = "") => put(`content/roadmaps/pay/streams/${id}.yaml`, `stream: ${id}\ntitle: ${id.toUpperCase()}\n${extra}phases:\n  - id: "1"\n    title: Work\n    items:\n${items}`);

function write() {
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/missions/2026-12-01-payouts/README.md", "---\ntitle: Payouts reliability\nstatus: active\n---\n");
  put("content/roadmaps/pay/README.md", "---\ntype: roadmap\ntitle: Payments\n---\n");
  put("content/tasks/T-0001-a.md", "---\nid: T-0001\ntitle: Retry\nstatus: todo\nowner: me\ndue: 2026-01-01\n---\n");
  put("content/tasks/T-0002-b.md", "---\nid: T-0002\ntitle: [\n---\n");
  stream("alpha", [
    '      - { step: "1.1", title: "Retry with `--limit`", status: done, task: T-0001, note: "Proof: **3 of 3**, see `out/*.log`" }',
    '      - { step: "1.2", title: Broken, status: todo, task: T-0002 }',
    '      - { step: "1.3", title: Gone, status: todo, task: T-0999 }',
    '      - { step: "1.4", title: Shelved, status: dropped }',
    "",
  ].join("\n"), "mission: content/missions/2026-12-01-payouts/README.md\nsummary: The `payouts` that [fail](https://example.com)\nnext: [Ship it]\n");
  stream("beta", '      - { step: "1.1", title: Other, status: todo, links: ["content/notes.md", "javascript:alert(1)", "https://example.com/a"] }\n');
  put("content/roadmaps/flat/README.md", "---\ntype: roadmap\ntitle: Flat\n---\n");
  put("content/roadmaps/flat/roadmap.yaml", "streams: [\n");
}

async function loading() {
  const { loadRoadmapPage } = await import("../lib/pages/roadmap");
  if (asked) {
    const view = await loadRoadmapPage("pay");
    process.stdout.write(`${JSON.stringify({ missing: view.missing, error: view.error, streams: view.streams?.map((s) => [s.id, s.error ?? ""]) })}\n`);
    return;
  }
  write();
  const view = await loadRoadmapPage("pay");
  assert.equal(view.error, undefined);
  assert.deepEqual([view.done, view.total], [1, 4], "a dropped step is in no number");
  const [alpha, beta] = view.streams;
  assert.deepEqual([alpha!.done, alpha!.total, beta!.total], [1, 3, 1]);
  assert.deepEqual(alpha!.mission, { title: "Payouts reliability", href: "/missions?mission=2026-12-01-payouts" });
  assert.equal(view.mission, undefined, "one stream names it: it stands there");
  assert.ok(alpha!.next && alpha!.next.includes("Ship it"));
  const steps = stepsOf(alpha!);
  assert.deepEqual([alpha!.summary, steps[0]!.title, steps[0]!.note], ["The payouts that fail (https://example.com)", "Retry with --limit", "Proof: 3 of 3, see out/*.log"], "no marks");
  assert.match(steps[0]!.drift ?? "", /T-0001/);
  assert.match(steps[1]!.task?.lost ?? "", /can't be read/);
  // Not found by its reference, while a task file can't be read: it may be that one.
  assert.match(steps[2]!.task?.lost ?? "", /some task files can't be read/);
  const [other] = stepsOf(beta!);
  assert.deepEqual([other!.links.map((l) => l.href), other!.files], [["https://example.com/a"], ["content/notes.md"]]);
  // A roadmap whose own file is damaged says so: it isn't empty.
  const flat = await loadRoadmapPage("flat");
  assert.deepEqual([flat.damaged, flat.streams.length, flat.partial.length], [true, 0, 1]);
  assert.equal((await loadRoadmapPage("nope")).missing, true);

  // A key that two tasks have is neither's: the page and Health say why, not that there is no task.
  for (const n of [3, 4]) put(`content/tasks/T-000${n}-twin.md`, `---\nid: T-000${n}\nkey: DUP-1\ntitle: Twin\nstatus: todo\nowner: me\n---\n`);
  put("content/roadmaps/twins/README.md", "---\ntype: roadmap\ntitle: Twins\n---\n");
  put("content/roadmaps/twins/streams/one.yaml", 'stream: one\ntitle: One\nphases:\n  - { id: "1", title: Work, items: [{ step: "1.1", title: Open, status: todo, task: dup-1 }] }\n');
  assert.equal(stepsOf((await loadRoadmapPage("twins")).streams[0]!)[0]!.task?.lost, "2 tasks have this key (T-0003, T-0004).");
  const { auditRoadmaps } = await import("@dodd/roadmaps");
  assert.match(auditRoadmaps(path.join(root, "content"), path.join(root, ".dodd")).find((p) => p.slug === "twins")?.message ?? "", /names the task dup-1, and 2 tasks have that key \(T-0003, T-0004\): write the id/);

  // An active roadmap with no change for long says since when; one without a date says nothing.
  put("content/roadmaps/still/README.md", "---\ntype: roadmap\ntitle: Still\nupdated: 2026-01-05\n---\n");
  put("content/roadmaps/still/streams/one.yaml", 'stream: one\ntitle: One\nphases:\n  - { id: "1", title: Work, items: [{ step: "1.1", title: Open, status: doing }] }\n');
  assert.equal((await loadRoadmapPage("still")).stalledSince?.slice(0, 10), "2026-01-05");
  assert.equal(view.stalledSince, undefined);

  // All streams of one mission: the header says it once. One that names none: each says its own, because the header would speak for that one, too.
  put("content/roadmaps/twice/README.md", "---\ntype: roadmap\ntitle: Twice\n---\n");
  const one = (id: string, mission: string) => put(`content/roadmaps/twice/streams/${id}.yaml`, `stream: ${id}\ntitle: "The \`${id}\`"\n${mission}phases:\n  - { id: "1", title: "**Now**", items: [] }\n`);
  const payouts = "mission: content/missions/2026-12-01-payouts/README.md\n";
  for (const id of ["one", "two", "three"]) one(id, payouts);
  const twice = await loadRoadmapPage("twice");
  assert.deepEqual([twice.mission?.title, twice.streams.length, twice.streams.filter((s) => s.mission).length], ["Payouts reliability", 3, 0]);
  assert.deepEqual([twice.streams[0]!.title, twice.streams[0]!.phases[0]!.title], ["The one", "Phase 1 · Now"], "no marks in the titles");
  one("three", "");
  const { loadRoadmapPage: thrice } = await import("../lib/pages/roadmap");
  const some = await thrice("twice");
  assert.deepEqual([some.mission, some.streams.filter((s) => s.mission).length], [undefined, 2]);

  // A damaged stream is named, without a path of this computer, and the other one stands.
  put("content/roadmaps/pay/streams/beta.yaml", "stream: [\n");
  const { loadRoadmapPage: again } = await import("../lib/pages/roadmap");
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const damaged = await again("pay");
  const broken = damaged.streams.find((s) => s.id === "beta")!;
  assert.ok(broken.error && !broken.error.includes(root), broken.error);
  // What to do stands in the headline, and the details say what is wrong and where.
  assert.equal(broken.advice, "Correct");
  assert.match(broken.error!, /^It is not valid YAML at line \d+, column \d+\.$/);
  const { unreadWords, toRepair } = await import("../lib/data/read-error");
  assert.deepEqual(unreadWords("File can't be read (EACCES)"), { advice: "Check", reason: "The file can't be read (EACCES)." });
  assert.equal(toRepair("Could not parse roadmap.yaml: Flow sequence in block collection must end with a ] at line 1, column 10:\nmore"), "Correct the file, then retry. roadmap.yaml is not valid YAML at line 1, column 10.");
  assert.equal(toRepair("Stream file must be a mapping"), "Correct the file, then retry. Stream file must be a mapping.");
  // What is no fault of YAML is not called one.
  assert.deepEqual(unreadWords("File can't be read (UNKNOWN)"), { advice: "Check", reason: "The file can't be read (UNKNOWN)." });
  assert.equal(toRepair("roadmap.yml must be a mapping"), "Correct the file, then retry. roadmap.yml must be a mapping.");
  assert.equal(toRepair("Stream path escapes roadmap folder: ../other/x.yaml"), "Correct the file, then retry. Stream path escapes roadmap folder.");
  // The store reads a .json file with its one parser, so the place is written as that parser writes it.
  put("content/roadmaps/cut/README.md", "---\ntype: roadmap\ntitle: Cut\n---\n");
  put("content/roadmaps/cut/roadmap.json", '{\n  "title": "x"\n');
  const { loadRoadmapPage: cut } = await import("../lib/pages/roadmap");
  assert.match((await cut("cut")).partial[0]!.reason, /^Correct the file, then retry\. roadmap\.json is not valid JSON at line \d+, column \d+\.$/);
  // A section says what to do about it, too.
  put("content/roadmaps/parts/README.md", "---\ntype: roadmap\ntitle: Parts\n---\n");
  put("content/roadmaps/parts/roadmap.yaml", "sections:\n  - { title: Gone, file: gone.md }\n  - { title: Out, file: ../../out.md }\n");
  const { loadRoadmapPage: parts } = await import("../lib/pages/roadmap");
  // No "then retry": the alert of a section has no button, and the page reads again by itself.
  assert.deepEqual((await parts("parts")).sections.map((s) => s.error), ["the system says ENOENT. Check the file.", "its path leads out of the roadmap's folder. Correct the path."]);
  // A code that does not begin with E names no path either.
  const { withoutPath } = await import("../lib/data/read-error");
  assert.equal(withoutPath("UNKNOWN: unknown error, open 'C:\\x\\plan.md'"), "the system says UNKNOWN");
  // A damaged file is said in plain words, with the line: the roadmap's own file, and a stream in the list's rows.
  const { loadRoadmapsPage } = await import("../lib/pages/roadmaps");
  const rows = (await loadRoadmapsPage()).rows.flatMap((r) => r.streamErrors ?? []);
  assert.match(rows[0]?.reason ?? "", /^Correct the file, then retry\. .*is not valid YAML at line \d+, column \d+\.$/);
  put("content/roadmaps/pay/roadmap.yaml", "title: [\n");
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.match(JSON.stringify([await again("pay"), await loadRoadmapsPage()]), /is not valid YAML at line \d+/);
  fs.rmSync(path.join(root, "content/roadmaps/pay/roadmap.yaml"));
  assert.equal(damaged.streams.find((s) => s.id === "alpha")!.total, 3);
  stream("beta", '      - { step: "1.1", title: Other, status: todo }\n');

  notAllowed();
}

/** What the loader says when a read is refused. */
function notAllowed() {
  const preload = new URL("../../../ops/scripts/lib/fault-preload.mjs", pathToFileURL(process.argv[1]!)).href;
  const ask = (op: string, match: string) => {
    const log = `${root}-faults.log`;
    fs.rmSync(log, { force: true });
    const child = spawnSync(process.execPath, ["--conditions=react-server", "--import", preload, "--import", "tsx", process.argv[1]!], {
      encoding: "utf8", env: { ...process.env, NODE_TEST_CONTEXT: "", ROADMAP_ASK: "1", DODD_FAULT_LOG: log, DODD_FAULTS: JSON.stringify([{ op, match, code: "EACCES", times: 20 }]) },
    });
    assert.equal(child.status, 0, child.stderr);
    assert.ok(fs.existsSync(log), `${match}: the fault fired`);
    return JSON.parse(child.stdout.trim().split("\n").at(-1)!) as { missing?: boolean; error?: { reason: string }; streams?: [string, string][] };
  };
  const stream = ask("readFileSync", "streams/beta.yaml");
  assert.ok(stream.streams!.find(([id]) => id === "beta")![1], "a stream that may not be read says why");
  assert.equal(stream.streams!.find(([id]) => id === "alpha")![1], "");
  const folder = ask("readdirSync", "roadmaps/pay/streams");
  assert.ok(folder.error && !folder.missing, "a folder that may not be listed is no empty roadmap");
  assert.match(folder.error.reason, /^content\/roadmaps\/pay\/streams can't be read: the system says EACCES\./);
  assert.ok(!folder.error.reason.includes(root), "no path of this computer");
  const tasks = ask("readdirSync", "content/tasks");
  assert.ok(tasks.error && !tasks.error.reason.includes(root), tasks.error?.reason ?? "the tasks folder");
}

void (async () => {
  if (!asked) counting();
  try {
    await loading();
  } finally {
    if (!asked) fs.rmSync(root, { recursive: true, force: true });
  }
  if (!asked) console.log("roadmap-page: ok");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
