// GET /api/health/content on made-up workspaces (lib/health-checks.ts, lib/data/health.ts,
// ops/scripts/lib/markdown-link-check.mjs): every check's group, count, item and address; a clean
// workspace; a source that can't be read; which links are broken; the 7-day limit; doctor's number.
// Temp folders only. Each workspace is read in its own process, as a fresh dashboard would.
//
//   node --conditions=react-server --import tsx scripts/health.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Health } from "../lib/health-checks";

const SELF = fileURLToPath(import.meta.url);

async function readOne() {
  const { GET } = await import("../app/api/health/content/route");
  const res = await GET();
  process.stdout.write(`\nHEALTH ${await res.text()}\n`);
  process.exit(0);
}

const made: string[] = [];
const temp = () => { const dir = fs.mkdtempSync(path.join(tmpdir(), "dodd-health-")); made.push(dir); return dir; };
const workspace = (files: Record<string, string>) => {
  const ws = temp();
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws, rel), text);
  }
  return ws;
};
const home = temp();
const read = (ws: string): Health => {
  const env: NodeJS.ProcessEnv = { ...process.env, DODD_HOME: ws, DODD_SCHEDULER: "0", CLAUDE_CONFIG_DIR: path.join(home, ".claude") };
  delete env.DODD_STAGING;
  delete env.DODD_WORKSPACE;
  const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", SELF, "read"], { env, encoding: "utf8" });
  const line = run.stdout.split("\n").find((l) => l.startsWith("HEALTH "));
  assert.ok(line, `no answer: ${run.stderr.slice(-600)}`);
  return JSON.parse(line.slice(7)) as Health;
};
let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`OK   ${name}`); };
const byId = (h: Health, id: string) => h.checks.find((c) => c.id === id)!;
const md = (front: string, body = "") => `---\n${front}\n---\n${body}`;
const lessonFile = (id: string, extra: string) => md(`type: lesson\nid: ${id}\ntitle: Lesson ${id}\ncategory: action\nstatus: active\nseverity: low\ncreated: 2020-01-01\ntriggers:\n  prompt: [made up]\n${extra}`, `# Lesson ${id}\n`);
const today = new Date().toISOString().slice(0, 10);

