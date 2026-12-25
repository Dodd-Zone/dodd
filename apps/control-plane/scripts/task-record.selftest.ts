// @selftest react-server
// Self-test: one task as its panel and its own page read and change it (lib/pages/task.ts, lib/pages/task-text.ts,
// components/tasks/task/change-task.ts, app/api/tasks/[id]/route.ts), over a made-up workspace.
//   - what it is tied to, and what its files and links are;
//   - every source missing, damaged and unreadable: only a missing one is empty, the others are named, without a path of this PC;
//   - in the trash, never there, and a name that leads out of the folder;
//   - the checklist in the notes, and the form of its smaller fields there and back;
//   - two quick changes both arrive, also beside a change from elsewhere, and none replaces what nobody here has seen;
//   - an agent's task refuses every change and its deletion, and takes a comment.
// Run: node --conditions=react-server --import tsx scripts/task-record.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { checklistOf, formOf, linksIn, notesOf, patchOf, plainOf, tick, withoutChecklist } from "../lib/pages/task-text";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-task-record-")));
process.env.DODD_HOME = root;
delete process.env.DODD_TRUSTED_HOSTS;
after(() => fs.rmSync(root, { recursive: true, force: true }));
const at = (file: string) => path.join(root, file);
const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(at(file)), { recursive: true }); fs.writeFileSync(at(file), text); };
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

const NOTES = "## Brief\n\nDo it.\n\n## Checklist\n\n- [x] One\n- [ ] Two\n";
const task = (n: number, fields: string, body = "") => put(`content/tasks/T-000${n}-task.md`, `---\nid: T-000${n}\ncreated: 2026-12-01T08:00:00Z\nupdated: 2026-12-02T08:00:00.000Z\n${fields}\n---\n\n${body}`);
function workspace() {
  fs.rmSync(at("content"), { recursive: true, force: true });
  fs.rmSync(at(".dodd"), { recursive: true, force: true });
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/tasks/settings.yaml", "projects:\n  - { key: ATLAS, name: Atlas, link: missions/payouts }\n");
  put("content/missions/payouts/README.md", "---\ntitle: Payouts\nstatus: active\n---\n");
  put("content/missions/webhooks/README.md", "---\ntitle: Webhooks\nstatus: active\n---\n");
  put("content/roadmaps/year/README.md", "---\ntype: roadmap\ntitle: The year\n---\n");
  put("content/roadmaps/year/streams/main.yaml", "stream: main\ntitle: Main\nphases:\n  - id: \"1\"\n    title: Work\n    items:\n      - { id: a, title: The step, task: T-0001 }\n");
  put("content/vault/there.md", "# There\n");
  task(1, 'key: ATLAS-1\ntitle: Mine\nstatus: todo\nowner: me\nproject: ATLAS\nlabels: [a, b]\nlinks: ["https://github.com/example/app/pull/7", "/elsewhere/notes.md"]\nrefs: ["content/vault/there.md", "content/vault/gone.md", "../../../../elsewhere/x.md"]', NOTES);
  task(2, 'title: Of an agent\nstatus: doing\nowner: ai\nlinks: ["[[webhooks]]"]', "Its notes.\n");
  put("content/tasks/comments/T-0001.jsonl", `${JSON.stringify({ id: "C-1", at: "2026-12-02T09:00:00.000Z", author: { kind: "agent", name: "codex" }, text: "**Done** <img src=x onerror=1>" })}\n`);
  const now = new Date().toISOString();
  put(".dodd/presence/agent-0001.json", JSON.stringify({ session: "agent-0001", harness: "codex", task: "T-0002", startedAt: now, lastSeen: now, lastEvent: "tool" }));
}
const load = async (id: string) => (await import("../lib/pages/task")).loadTask(id);
const names = (view: { partial: { name: string }[] }) => view.partial.map((p) => p.name);

