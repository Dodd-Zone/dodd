// GET /api/counts on a made-up workspace (lib/data/counts.ts):
//   - its numbers are the Review queue's, the Tasks list's and the run history's;
//   - a change in a file shows in the next answer;
//   - Inbound is never fetched: what isn't loaded makes waiting "at least" and is named;
//   - a source that can't be read is null and named without a path, never 0.
// Temp workspace and a stub gh (DODD_GH_BIN) only; nothing reaches GitHub.
//
//   node --conditions=react-server --import tsx scripts/counts.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = fs.mkdtempSync(path.join(tmpdir(), "dodd-counts-"));
const ghDir = fs.mkdtempSync(path.join(tmpdir(), "dodd-counts-gh-"));
const ghCalls = path.join(ghDir, "calls.log");
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0", DODD_GH_BIN: path.join(ghDir, "fake-gh.mjs"), GH_TOKEN: "tok-selftest" });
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
  put("mods/feed/jobs/nightly/run.mjs", "");
  put("mods/feed/jobs/broken/config.yaml", "name: broken\n");
  put(".dodd/cache/feed.json", { fetchedAt: new Date().toISOString(), rows: [{ source: "feed", srcLabel: "The feed", type: "deploy", key: "deploy-1", title: "Approve the deploy", age_iso: new Date().toISOString(), decision: { kind: "approval", label: "Approve" } }] });
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n");

  const tasks = await import("@dodd/tasks");
  const { countScope } = await import("@dodd/tasks/selectors");
  const { workspaceToday } = await import("@/lib/data/tasks");
  const { getJobsService } = await import("@/lib/jobs");
  const { loadReviewQueue } = await import("@/lib/data/review-queue");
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
    const unfiled = queue.items.filter((i) => i.decidable && !i.project).length;
    assert.equal(c.projects.reduce((n, p) => n + p.waiting.now!, 0) + unfiled, c.total.waiting.now);
    assert.equal(c.detail.waitingByKind.reduce((n, k) => n + k.count, 0), c.total.waiting.now);
    assert.equal(c.total.waiting.pastPartial, true, "lesson changes, activation and Inbound keep nothing closed");
    assert.equal(c.projects.find((p) => p.key === "AA")!.decided, 1);
    assert.deepEqual(c.unread.map((u) => u.source).sort(), ["inbound", "jobs"], "the tab never loaded and the broken job definition");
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
    assert.deepEqual(c.unread.filter((u) => u.source === "inbound").map((u) => u.reason), ["Pull requests isn't loaded yet."]);
  });

  await check("a source that can't be read is null and named without a path", async () => {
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

  console.log(`counts.selftest: ${passed} checks passed`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
