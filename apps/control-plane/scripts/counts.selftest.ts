// @selftest react-server
// GET /api/counts on a made-up workspace (lib/data/counts.ts):
//   - its numbers are the Review queue's, the Tasks list's and the run history's;
//   - a change in a file shows in the next answer;
//   - Inbound is never fetched: what isn't loaded makes waiting "at least" and is named;
//   - a source that can't be read is null and named without a path, never 0;
//   - past days count an item until the first closing that is known;
//   - a kept result is dropped after 30 seconds, and one with a source that failed isn't kept.
// Temp workspace and a stub gh (DODD_GH_BIN) only; nothing reaches GitHub.
//
//   node --conditions=react-server --import tsx scripts/counts.selftest.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { calmZone } from "./lib/calm-zone";

const workspace = fs.mkdtempSync(path.join(tmpdir(), "dodd-counts-"));
const ghDir = fs.mkdtempSync(path.join(tmpdir(), "dodd-counts-gh-"));
const ghCalls = path.join(ghDir, "calls.log");
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0", TZ: calmZone(), DODD_GH_BIN: path.join(ghDir, "fake-gh.mjs"), GH_TOKEN: "tok-selftest" });
for (const key of ["DODD_STAGING", "DODD_WORKSPACE", "DODD_GH_ACCOUNTS"]) delete process.env[key];
fs.writeFileSync(process.env.DODD_GH_BIN!, `import fs from "node:fs";\nfs.appendFileSync(${JSON.stringify(ghCalls)}, process.argv.slice(2).join(" ") + "\\n");\nconsole.log("[]");\n`);

const at = (rel: string) => path.join(workspace, rel);
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), typeof text === "string" ? text : JSON.stringify(text, null, 1));
};

let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`OK   ${name}`); };