test("a task knows its mission, its step, its files, its links, its comments and who works on it", async () => {
  workspace();
  const mine = await load("T-0001");
  assert.deepEqual([mine.error, mine.partial], [undefined, []]);
  assert.deepEqual([mine.project, mine.missions, mine.steps.map((s) => [s.title, s.roadmapTitle]), mine.working], ["ATLAS", [{ slug: "payouts", title: "Payouts" }], [["The step", "The year"]], []]);
  assert.deepEqual(mine.paths.map((p) => p.kind), ["file", "missing", "outside", "outside"], "a path that leads out of the workspace is not looked at, and one among the links is a path");
  assert.deepEqual(mine.links, [{ label: "app#7", href: "https://github.com/example/app/pull/7" }]);
  assert.match(mine.comments![0]!.html, /<strong>Done<\/strong>/);
  assert.doesNotMatch(mine.comments![0]!.html, /<img/);
  assert.match(mine.notes, /Do it\./);
  assert.doesNotMatch(mine.notes, /Checklist|Two/, "the checklist has a section of its own");
  const agents = await load("T-0002");
  assert.deepEqual([agents.missions.map((m) => m.slug), agents.links, agents.working.map((w) => [w.session, w.where])], [["webhooks"], [], [["agent-0001", "codex"]]]);
});

test("missing, in the trash, and a name that is no task", async () => {
  workspace();
  for (const id of ["T-0009", "../settings", "", "T-0001/../T-0002"]) {
    const none = await load(id);
    assert.deepEqual([none.missing, none.trashed, none.error], [true, undefined, undefined], id);
  }
  fs.mkdirSync(at("content/.trash/tasks"), { recursive: true });
  fs.renameSync(at("content/tasks/T-0001-task.md"), at("content/.trash/tasks/T-0001-task.md"));
  const trashed = await load("T-0001");
  assert.deepEqual([trashed.missing, trashed.trashed], [true, "Mine"]);
});