async function main() {
 try {
  const broken = workspace({
    "CLAUDE.md": "@missing-import.md\n",
    "content/ops-runs/nightly/2020-01/2020-01-05-nightly.md": md("title: Old report\ndate: 2020-01-05", "Body.\n"),
    "content/ops-runs/nightly/2020-01/2020-01-06-nightly.md": md("title: Read report\ndate: 2020-01-06\nreviewed: true", "Body.\n"),
    "content/missions/alpha/README.md": md("title: Alpha", "See [[no-such-page]] and [gone](gone.md).\n"),
    "content/missions/alpha/sessions/2020-01-02-quiet/notes.md": "No summary here.\n",
    "content/vault/lessons/old-one/README.md": lessonFile("old-one", "summary: Never checked again.\nlast_verified: 2020-01-01"),
    "content/vault/lessons/no-summary/README.md": lessonFile("no-summary", `last_verified: ${today}`),
    "content/vault/learnings/sourced/README.md": md("title: Sourced\nsources:\n  - missions/nowhere/README.md", "# Sourced\n"),
    "content/vault/learnings/known-issues/README.md": "| ID | Title | Status | Last seen |\n|---|---|---|---|\n| KI-001 | A made-up issue | open | 2020-01-01 |\n",
    "content/inbox/2020-01-03-idea.md": md("title: An old idea\ncaptured: 2020-01-03T10:00:00Z", "Text.\n"),
    "content/roadmaps/road/README.md": md("title: Road\nstatus: active", "A roadmap.\n"),
    "content/roadmaps/road/streams/1-broken.json": "{ not json",
    "content/projects/atlas/project.yaml": "schema: 1\nkey: ATLAS\nname: Atlas\nunknown_field: {\n",
  });
  const outside = temp();
  fs.writeFileSync(path.join(outside, "SKILL.md"), "# Outside\n");
  fs.mkdirSync(path.join(broken, ".claude", "skills"), { recursive: true });
  fs.symlinkSync(outside, path.join(broken, ".claude", "skills", "outside"), "junction");

  // Only approved lessons are checked for age, as on today's page.
  const { approveCurrentLessons, currentSetPreview } = await import("@dodd/lessons");
  approveCurrentLessons(broken, { expected: Object.fromEntries(currentSetPreview(broken).approve.map((l) => [l.id, l.digest])) });

  const problems = read(broken);
  await check("every problem is in its group with a count, an item and an address", () => {
    const expected: [string, string, RegExp][] = [
      ["reports-unread", "needs-you", /^\/library\?item=ops-runs%2Fnightly%2F2020-01%2F2020-01-05/],
      ["lessons-unverified", "needs-you", /^\/library\/lessons\?lesson=old-one$/],
      ["wiki-links", "agents", /^\/library\?item=missions%2Falpha%2FREADME\.md$/],
      ["file-links", "agents", /^\/library\?item=missions%2Falpha%2FREADME\.md$/],
      ["mission-status", "agents", /^\/missions\/alpha$/],
      ["session-logs", "agents", /^\/library\?item=/],
      ["vault-sources", "agents", /^\/library\?item=vault%2Flearnings%2Fsourced/],
      ["lessons", "agents", /^\/library\/lessons\?lesson=no-summary$/],
      ["inbox-old", "agents", /^\/inbox\?note=inbox%2F2020-01-03-idea\.md$/],
      ["roadmaps", "agents", /^\/roadmaps\/road$/],
      ["project-files", "agents", /^\/projects/],
      ["known-issues", "info", /^\/library\?item=vault%2Flearnings%2Fknown-issues/],
      ["loaded-size", "info", /^$/],
      ["activation", "info", /^\/review\?tab=history&kind=activation$/],
    ];
    for (const [id, group, href] of expected) {
      const c = byId(problems, id);
      assert.ok(c, id);
      assert.deepEqual([c.group, c.count, c.items.length, c.more], [group, 1, 1, 0], `${id}: ${JSON.stringify(c.items)}`);
      assert.match(c.items[0].href ?? "", href, id);
      assert.ok(c.title && c.meaning && c.fixes, id);
    }
    assert.deepEqual(problems.checks.map((c) => c.id), expected.map(([id]) => id), "the table's order");
    assert.deepEqual(problems.counts, { needsYou: 2, agents: 9, info: 3, passing: 0 });
    assert.deepEqual(problems.unread, []);
    assert.equal(byId(problems, "reports-unread").items[0].title, "Old report");
  });

  await check("without problems everything passes and the counts add up", () => {
    const clean = read(workspace({ "CLAUDE.md": "Rules.\n", "content/missions/alpha/README.md": md("title: Alpha\nstatus: active", "Fine.\n") }));
    assert.deepEqual(clean.checks.filter((c) => c.group !== "passing" || c.count !== 0 || c.severity !== "ok"), []);
    assert.deepEqual(clean.counts, { needsYou: 0, agents: 0, info: 0, passing: clean.checks.length });
  });

  await check("a source that can't be read leaves only its own checks unknown, never passing", () => {
    const h = read(workspace({ "CLAUDE.md": "Rules.\n", "content/projects": "a file where the folder belongs\n" }));
    const c = byId(h, "project-files");
    assert.deepEqual([c.count, c.group, c.items], [null, "agents", []]);
    assert.deepEqual(h.unread.map((u) => u.source), ["projects"]);
    assert.equal(h.counts.passing, h.checks.length - 1);
  });

  await check("links: files, folders, headings, encodings, code, references and letter case", async () => {
    const { brokenMarkdownLinks } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    const page = [
      "[file](other.md) [folder](sub/) [up](../top.md) [space](with%20space.md) ![image](pic.png) [web](https://example.com/x.md)",
      "[heading](other.md#second-part) [again](other.md#second-part-1) [anchor](other.md#named) [own](#here) [line](other.md#L3) [route](/library?item=x)",
      "[ref]: other.md",
      "[^note]: See the log",
      "`[span](nope-1.md)` <!-- [comment](nope-2.md) -->",
      "```\n[fence](nope-3.md)\n```",
      "\n    [indented](nope-4.md)\n",
      "## Here",
      "- item\n\n    [in a list](other.md)",
      "[bad](absent.md) [case](Other.md) [no heading](other.md#third) [own bad](#nowhere)",
      "![lost](lost.png)",
      "[badref]: absent-ref.md",
    ].join("\n");
    const ws = workspace({
      "content/a/page.md": page,
      "content/a/other.md": "# Other\n\n## Second part\n\n## Second part\n\n<a id=\"named\"></a>\n",
      "content/a/sub/x.md": "x\n",
      "content/a/with space.md": "x\n",
      "content/a/pic.png": "x",
      "content/top.md": "x\n",
      "content/a/_template/t.md": "[t](nope-5.md)\n",
      "content/a/tool/node_modules/pkg/README.md": "[t](nope-6.md)\n",
      "content/a/evidence/copy.md": "[t](nope-7.md)\n",
    });
    const got = brokenMarkdownLinks(ws).broken.map((b) => [b.target, b.kind]).sort();
    assert.deepEqual(got, [["#nowhere", "heading"], ["Other.md", "case"], ["absent-ref.md", "missing"], ["absent.md", "missing"], ["lost.png", "missing"], ["other.md#third", "heading"]].sort());
  });

  await check("the dashboard's form lets other work through and two calls share one run", async () => {
    const { brokenMarkdownLinks, brokenMarkdownLinksAsync } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    let turns = 0, done = false;
    const tick = () => { turns += 1; if (!done) setImmediate(tick); };
    setImmediate(tick);
    const first = brokenMarkdownLinksAsync(broken, { sliceMs: 0 });
    assert.equal(brokenMarkdownLinksAsync(broken), first, "one run");
    assert.deepEqual(await first, brokenMarkdownLinks(broken));
    done = true;
    assert.ok(turns > 5, `${turns} turns`);
    const again = brokenMarkdownLinksAsync(broken);
    assert.notEqual(again, first, "a later call reads again");
    await again;
  });

  await check("more than 7 days: by the calendar for a date, by the clock for a time", async () => {
    const { olderThanDays, buildHealth, HEALTH_ITEMS_LIMIT } = await import("../lib/health-checks");
    const now = Date.parse("2027-04-01T12:00:00Z"); // the clocks moved four days before
    const day = "2027-04-01", week = 7 * 86_400_000;
    assert.equal(olderThanDays("2027-03-25", 7, now, day), false, "7 days");
    assert.equal(olderThanDays("2027-03-24", 7, now, day), true, "8 days");
    assert.equal(olderThanDays(new Date(now - week).toISOString(), 7, now, day), false, "exactly 7 days");
    assert.equal(olderThanDays(new Date(now - week + 60_000).toISOString(), 7, now, day), false, "one minute less");
    assert.equal(olderThanDays(new Date(now - week - 60_000).toISOString(), 7, now, day), true, "one minute more");
    assert.equal(olderThanDays(null, 7, now, day), false, "no date");
    const many = Array.from({ length: HEALTH_ITEMS_LIMIT + 3 }, (_, i) => ({ title: `${i}`, detail: null, href: null, since: i ? `2027-01-0${1 + (i % 9)}` : null }));
    const [c] = buildHealth({ "wiki-links": many }, []).checks;
    assert.deepEqual([c.count, c.items.length, c.more, c.items[0].since, c.items.at(-1)!.since === null], [203, 200, 3, "2027-01-01", false], "oldest first, the undated one falls off the end");
  });

  await check("doctor warns with the same number and doesn't fail for it", () => {
    const script = path.join(path.dirname(SELF), "..", "..", "..", "ops", "scripts", "doctor.mjs");
    const run = spawnSync(process.execPath, [script, "--ws", broken, "--home", home, "--quick", "--json"], { encoding: "utf8" });
    const rows = JSON.parse(run.stdout.slice(run.stdout.search(/[[{]/))) as { rows?: unknown } | unknown[];
    const list = (Array.isArray(rows) ? rows : rows.rows) as { check: string; result: string; detail: string }[];
    const row = list.find((r) => r.check === "links between files")!;
    assert.deepEqual([row.result, /^(\d+) broken/.exec(row.detail)?.[1]], ["warn", String(byId(problems, "file-links").count)]);
  });

  console.log(`health.selftest: ${passed} checks passed`);
} finally {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
 }
}

(process.argv[2] === "read" ? readOne() : main()).catch((err) => {
  console.error(err);
  process.exit(1);
});