async function main() {
  put("dodd.config.yaml", "moduleRoots: [mods]\njobs:\n  nightly:\n    enabled: true\n");
  put("mods/feed/dodd.module.yaml", "name: feed\ncontributes:\n  inbound:\n    - { id: feed, label: The feed, reader: rows-file, renderer: github, cache: feed.json }\n");
  put("mods/feed/jobs/nightly/config.yaml", 'name: nightly\ndescription: Made up.\nfrequency: daily\ntime: "03:00"\ntimezone: UTC\ndisplay: { name: "Nightly", label: "N", color: "#22d3ee" }\nrunner: node\nexec:\n  command: node\n  args: ["run.mjs"]\n  base: job\nallowedTools: []\nmodel: none\ntimeoutMin: 5\nenabled: false\nmanagedBy: jobs\ningestsExternalContent: false\noutput: ops-runs/nightly.md\n');
  // A tab only a fetch can fill: nothing here ever loads it.
  put("mods/remote/dodd.module.yaml", 'name: remote\ncontributes:\n  inbound:\n    - { id: pulls, label: Pull requests, reader: gh-search, renderer: github }\n');
  // Another that was read a moment ago: its provider says `cached: false` of it, as the one for GitHub does.
  put("mods/fresh/dodd.module.yaml", 'name: fresh\ndashboardProvider: { version: 1, entry: dist/provider.cjs }\ncontributes:\n  inbound:\n    - { id: fresh, label: Read just now, reader: gh-search, renderer: github }\n    - { id: early, label: Nothing read, reader: gh-search, renderer: github }\n');
  put("mods/fresh/package.json", { name: "fresh" });
  put("mods/fresh/dist/provider.cjs", "const read = (id) => ({ rows: [], cached: false, ...(id === 'fresh' ? { fetchedAt: new Date().toISOString() } : {}) });\nexports.version = 1;\nexports.createDashboardProvider = () => ({ readSource: async (id) => read(id), cachedSource: read });\n");
  put("mods/feed/jobs/nightly/run.mjs", "");
  put("mods/feed/jobs/broken/config.yaml", "name: broken\n");
  put(".dodd/cache/feed.json", { fetchedAt: new Date().toISOString(), rows: [{ source: "feed", srcLabel: "The feed", type: "deploy", key: "deploy-1", title: "Approve the deploy", age_iso: new Date().toISOString(), decision: { kind: "approval", label: "Approve" } }] });
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n");

  const tasks = await import("@dodd/tasks");
  const { countScope } = await import("@dodd/tasks/selectors");
  const { workspaceToday } = await import("@/lib/data/tasks");
  const { getJobsService } = await import("@/lib/jobs");
  const { loadReviewQueue } = await import("@/lib/data/review-queue");
  const { waitingOf } = await import("@/lib/review-queue");
  const { GET } = await import("@/app/api/counts/route");
  const stateDir = at(".dodd"), store = tasks.openTaskStore({ contentDir: at("content"), stateDir });

  const late = store.create({ title: "Late", project: "AA", due: "2020-01-01" });
  store.create({ title: "Today", project: "BB", due: workspaceToday(), owner: "ai" });
  const ask = (question: string, ref: string) => tasks.askDecision(stateDir, { question, options: ["Yes", "No"], asked_by: { kind: "task", ref } }, { resolveTask: tasks.taskResolver(store) });
  const open = ask("Use the new port?", late.id), answered = ask("Already answered?", late.id);
  tasks.claimAnswer(stateDir, answered.id, { choice: "Yes", expected: "unanswered", requestId: "click-0001" });

  const runs = getJobsService().store;
  const ran = (status: "success" | "failed", ago: number) => {
    const startedAt = new Date(Date.now() - ago).toISOString();
    runs.finishRun(runs.startRun({ jobName: "nightly", trigger: "cron", startedAt }), { status, endedAt: startedAt });
  };
  ran("failed", 3 * 86_400_000);

  const counts = async () => {
    const res = await GET();
    assert.equal(res.status, 200);
    return (await res.json()) as import("@dodd/tasks/counts").Counts;
  };

  await check("waiting is the Review queue's count, and the project rows and kinds add up to it", async () => {
    const c = await counts(), queue = await loadReviewQueue({ inbound: "cached" });
    assert.equal(c.total.waiting.now, queue.count);
    assert.equal(c.total.waiting.now, 2, "the question and the request in Inbound");
    const unfiled = waitingOf(queue).filter((i) => !i.project).length;
    assert.equal(c.projects.reduce((n, p) => n + p.waiting.now!, 0) + unfiled, c.total.waiting.now);
    assert.equal(c.detail.waitingByKind.reduce((n, k) => n + k.count, 0), c.total.waiting.now);
    assert.equal(c.total.waiting.pastPartial, true, "lesson changes, activation and Inbound keep nothing closed");
    assert.equal(c.projects.find((p) => p.key === "AA")!.decided, 1);
    assert.deepEqual(c.unread.map((u) => u.source).sort(), ["inbound", "inbound", "jobs"], "the tabs never loaded and the broken job definition");
  });

  await check("overdue and due today are the Tasks list's, and failing is the run history's", async () => {
    const c = await counts(), list = store.list(), today = workspaceToday();
    assert.deepEqual([c.total.open.now, c.total.overdue.now, c.total.dueToday.now], [countScope(list, "open", today), countScope(list, "overdue", today), countScope(list, "due-today", today)]);
    assert.deepEqual(c.detail.dueToday, { agent: 1, tomorrow: 0 });
    assert.equal(c.total.failingJobs.now, 1);
    assert.equal(c.total.failingJobs.partial, true, "a job that doesn't load may be failing too");
    assert.equal(c.total.failingJobs.yesterday, 1);
    assert.equal(c.detail.latestFailure!.label, "Nightly");
    assert.deepEqual(c.projects.map((p) => p.key), ["AA", "BB"]);
  });

  await check("a change in a file shows in the next answer", async () => {
    await new Promise((r) => setTimeout(r, 2_100)); // past the time in which a change could hide behind the same date
    assert.equal((await counts()).total.waiting.now, 2);
    tasks.claimAnswer(stateDir, open.id, { choice: "No", expected: "unanswered", requestId: "click-0002" });
    ran("success", 0);
    store.update(late.id, { status: "done" });
    const c = await counts();
    assert.deepEqual([c.total.waiting.now, c.total.overdue.now, c.total.failingJobs.now], [1, 0, 0]);
    assert.equal(c.projects.find((p) => p.key === "AA")!.decided, 2);
  });

  await check("Inbound is never fetched: what isn't loaded is named, and waiting is at least", async () => {
    const c = await counts();
    assert.equal(fs.existsSync(ghCalls), false, "gh was called");
    assert.equal(c.total.waiting.partial, true);
    assert.deepEqual(c.unread.filter((u) => u.source === "inbound").map((u) => u.reason), ["Nothing read isn't loaded yet.", "Pull requests isn't loaded yet."], "and one that was read just now is loaded");
  });

  await check("with settings or a pack's folder that can't be read, waiting is at least, and it is exact again without a new date", async () => {
    const { recheckContributions } = await import("../lib/data/contributions");
    const settings = fs.readFileSync(at("dodd.config.yaml"), "utf8"), away = ["remote", "fresh"], hidden = at("away");
    const waiting = async (anew = true) => { if (anew) recheckContributions(); const c = await counts(); return [c.total.waiting.now, c.total.waiting.partial, c.unread.filter((u) => u.source === "inbound").map((u) => u.reason)]; };
    // Only the source whose request waits, so that nothing else makes the number a lower bound.
    fs.mkdirSync(hidden);
    for (const name of away) fs.renameSync(at(`mods/${name}`), path.join(hidden, name));
    const manifest = at("mods/feed/dodd.module.yaml"), kept = `${manifest}.kept`, access = fs.accessSync;
    try {
      assert.deepEqual(await waiting(), [1, false, []]);
      put("dodd.config.yaml", "moduleRoots: [mods\n");
      assert.deepEqual(await waiting(), [0, true, ["dodd.config.yaml can't be used, so the sources of the packs aren't known. Correct the file, then retry."]], "the menu shows a dash, not nothing");
      put("dodd.config.yaml", settings);
      assert.deepEqual(await waiting(false), [1, false, []], "repaired: never exact while the request is still missing");
      fs.renameSync(manifest, kept);
      fs.accessSync = (file, mode) => {
        if (path.resolve(String(file)) === path.resolve(manifest)) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
        access(file, mode);
      };
      assert.deepEqual(await waiting(), [0, true, ["The folder or file of a pack or module isn't there or can't be read, so its sources may be missing. Put it back or allow Dodd to read it, then retry."]]);
      fs.accessSync = access;
      fs.renameSync(kept, manifest);
      assert.deepEqual(await waiting(false), [1, false, []], "readable again, with the date it had");

      // A folder that isn't there reads as "nothing installed": the settings name it, so it is a fault.
      const gone = ["The folder or file of a pack or module isn't there or can't be read, so its sources may be missing. Put it back or allow Dodd to read it, then retry."];
      fs.renameSync(at("mods"), at("mods-away"));
      try {
        assert.deepEqual(await waiting(), [0, true, gone], "the folder that moduleRoots names is gone");
        fs.symlinkSync(at("nowhere"), at("mods"), "junction");
        assert.deepEqual(await waiting(), [0, true, gone], "it is a link to nowhere");
        fs.rmSync(at("mods"));
      } finally {
        fs.renameSync(at("mods-away"), at("mods"));
      }
      assert.deepEqual(await waiting(false), [1, false, []], "back: exact with the request in it, never without");
      fs.symlinkSync(at("nowhere"), at("mods/lost"), "junction");
      try {
        assert.deepEqual(await waiting(), [1, true, gone], "one module of it is a link to nowhere");
      } finally {
        fs.rmSync(at("mods/lost"));
      }
      fs.mkdirSync(at("mods/notes"));
      put("mods/read-me.txt", "No module.");
      assert.deepEqual(await waiting(false), [1, false, []], "a folder without a manifest and a plain file are no fault");
      fs.rmSync(at("mods/notes"), { recursive: true });
      fs.rmSync(at("mods/read-me.txt"));
      // A pack that this PC never had: the shared list names it, and that is no fault.
      put("dodd.config.yaml", settings.replace("[mods]", "[mods, packs/acme/modules]"));
      assert.deepEqual(await waiting(), [1, true, gone], "a pack that no list knows");
      put("dodd.packs.lock.json", { schema: "dodd.packs.lock/2", packs: { acme: { version: "1.0.0", source: "local", origin: "adopted", modules: ["acme-mail"], artifact: { algorithm: "sha256", digest: "0".repeat(64), bytes: 1 } } } });
      try {
        assert.deepEqual(await waiting(), [1, false, []], "a pack of another computer");
        fs.mkdirSync(at("packs"));
        fs.symlinkSync(at("nowhere"), at("packs/acme"), "junction");
        assert.deepEqual(await waiting(), [1, true, gone], "the same with a link that shows that it was here");
      } finally {
        fs.rmSync(at("dodd.packs.lock.json"));
        fs.rmSync(at("packs"), { recursive: true, force: true });
      }
    } finally {
      fs.accessSync = access;
      if (fs.existsSync(kept)) fs.renameSync(kept, manifest);
      put("dodd.config.yaml", settings);
      for (const name of away) fs.renameSync(path.join(hidden, name), at(`mods/${name}`));
      fs.rmdirSync(hidden);
      recheckContributions();
    }
  });

  await check("a provider whose file couldn't be read for a moment loads again, without a new date of a module", async () => {
    const { contributions, recheckContributions } = await import("../lib/data/contributions");
    const file = at("mods/fresh/dist/provider.cjs"), manifest = at("mods/fresh/dodd.module.yaml"), looked = () => { recheckContributions(); const { providers, problems } = contributions(); return [Boolean(providers.fresh), problems.inbound.some((p) => /provider could not load/.test(p))]; };
    assert.deepEqual(looked(), [true, false]);
    fs.renameSync(file, `${file}.kept`);
    fs.utimesSync(manifest, new Date(), new Date()); // the modules are read again
    try {
      assert.deepEqual(looked(), [false, true]);
    } finally {
      fs.renameSync(`${file}.kept`, file);
    }
    assert.deepEqual(looked(), [true, false]);
  });

  await check("a source that can't be read is null and named without a path", async () => {
    // Node's folder watcher on Linux throws where nobody can catch it when a folder under it becomes a file.
    (await import("../lib/content-watch")).closeContentWatchers();
    fs.renameSync(at("content/tasks"), at("content/tasks-away"));
    fs.writeFileSync(at("content/tasks"), "not a folder");
    try {
      const c = await counts();
      assert.equal(c.total.open.now, null);
      assert.equal(c.detail.dueToday, null);
      assert.ok(c.unread.some((u) => u.source === "tasks"));
      assert.equal(JSON.stringify(c.unread).includes(workspace.split(path.sep).pop()!), false);
    } finally {
      fs.rmSync(at("content/tasks"));
      fs.renameSync(at("content/tasks-away"), at("content/tasks"));
    }
  });

  // The store asks whether the folder exists, and is told no when it may not look. Windows has no chmod, and root may look everywhere.
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    await check("a tasks folder that can't be reached is unknown, not 0; only one that isn't there is empty", async () => {
      (await import("../lib/content-watch")).closeContentWatchers();
      const mode = fs.statSync(at("content")).mode & 0o777;
      fs.chmodSync(at("content"), 0);
      try {
        const c = await counts();
        assert.deepEqual([c.total.open.now, c.total.overdue.now, c.total.dueToday.now, c.flow], [null, null, null, null]);
        assert.ok(c.unread.some((u) => u.source === "tasks"));
      } finally {
        fs.chmodSync(at("content"), mode);
      }
      fs.renameSync(at("content/tasks"), at("content/tasks-away"));
      try {
        const c = await counts();
        assert.deepEqual([c.total.open.now, c.total.overdue.now], [0, 0]);
        assert.ok(!c.unread.some((u) => u.source === "tasks"));
      } finally {
        fs.renameSync(at("content/tasks-away"), at("content/tasks"));
      }
    });
  }

  await check("a damaged approval record is named, and one that isn't there is not", async () => {
    const { activationsFile } = await import("@dodd/lessons");
    const { stateFile } = await import("@dodd/activation");
    for (const [file, source] of [[activationsFile(workspace), "lesson"], [stateFile(workspace), "activation"]]) {
      const named = async () => (await counts()).unread.some((u) => u.source === source);
      assert.equal(await named(), false, `${source}: not approved yet`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "{");
      try {
        assert.equal(await named(), true, `${source}: damaged`);
      } finally {
        fs.rmSync(file);
      }
    }
  });

  // ---- closing times of the past, and what a kept result may still say

  const { loadCounts } = await import("@/lib/data/counts");
  const { createProjectContextService } = await import("@dodd/project-context");
  /** Noon-independent: a whole number of days before now. */
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const json = (rel: string) => JSON.parse(fs.readFileSync(at(rel), "utf8"));
  const rewrite = (rel: string, change: (text: string) => string) => fs.writeFileSync(at(rel), change(fs.readFileSync(at(rel), "utf8")));
  /** Gives every file and folder the same old date, so the stamp is the same as long as no file is added or removed. */
  const old = new Date(Date.now() - 60_000);
  const quiet = (dir = workspace) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) quiet(path.join(dir, e.name));
      else fs.utimesSync(path.join(dir, e.name), old, old);
    }
    fs.utimesSync(dir, old, old);
  };
  /** A result that the next call would reuse. Twice: the first read may rewrite the lesson index. */
  const kept = async () => {
    quiet();
    await loadCounts(new Date(Date.now() + 60_000));
    quiet();
    await counts();
    quiet();
    return counts();
  };

  await check("past days: each kind waits from its opening until the first closing that is known", async () => {
    const before = await counts();
    assert.deepEqual(before.total.waiting.days.slice(0, -1), Array(13).fill(0), "everything so far was opened today");

    const beta = store.create({ title: "Beta", project: "BB" });
    // Asked by an older Dodd (no bound task): the answer named the task it went to. Changed after its first answer.
    put(".dodd/decisions/Q-selftest01.json", { id: "Q-selftest01", question: "Which way?", options: ["Left", "Right"], allow_other: false, asked_by: { kind: "task", ref: late.id }, created: daysAgo(10), answer: { choice: "Right", at: daysAgo(2), task_id: beta.id } });
    fs.appendFileSync(at(`.dodd/activity/${daysAgo(6).slice(0, 7)}.jsonl`) , `${JSON.stringify({ at: daysAgo(6), kind: "decision.answered", ref: "Q-selftest01", title: "Which way?", actor: "dashboard" })}\n`);
    const draft = { title: "Read the file first", summary: "Read it before writing.", category: "topic" };
    const candidate = (cid: string, more: object) => ({ cid, source: { path: "content/x.md" }, draft, created: daysAgo(10), ...more });
    put(".dodd/lessons/queue.json", { version: 1, seen: {}, recurrences: {}, escalations: {}, memoryBaseline: null, items: [
      candidate("c-taken", { status: "rejected", admittedAt: daysAgo(9), decidedAt: daysAgo(7) }),
      candidate("c-gone", { status: "expired", admittedAt: daysAgo(8), expiredAt: daysAgo(4), expiredFrom: "pending" }),
      candidate("c-held", { status: "expired", expiredAt: daysAgo(4), expiredFrom: "deferred" }),
    ] });
    // Two ideas marked done yesterday: one had become a task six days ago, one an issue at a time nobody kept.
    const made = store.create({ title: "Build the idea", project: "AA" });
    const taskFile = `content/tasks/${fs.readdirSync(at("content/tasks")).find((f) => f.startsWith(made.id))}`;
    rewrite(taskFile, (t) => t.replace(/^created:.*$/m, `created: ${daysAgo(6)}`));
    const idea = (cid: string, more: object) => ({ cid, source: { path: "content/x.md" }, draft, created: daysAgo(10), ...more });
    put(".dodd/proposals/queue.json", { version: 1, seen: {}, items: [
      idea("p-task", { status: "done", decided: daysAgo(1), outcome: { was: "task", ref: made.id } }),
      idea("p-issue", { status: "done", decided: daysAgo(1), outcome: { was: "issue", ref: "https://example.invalid/1" } }),
    ] });
    // An update of two files, applied three days ago.
    put("content/projects/aa/one.md", "# One\n");
    put("content/projects/aa/two.md", "# Two\n");
    put("project-context.yaml", { version: 1, sources: [{ id: "one", path: "projects/aa/one.md", owner: "AA" }, { id: "two", path: "projects/aa/two.md", owner: "AA" }], projects: {}, discover: { frontmatter: false } });
    const service = createProjectContextService({ workspaceRoot: workspace });
    const hash = (rel: string) => createHash("sha256").update(fs.readFileSync(at(rel), "utf8")).digest("hex");
    const set = service.proposeRelatedUpdate({ project: "AA", reason: "Both say more", files: ["one", "two"].map((id) => ({ sourceId: id, expectedDigest: hash(`content/projects/aa/${id}.md`), text: "# More\n" })) });
    service.applyRelatedUpdate({ project: "AA", proposalId: set.id, reviewedDigest: set.revisionSetDigest, confirmed: true });
    const record = `.dodd/knowledge-updates/${set.id}.json`, receipt = `.dodd/knowledge-updates/${set.id}.receipt.json`;
    put(record, { ...json(record), createdAt: daysAgo(5) });
    put(receipt, { ...json(receipt), appliedAt: daysAgo(3) });
    // And one declined on the same day.
    const no = service.proposeUpdate({ project: "AA", sourceId: "one", expectedDigest: hash("content/projects/aa/one.md"), text: "# Less\n", reason: "Says less" });
    const args = { project: "AA", proposalId: no.id };
    service.declineUpdate({ ...args, expected: service.getStoredUpdate(args).digest });
    const [noRecord, noReceipt] = ["json", "receipt.json"].map((end) => `.dodd/knowledge-updates/${no.id}.${end}`);
    put(noRecord, { ...json(noRecord), createdAt: daysAgo(5) });
    put(noReceipt, { ...json(noReceipt), declinedAt: daysAgo(3) });

    const c = await counts();
    // By days ago 10..4: question and idea; + candidate 9..8; + expired 8..5; the question until 7; the set and the declined update 5..4.
    assert.deepEqual(c.total.waiting.days.slice(0, -1), [0, 0, 0, 2, 3, 4, 3, 1, 3, 2, 0, 0, 0]);
    const row = (key: string) => c.projects.find((p) => p.key === key)!;
    assert.deepEqual([row("AA").decided, row("BB").decided], [4, 1], "the two questions before, the set and the declined update; the older question by its answer's task");
    assert.deepEqual(c.unread.filter((u) => u.source !== "inbound" && u.source !== "jobs"), []);

    // An idea that the weekly limit held back waited only since it was offered; one that is held back still doesn't count.
    const ideas = ".dodd/proposals/queue.json", stored = json(ideas) as { items: object[] };
    put(ideas, { ...stored, items: [...stored.items, idea("p-late", { status: "rejected", admittedAt: daysAgo(6), decided: daysAgo(4) }), idea("p-held", { status: "deferred" })] });
    const heldBack = await counts();
    assert.deepEqual(heldBack.total.waiting.days.slice(0, -1).map((n, i) => n! - c.total.waiting.days[i]!), [0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0]);
    assert.equal(heldBack.total.waiting.now, c.total.waiting.now);
    put(ideas, stored);

    // A round of questions is one item, until its last question was decided; the first time of an answer that was changed isn't kept.
    const round = (id: string, questions: object[], more: object = {}) => put(`.dodd/decisions/${id}.json`, { schema: 1, id, title: "How it starts", settles: "The start.", project: "BB", asked_by: { kind: "session", ref: "someone" }, created: daysAgo(10), questions: questions.map((q, i) => ({ id: `${i + 1}`, question: "Which way?", kind: "text", ...q })), ...more });
    const answered = (n: number, more: object = {}) => ({ answer: { text: "Left", at: daysAgo(n), by: "me", ...more } }), dropped = { at: daysAgo(6), reason: "No longer needed", by: "me" };
    round("R-closed", [answered(8), answered(6), answered(2, { changed: true })]);
    round("R-dismissed", [{ withdrawn: dropped }], { withdrawn: dropped });
    const more = await counts();
    assert.deepEqual(more.total.waiting.days.slice(0, -1).map((n, i) => n! - c.total.waiting.days[i]!), [0, 0, 0, 2, 2, 2, 2, 0, 0, 0, 0, 0, 0]);
    assert.equal(more.projects.find((p) => p.key === "BB")!.decided, 2, "one that was dismissed without an answer decided nothing");
    assert.equal(more.total.waiting.now, c.total.waiting.now);
    round("R-closed", [answered(2), {}], { created: daysAgo(3) });
    const open = await counts();
    assert.equal(open.total.waiting.now, c.total.waiting.now! + 1, "it waits as long as one question does");
    assert.equal(open.projects.find((p) => p.key === "BB")!.decided, 1, "and isn't decided work before that");
    for (const id of ["R-closed", "R-dismissed"]) fs.rmSync(at(`.dodd/decisions/${id}.json`));
  });

  await check("a pack's file that can't be read any more is named at once, also while its module is in use and the result was kept; so is its return", async () => {
    const manifest = at("mods/feed/dodd.module.yaml"), access = fs.accessSync;
    const shut = (c: import("@dodd/tasks/counts").Counts) => c.unread.some((u) => u.reason.startsWith("The folder or file of a pack or module isn't there or can't be read"));
    assert.equal(shut(await kept()), false);
    fs.accessSync = (file, mode) => {
      if (path.resolve(String(file)) === path.resolve(manifest)) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      access(file, mode);
    };
    try {
      const c = await counts();
      assert.deepEqual([shut(c), c.total.waiting.partial], [true, true], "no date has changed");
    } finally {
      fs.accessSync = access;
    }
    assert.equal(shut(await counts()), false);
  });

  await check("a task file edited in place shows at once; a kept result is read again after 30 seconds", async () => {
    const moves = store.create({ title: "Moves", project: "AA" });
    const question = ask("Where does it belong?", moves.id);
    const file = `content/tasks/${fs.readdirSync(at("content/tasks")).find((f) => f.startsWith(moves.id))}`;
    const byProject = (c: import("@dodd/tasks/counts").Counts) => Object.fromEntries(c.projects.map((p) => [p.key, p.waiting.now]));
    assert.deepEqual(byProject(await kept()), { AA: 1, BB: 0 });
    rewrite(file, (t) => t.replace(/^project:.*$/m, "project: BB"));
    assert.deepEqual(byProject(await counts()), { AA: 0, BB: 1 }, "written in place: the folder's date is the same");

    // A change the stamp can't see: the same files with the same dates.
    await kept();
    rewrite(`.dodd/decisions/${question.id}.json`, (t) => JSON.stringify({ ...JSON.parse(t), withdrawn: { at: daysAgo(0), reason: "x" }, answer: { choice: "(x)", at: daysAgo(0) } }));
    quiet();
    assert.deepEqual(byProject(await counts()), { AA: 0, BB: 1 }, "kept");
    assert.deepEqual(byProject(await loadCounts(new Date(Date.now() + 31_000))), { AA: 0, BB: 0 });
  });

  await check("the lesson hooks' log and session state don't make it read again", async () => {
    put(".dodd/lessons/fired.jsonl", "{}\n");
    put(".dodd/lessons/sessions/one.json", "{}");
    const now = (await kept()).total.waiting.now!;
    rewrite(".dodd/proposals/queue.json", (t) => t.replace('"done"', '"pending"'));
    quiet();
    fs.appendFileSync(at(".dodd/lessons/fired.jsonl"), "{}\n");
    put(".dodd/lessons/sessions/two.json", "{}");
    assert.equal((await counts()).total.waiting.now, now, "kept");
    assert.equal((await loadCounts(new Date(Date.now() + 31_000))).total.waiting.now, now + 1);
  });

  await check("a store that couldn't be read is read on the next call; a damaged record isn't", async () => {
    const ideas = ".dodd/proposals/queue.json", good = fs.readFileSync(at(ideas), "utf8");
    put(".dodd/decisions/Q-damaged001.json", "not json");
    const now = (await kept()).total.waiting.now!;
    // A damaged question is named, and the result is kept.
    rewrite(ideas, (t) => t.replace('"pending"', '"done"'));
    quiet();
    const damaged = await counts();
    assert.equal(damaged.total.waiting.now, now, "kept");
    assert.ok(damaged.unread.some((u) => u.source === "question"));
    // A store that can't be read at all is read again, though no file looks changed.
    fs.writeFileSync(at(ideas), "not json");
    quiet();
    const broken = await loadCounts(new Date(Date.now() + 31_000));
    assert.ok(broken.unread.some((u) => u.source === "proposal"));
    assert.equal(broken.total.waiting.partial, true);
    fs.writeFileSync(at(ideas), good);
    quiet();
    const mended = await counts();
    assert.equal(mended.unread.some((u) => u.source === "proposal"), false);
    assert.equal(mended.total.waiting.now, now);
  });

  await check("feedback reports: the list, its count and the shared counts agree with none, one and twenty; keeping, rejecting and the past days count too", async () => {
    const feedback = await import("@dodd/tasks/feedback"), folder = at(".dodd/feedback"), agent = { who: "agent", label: null, session: null } as const;
    const add = (days = 0, who: object = agent) => feedback.addFeedback(stateDir, feedback.parseNewFeedback({ kind: "idea", happened: "Made up" }), who as never, null, new Date(daysAgo(days)));
    const decide = (r: { id: string }, action: "keep" | "reject", days = 0) => feedback.decideFeedback(stateDir, r.id, action, feedback.feedbackDigest(feedback.getFeedback(stateDir, r.id)!), new Date(daysAgo(days)));
    const start = await kept(), base = start.total.waiting.now!;
    /** How many wait, by the list, its count, the shared count and its kinds: always one number. */
    const waiting = async (c?: Awaited<ReturnType<typeof counts>>) => {
      const queue = await loadReviewQueue({ inbound: "cached" }), shared = c ?? (await counts()), n = queue.items.filter((i) => i.kind === "feedback").length;
      assert.deepEqual([queue.count - base, shared.total.waiting.now! - base, shared.detail.waitingByKind.find((k) => k.kind === "feedback")?.count ?? 0], [n, n, n]);
      return n;
    };
    assert.deepEqual([await waiting(start), fs.existsSync(folder)], [0, false], "no folder, and none is made");
    const first = add(5);
    assert.equal(await waiting(), 1);
    add(5, { who: "me", label: null, session: null });
    assert.equal(await waiting(), 1, "the owner's own doesn't wait");
    const more = Array.from({ length: 19 }, () => add());
    assert.equal(await waiting(), 20);
    assert.equal(await waiting(await kept()), 20);
    decide(first, "keep", 2); // written inside its own folder: the one above keeps its date
    fs.utimesSync(folder, old, old);
    assert.equal(await waiting(), 19);
    const days = (await counts()).total.waiting.days, was = start.total.waiting.days;
    assert.deepEqual(days.map((n, i) => n! - was[i]!), [...Array(8).fill(0), 1, 1, 1, 0, 0, 19], "it waited from its day until it was kept");
    for (const r of more) decide(r, "reject");
    assert.equal(await waiting(), 0);
    assert.deepEqual((await counts()).total.waiting.days, days.map((n, i) => (i === 13 ? n! - 19 : n)), "a rejected one is deleted, and with it the days it waited");

    // Damaged: named, and the result is kept. Not allowed: named, and read again though no date has changed.
    const last = add(), file = `.dodd/feedback/${last.id}/report.json`, whole = fs.readFileSync(at(file), "utf8"), named = (c: Awaited<ReturnType<typeof counts>>) => c.unread.filter((u) => u.source === "feedback").map((u) => u.reason);
    assert.deepEqual([await waiting(), named(await kept())], [1, []]);
    fs.writeFileSync(at(file), "{");
    const damaged = await counts();
    assert.deepEqual([named(damaged).length > 0, damaged.total.waiting.now, damaged.total.waiting.partial], [true, base, true]);
    fs.writeFileSync(at(file), whole);
    assert.deepEqual([named(await kept()), await waiting()], [[], 1]);
    const { readFileSync } = fs;
    const refuse = (on: boolean) => {
      fs.readFileSync = on ? ((f: fs.PathOrFileDescriptor, ...rest: []) => { if (path.resolve(String(f)) === path.resolve(at(file))) throw Object.assign(new Error("EACCES: made up"), { code: "EACCES" }); return readFileSync(f, ...rest); }) as typeof fs.readFileSync : readFileSync;
      syncBuiltinESMExports();
    };
    refuse(true);
    try {
      const refused = await loadCounts(new Date(Date.now() + 31_000));
      assert.deepEqual([named(refused).length > 0, refused.total.waiting.now], [true, base]);
      assert.doesNotMatch(JSON.stringify(refused.unread), /EACCES|made up|[A-Za-z]:[\\/]/);
    } finally { refuse(false); }
    assert.deepEqual([named(await counts()), await waiting()], [[], 1], "allowed again: seen at once");
    fs.rmSync(folder, { recursive: true });
    assert.equal(await waiting(), 0);
  });

  await check("owner actions of roadmaps: the menu, the project rows and the list have one number, also after a change; a roadmap that can't be read is named", async () => {
    const { closeContentWatchers } = await import("../lib/content-watch");
    const task = store.create({ title: "Sign it", project: "BB" }), file = "content/roadmaps/launch/roadmap.json";
    const before = await counts(), base = before.total.waiting.now!, of = (c: typeof before, key: string) => c.projects.find((p) => p.key === key)!.waiting.now! - before.projects.find((p) => p.key === key)!.waiting.now!;
    const launch = (...owner_actions: object[]) => put(file, { title: "Launch", project: "AA", owner_actions });
    /** All of them, those at AA and those at BB; the list and its count say the same. */
    const waiting = async () => {
      closeContentWatchers(); // the roadmaps are read again at once, whatever the file watcher has seen
      const c = await counts(), queue = await loadReviewQueue({ inbound: "cached" }), n = c.total.waiting.now! - base;
      assert.deepEqual([queue.count - base, queue.ownerActions.length, c.detail.waitingByKind.find((k) => k.kind === "owner")?.count ?? 0], [n, n, n]);
      return [n, of(c, "AA"), of(c, "BB")];
    };
    launch({ title: "Sign", task: task.id }, { title: "Call" });
    put("content/roadmaps/loose/roadmap.json", { title: "Loose", owner_actions: [{ title: "Decide where" }] });
    assert.deepEqual(await waiting(), [3, 1, 1], "at the project of its task, else of its roadmap, else at none");
    launch({ title: "Sign", task: task.id });
    assert.deepEqual(await waiting(), [2, 0, 1]);
    store.update(task.id, { status: "done" });
    assert.deepEqual(await waiting(), [1, 0, 0], "done with its task");
    put(file, "{");
    closeContentWatchers();
    const broken = await counts();
    assert.deepEqual([broken.total.waiting.now! - base, broken.total.waiting.partial, broken.unread.filter((u) => u.source === "roadmap").map((u) => u.reason)], [1, true, ["The roadmap launch can't be read in full."]]);
    // Not allowed, and allowed again without a new date: the roadmap's own file, the README that names its project, and
    // the folder, whose files then look as if they weren't there.
    const readme = "content/roadmaps/launch/README.md", folder = "content/roadmaps/launch", { readFileSync, statSync, existsSync } = fs;
    const refuse = (rel: string | null) => {
      const inside = (f: unknown) => rel === folder && path.resolve(String(f)).startsWith(path.resolve(at(folder)) + path.sep);
      const no = (call: string, f: unknown) => { throw Object.assign(new Error(`EACCES: permission denied, ${call} '${String(f)}'`), { code: "EACCES", syscall: call }); };
      const files = {
        readFileSync: (f: fs.PathOrFileDescriptor, ...rest: []) => (inside(f) || path.resolve(String(f)) === path.resolve(at(rel!)) ? no("open", f) : readFileSync(f, ...rest)),
        statSync: (f: fs.PathLike, ...rest: []) => (inside(f) ? no("stat", f) : statSync(f, ...rest)),
        existsSync: (f: fs.PathLike) => !inside(f) && existsSync(f),
      };
      Object.assign(fs, rel ? files : { readFileSync, statSync, existsSync });
      syncBuiltinESMExports();
    };
    put(file, { title: "Launch", owner_actions: [{ title: "Call" }] });
    put(readme, "---\nproject: AA\n---\n\n# Launch\n");
    assert.deepEqual(await waiting(), [2, 1, 0]);
    for (const [rel, left] of [[file, [1, 0, 0]], [readme, [2, 0, 0]], [folder, [1, 0, 0]]] as [string, number[]][]) {
      quiet();
      closeContentWatchers();
      refuse(rel);
      try {
        const c = await loadCounts(new Date(Date.now() + 31_000));
        assert.deepEqual([c.total.waiting.now! - base, of(c, "AA"), of(c, "BB")], left, rel);
        assert.deepEqual([c.total.waiting.partial, c.unread.filter((u) => u.source === "roadmap").map((u) => u.reason)], [true, ["The roadmap launch can't be read in full."]], rel);
      } finally { refuse(null); }
      const again = await counts();
      assert.deepEqual([again.total.waiting.now! - base, of(again, "AA"), again.unread.some((u) => u.source === "roadmap")], [2, 1, false], `${rel}: allowed again, seen at once`);
    }
    put(readme, "---\nproject: [\n---\n");
    closeContentWatchers();
    assert.ok((await counts()).unread.some((u) => u.source === "roadmap"), "a damaged one is named too");
    // Only its own damage: it is read again when its files change, not at every request. The mission it names isn't watched, so then it is.
    const { isRefused, loadRoadmaps } = await import("../lib/data/roadmaps"), each = () => { closeContentWatchers(); return isRefused(loadRoadmaps().find((r) => r.slug === "launch")!); };
    assert.equal(each(), false);
    put(readme, "---\nmission: 2030-01-01-orbit\nproject: [\n---\n");
    assert.equal(each(), true);
    fs.rmSync(at("content/roadmaps"), { recursive: true });
    assert.deepEqual(await waiting(), [0, 0, 0]);
  });

  runs.close();
  console.log(`counts.selftest: ${passed} checks passed`);
}

main()
  .then(() => 0, (err) => (console.error(err), 1))
  .then((code) => {
    for (const dir of [workspace, ghDir]) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch { /* a file still open: the system's temp folder is cleared by the system */ }
    }
    process.exit(code);
  });