test("each source that can't be read is named, and only a missing one is empty", async () => {
  /** What is broken, how it is named, and what the rest still says. */
  const sources: [string, string | null][] = [
    ["content/tasks/comments/T-0001.jsonl", "Comments"], ["content/roadmaps", "Roadmaps"], ["content/missions", "content/missions"],
    ["content/missions/payouts/README.md", "content/missions/payouts/README.md"], [".dodd/presence", "Working agents"], ["content/tasks/settings.yaml", "content/tasks/settings.yaml"],
  ];
  for (const [file, name] of sources) {
    for (const how of ["missing", "blocked"] as const) {
      workspace();
      const folder = fs.statSync(at(file)).isDirectory();
      fs.rmSync(at(file), { recursive: true });
      if (how === "blocked") { if (folder) fs.writeFileSync(at(file), ""); else fs.mkdirSync(at(file)); }
      const view = await load("T-0001");
      assert.equal(view.task.title, "Mine", `${file} ${how}`);
      if (how === "missing") assert.deepEqual(names(view), [], `${file} is not there, which is no fault`);
      else assert.ok(names(view).includes(name!), `${file} blocked: ${JSON.stringify(view.partial)}`);
      assert.doesNotMatch(JSON.stringify(view.partial), new RegExp(root.replace(/[\\/]/g, "[\\\\/]+")), "no path of this PC");
      if (name === "Comments") assert.deepEqual(view.comments, how === "missing" ? [] : null);
    }
  }
  workspace();
  fs.appendFileSync(at("content/tasks/comments/T-0001.jsonl"), '{"id":"C-2",\n');
  const half = await load("T-0001");
  assert.deepEqual([half.comments!.length, half.partial], [1, [{ name: "Comments", reason: "One line of content/tasks/comments/T-0001.jsonl can't be read. The others are shown." }]], "a damaged line is not passed over in silence");
  const left = "content/.trash/tasks/comments/T-0001.jsonl";
  put(left, "torn\ntorn, too\n");
  assert.deepEqual((await load("T-0001")).partial.map((p) => p.reason), [`2 lines of ${left} can't be read. The others are shown.`, half.partial[0]!.reason], "nor one that a restore left in the trash");
  fs.rmSync(at("content/tasks/comments/T-0001.jsonl"));
  const torn = await load("T-0001");
  assert.deepEqual([torn.comments, torn.partial.map((p) => p.reason)], [null, [`2 lines of ${left} can't be read.`]], "with no other comment it is not known that there are none");
  workspace();
  fs.mkdirSync(at(left), { recursive: true });
  const shut = await load("T-0001"), refused = `${left} can't be read: the system says EISDIR. Check the file, then retry.`;
  assert.deepEqual([shut.comments!.length, shut.partial.map((p) => p.reason)], [1, [`${refused} The others are shown.`]], "the file that is meant is named, and what can be read is shown");
  fs.rmSync(at("content/tasks/comments/T-0001.jsonl"));
  const none = await load("T-0001");
  assert.deepEqual([none.comments, none.partial.map((p) => p.reason)], [null, [refused]]);
  fs.rmSync(at("content/.trash"), { recursive: true });
  // Read in the moment in which another program has emptied it and not yet written it: damaged, until the next reading.
  workspace();
  const whole = fs.readFileSync(at("content/tasks/T-0001-task.md"), "utf8");
  put("content/tasks/T-0001-task.md", "");
  assert.ok((await load("T-0001")).task.broken);
  const reading = load("T-0001");
  setTimeout(() => put("content/tasks/T-0001-task.md", whole), 20);
  assert.equal((await reading).task.broken, undefined, "it is read once more before it is called damaged");
  put("content/tasks/T-0001-task.md", "");
  for (const [ms, which] of [[-5000, "one that has been so for longer"], [60_000, "one with a date in the future"]] as const) {
    put("content/tasks/T-0001-task.md", "");
    fs.utimesSync(at("content/tasks/T-0001-task.md"), new Date(Date.now() + ms), new Date(Date.now() + ms));
    const old = load("T-0001");
    const written = new Promise<void>((done) => setTimeout(() => done(put("content/tasks/T-0001-task.md", whole)), 20));
    assert.ok((await old).task.broken, `${which} costs no wait`);
    await written;
  }
  // Kept back by the system is not damaged: there is nothing to repair in the file.
  workspace();
  fs.rmSync(at("content/tasks/T-0001-task.md"));
  fs.mkdirSync(at("content/tasks/T-0001-task.md"));
  assert.match((await load("T-0001")).partial[0]!.reason, /the system says EISDIR\. Check the file; until then it can't be changed here\.$/);
  workspace();
  put("content/.trash/tasks", "");
  assert.equal((await load("T-0001")).task.title, "Mine", "a trash that can't be read is no fault of a task that is there");
  workspace();
  put("content/tasks/T-0001-task.md", "---\nid: T-0001\ntitle: [\n---\n");
  assert.deepEqual(names(await load("T-0001")), ["content/tasks/T-0001-task.md"]);
  for (const folder of ["content/tasks", "content/.trash/tasks"]) {
    workspace();
    fs.rmSync(at(folder), { recursive: true, force: true });
    put(folder, "");
    const failed = await load("T-0009");
    assert.deepEqual([failed.missing, failed.error?.name], [undefined, "Task"], `${folder} can't be read: the task is not said to be deleted`);
  }
});

test("the checklist in the notes", () => {
  const notes = notesOf(`\n${NOTES}`);
  assert.deepEqual(checklistOf(notes), [{ text: "One", done: true }, { text: "Two", done: false }]);
  assert.match(tick(notes, 1, { text: "Two", done: false })!, /- \[x\] Two$/);
  assert.equal(tick(notes, 1, { text: "Three", done: false }), null, "another item stands there by now");
  assert.equal(tick(notes, 0, { text: "One", done: false }), null, "somebody else has ticked it");
  assert.deepEqual(checklistOf("```\n- [ ] code\n```\n- [ ] real"), [{ text: "real", done: false }]);
  assert.equal(withoutChecklist(notes), "## Brief\n\nDo it.");
  assert.equal(withoutChecklist("Before\n\n- [ ] a\n- [x] b\n\nAfter"), "Before\n\nAfter");
  assert.equal(withoutChecklist("- [ ] a"), "");
  assert.equal(withoutChecklist("## List\n- [ ] a\n\nAnd more"), "## List\n\nAnd more", "a heading with text left under it stays");
  for (const whole of ["## A\n- [ ] a\n## B\n- [ ] b", "- [ ] a\n  more about a\n- [ ] b", "- [ ] a\n  more about a", "- [ ] See [[plans/may|May]]", "- [ ] See [the log](../log.md)", "- [ ] See [the log][1] of `x`\n\n[1]: ../log.md", "[1]: ../log.md\n\n- [ ] See [the log][1]", "> [1]: ../log.md\n\n- [ ] See [the log][1]", "- [ ] See [The  log]\n\n[the log]: ../log.md", "- [ ] ``a`b`` [x](../b.md) ``c``", "- [ ] ![A picture](https://example.com/a.png)", "- [ ] [![A picture](https://example.com/a.png)](https://example.com)"]) assert.equal(withoutChecklist(whole), whole, "nothing is lost");
  for (const said of ["- [ ] See [the log](https://example.com)", "- [ ] Run `x` **now**\n- [ ] b", "- [ ] Turn `[a](b)` and `[[c]]` into links", "- [ ] https://example.com/a", '- [ ] [a](https://example.com "A title")', "- [ ] [a](<https://example.com>)", "- [ ] [PR [draft]](https://example.com)", "- [ ] [P1][API] Pay out", "- [ ] [P1] Pay out", "- [ ] https://example.com/s?f[a][b]=x"]) assert.equal(withoutChecklist(said), "", "the list says all of it");
  assert.deepEqual(linksIn("See [the `x` log](https://example.com/a_(b)), http://example.com/c?d=1. Not `https://example.com/code`, [[plans/may]] or [this](javascript:alert)"), [
    { label: "the x log", href: "https://example.com/a_(b)" }, { label: "example.com/c?d=1", href: "http://example.com/c?d=1" },
  ]);
  // An address leads where it was written to: only what belongs to the sentence around it goes.
  for (const address of ["https://example.com/wiki/Foo_(bar)", "https://example.com/app#/view?_g=(time:(from:now-15m))", "https://example.com/o'brien", "https://example.com/s?f[status]=open", "https://example.com/a/"]) {
    for (const [before, after] of [["", ""], ["(", ")."], ["**", "**"], ["~~", "~~"], ["“", "”"], ["See [", "], or not"], ["'", "'!"]]) {
      assert.deepEqual(linksIn(before + address + after), [{ label: address.slice(8), href: address }], before + address + after);
    }
    if (!address.includes("[")) assert.deepEqual(linksIn(`[a [b]](${address} "c")`), [{ label: "a [b]", href: address }]);
  }
  assert.equal(plainOf("See [the log](https://example.com/a_(b)) first"), "See the log first");
  // Code stands as it was written: a command or a path without some of its signs is another one.
  for (const code of ["**/dist/**", "[[ -f .env ]] && source .env", "handlers[name](event)", "[a](https://example.com)", "[[c]]", "$1 $&"]) {
    assert.deepEqual([plainOf(`Run \`${code}\` **now**`), linksIn(`Run \`${code}\``)], [`Run ${code} now`, []]);
    assert.equal(withoutChecklist(`- [ ] Run \`${code}\``), "", "the list says all of it");
  }
  assert.equal(plainOf("`2**10` and `2**20`, ``a`b``, `` `c` ``"), "2**10 and 2**20, a`b, `c`");
  assert.deepEqual(linksIn("[![a](https://example.com/a.png)](https://example.com/b)").map((link) => link.href), ["https://example.com/a.png", "https://example.com/b"]);
  assert.deepEqual(linksIn("[a](https://example.com/a_\\(b\\)) and https://..."), [{ label: "a", href: "https://example.com/a_(b)" }]);
  assert.equal(plainOf("[PR [draft]](https://example.com) first"), "PR [draft] first");
  assert.deepEqual(["See [the log](https://example.com) of [[plans/may|May]]", "Run `x` **now**", "a_b * c"].map(plainOf), ["See the log of May", "Run x now", "a_b * c"]);
});

test("the form of a task, there and back", () => {
  const form = formOf({ body: "\nText\n", labels: ["a", "b"], refs: ["x", "y"], jira: "ABC-1" });
  assert.deepEqual([form.notes, form.labels, form.refs, form.jira, form.estimate], ["Text", "a, b", "x\ny", "ABC-1", ""]);
  assert.deepEqual(patchOf({ labels: " a, ,c,a", refs: "", jira: " ", notes: "New", links: "one\n\ntwo " }), { labels: ["a", "c"], refs: null, jira: null, body: "New", links: ["one", "two"] });
});

test("changes go out one after another, and none replaces what nobody here has seen", async () => {
  workspace();
  const route = await import("../app/api/tasks/[id]/route");
  const comments = await import("../app/api/tasks/[id]/comments/route");
  const { changeTask, ChangedElsewhere, setProperty } = await import("../components/tasks/task/change-task");
  const { addTaskComment, ApiError, deleteTask, patchTask } = await import("../lib/tasks-client");
  const { taskStore } = await import("../lib/data/tasks");
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const [, id, sub] = /^\/api\/tasks\/([^/]+)(?:\/(\w+))?$/.exec(url)!;
    const headers = { ...(init.headers as Record<string, string>), host: "localhost:38472", origin: "http://localhost:38472" };
    const answer = (sub ? comments : route) as unknown as Record<string, (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>>;
    return answer[init.method!]!(new Request(`http://localhost:38472${url}`, { ...init, headers }), { params: Promise.resolve({ id: id! }) });
  }) as typeof fetch;
  try {
    const shown = taskStore().get("T-0001")!;
    const now = () => taskStore().get("T-0001")!;
    // Two at once, both from what the page has read.
    await Promise.all([setProperty(shown, "status", "doing", "todo"), setProperty(shown, "priority", "p1", undefined)]);
    assert.deepEqual([now().status, now().priority], ["doing", "p1"]);
    // Somebody else changes the title: a change of the date stands beside it.
    taskStore().update("T-0001", { title: "Theirs" });
    await setProperty(shown, "due", "2026-12-24", undefined);
    assert.deepEqual([now().title, now().due], ["Theirs", "2026-12-24"]);
    // Two dates, one right after the other: the second is over the one on its way. An older one of somebody else's is neither.
    await Promise.all([setProperty(shown, "due", "2026-12-27", "2026-12-24"), setProperty(shown, "due", "2026-12-28", "2026-12-24", "2026-12-27")]);
    assert.equal(now().due, "2026-12-28");
    // Somebody else changes the date too: ours is refused, and the next change still goes out.
    taskStore().update("T-0001", { due: "2026-12-31" });
    const refused = setProperty(shown, "due", "2026-12-25", "2026-12-24");
    const next = setProperty(shown, "project", null, "ATLAS");
    await assert.rejects(refused, ChangedElsewhere);
    await next;
    assert.deepEqual([now().due, now().project], ["2026-12-31", undefined]);
    // Two ticks at once, in one text.
    const item = (i: number) => checklistOf(notesOf(shown.body))[i]!;
    await Promise.all([0, 1].map((i) => changeTask(shown, (t) => ({ body: tick(notesOf(t.body), i, item(i))! }))));
    assert.deepEqual(checklistOf(notesOf(now().body)).map((c) => c.done), [false, true]);

    // An agent's task.
    const before = fs.readFileSync(at("content/tasks/T-0002-task.md"), "utf8");
    const no = (e: unknown) => e instanceof ApiError && e.status === 403 && /agent's task/.test(e.message);
    for (const patch of [{ status: "done" }, { owner: "me" as const }, { body: "x" }]) await assert.rejects(patchTask("T-0002", patch, taskStore().get("T-0002")!.updated), no);
    await assert.rejects(patchTask("T-0002", { status: "done" }), no);
    await assert.rejects(deleteTask("T-0002"), no);
    assert.equal(fs.readFileSync(at("content/tasks/T-0002-task.md"), "utf8"), before);
    assert.equal((await addTaskComment("T-0002", "Please hurry.")).author.kind, "me");
  } finally {
    globalThis.fetch = real;
  }
});
