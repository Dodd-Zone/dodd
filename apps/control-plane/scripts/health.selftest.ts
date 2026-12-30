// @selftest react-server
// GET /api/health/content on made-up workspaces (lib/health-checks.ts, lib/data/health.ts,
// ops/scripts/lib/markdown-link-check.mjs): every check's group, count, item and address; a clean
// workspace; a source that can't be read; which links are broken; the 7-day limit; doctor's number.
// Also: what was not read is never "passing", and no file call follows a link out of the workspace.
// Temp folders only. Each workspace is read in its own process, as a fresh dashboard would.
//
//   node --conditions=react-server --import tsx scripts/health.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CORE_RULES_FILE, coreRulesText } from "@dodd/core-lib/core-rules";
import { memoryDirFor } from "@dodd/lessons";
import type { Health } from "../lib/health-checks";

const SELF = fileURLToPath(import.meta.url);

/** Linux says ENOTDIR for a path under a file, Windows ENOENT: this makes Windows answer as Linux does. */
function likeLinux() {
  const stat = fs.statSync;
  const underFile = (file: string) => {
    for (let at = path.dirname(file); at !== path.dirname(at); at = path.dirname(at)) {
      try { return !stat(at).isDirectory(); } catch { /* look further up */ }
    }
    return false;
  };
  for (const name of ["readFileSync", "readdirSync", "lstatSync"] as const) {
    const real = fs[name] as (...args: unknown[]) => unknown;
    (fs as any)[name] = (...args: unknown[]) => {
      try {
        return real(...args);
      } catch (e: any) {
        if (e.code === "ENOENT" && underFile(String(args[0]))) e.code = "ENOTDIR";
        throw e;
      }
    };
  }
}

async function readOne() {
  if (process.env.HEALTH_LIKE_LINUX) likeLinux();
  const { GET } = await import("../app/api/health/content/route");
  const res = await GET();
  process.stdout.write(`\nHEALTH ${await res.text()}\n`);
  process.exit(0);
}

const made: string[] = [];
/** Dodd's rules, as setup writes them. */
const RULES = coreRulesText(fs.readFileSync(new URL("../../../CLAUDE.core.md", import.meta.url), "utf8"));
const temp = () => { const dir = fs.mkdtempSync(path.join(tmpdir(), "dodd-health-")); made.push(dir); return dir; };
const workspace = (files: Record<string, string>) => {
  const ws = temp();
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  for (const [rel, text] of Object.entries({ [CORE_RULES_FILE]: RULES, ...files })) {
    fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws, rel), text);
  }
  return ws;
};
// A process takes its folders with it, also after a failed check. Only one that a signal ends (Ctrl+C, a time limit) leaves them.
process.on("exit", () => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });
const READS = process.argv[2] === "read"; // a process that reads one workspace makes no folder
const home = READS ? "" : temp();
const read = (ws: string, extra: Record<string, string> = {}): Health => {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra, DODD_HOME: ws, DODD_SCHEDULER: "0", CLAUDE_CONFIG_DIR: path.join(home, ".claude") };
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
/** A file that can't be read, on every system: a link (a junction on Windows) to nothing. */
const unreadable = (ws: string, rel: string) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.symlinkSync(path.join(ws, "nothing-there"), path.join(ws, rel), "junction");
};
const approve = async (ws: string) => {
  const { approveCurrentLessons, currentSetPreview } = await import("@dodd/lessons");
  approveCurrentLessons(ws, { expected: Object.fromEntries(currentSetPreview(ws).approve.map((l) => [l.id, l.digest])) });
};
const unknown = (h: Health) => h.checks.filter((c) => c.count === null).map((c) => c.id).sort();

async function main() {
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
  await approve(broken);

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
      ["project-files", "agents", /^\/projects$/],
      ["known-issues", "info", /^\/library\?item=vault%2Flearnings%2Fknown-issues/],
      ["loaded-size", "info", /^$/],
      ["activation", "info", /^$/],
    ];
    for (const [id, group, href] of expected) {
      const c = byId(problems, id);
      assert.ok(c, id);
      assert.deepEqual([c.group, c.count, c.items.length, c.more], [group, 1, 1, 0], `${id}: ${JSON.stringify(c.items)}`);
      assert.match(c.items[0].href ?? "", href, id);
      assert.ok(c.title && c.meaning && c.fixes, id);
      if (id === "known-issues") assert.equal(c.items[0].detail, "Last seen 1 Jan 2020");
    }
    assert.deepEqual(problems.checks.map((c) => c.id), expected.map(([id]) => id), "the table's order");
    assert.deepEqual(problems.counts, { needsYou: 2, agents: 9, info: 3, passing: 0 });
    assert.deepEqual(problems.unread, []);
    assert.equal(byId(problems, "reports-unread").items[0].title, "Old report");
  });

  await check("who fixes it: only what the report of the monthly maintenance names is left to it", () => {
    const monthly = problems.checks.filter((c) => /monthly maintenance/.test(c.fixes)).map((c) => c.id);
    assert.deepEqual(monthly, ["session-logs", "vault-sources", "lessons", "known-issues"]);
    for (const id of ["wiki-links", "file-links", "mission-status", "roadmaps", "project-files"]) assert.match(byId(problems, id).fixes, /^An agent repairs .* when you ask\.$/, id);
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
    assert.deepEqual(unknown(h), ["activation", "file-links", "project-files", "wiki-links"]);
    assert.deepEqual(h.unread.map((u) => u.source), ["projects"]);
    assert.equal(h.counts.passing, h.checks.length - 4);
  });

  await check("a content folder that can't be read makes its checks unknown and names itself; the others stay", () => {
    const links = ["file-links", "wiki-links"];
    const folders: Record<string, string[]> = {
      missions: ["mission-status", "session-logs"],
      vault: ["known-issues", "lessons", "lessons-unverified", "vault-sources"],
      "ops-runs": ["reports-unread"],
      inbox: ["inbox-old"],
      roadmaps: ["roadmaps"],
      tasks: ["roadmaps"],
    };
    for (const [folder, ids] of Object.entries(folders)) {
      const h = read(workspace({ "CLAUDE.md": "Rules.\n", [`content/${folder}`]: "a file where the folder belongs\n" }));
      assert.deepEqual(unknown(h), [...ids, ...links].sort(), folder);
      assert.deepEqual(h.unread.map((u) => [u.source, u.reason, [...u.checks].sort()]), [[folder, `The folder content/${folder} can't be read.`, [...ids, ...links].sort()]], folder);
    }
    const bare = temp();
    fs.writeFileSync(path.join(bare, "CLAUDE.md"), "Rules.\n");
    const h = read(bare);
    assert.deepEqual(h.checks.filter((c) => c.count !== null).map((c) => c.id), ["loaded-size"], "no content folder");
    assert.equal(h.unread[0].source, "content");
    const empty = read(workspace({ "CLAUDE.md": "Rules.\n" }));
    assert.deepEqual([unknown(empty), empty.unread], [[], []], "folders that aren't there are empty");
  });

  await check("what would lie under a file in place of a folder is no second fault, whatever the system calls it", () => {
    const h = read(workspace({ "CLAUDE.md": "Rules.\n", "content/vault": "a file where the folder belongs\n" }), { HEALTH_LIKE_LINUX: "1" });
    assert.deepEqual(h.unread.map((u) => u.source), ["vault"]);
  });

  await check("a copy of Dodd's rules that is older, newer, edited or missing is named", () => {
    const named = (files: Record<string, string>, drop = false) => {
      const ws = workspace({ "CLAUDE.md": "Rules.\n", ...files });
      if (drop) fs.rmSync(path.join(ws, CORE_RULES_FILE));
      return byId(read(ws), "loaded-size").items.map((i) => i.title);
    };
    assert.deepEqual(named({}), []);
    assert.deepEqual(named({ [CORE_RULES_FILE]: coreRulesText("older\n") }), ["Dodd's rules are not the ones of this version"]);
    assert.deepEqual(named({ [CORE_RULES_FILE]: coreRulesText("newer\n", "99.0.0") }), ["Dodd's rules are newer than this Dodd"]);
    assert.deepEqual(named({ [CORE_RULES_FILE]: `${RULES}mine\n` }), ["Dodd's rules were edited in this workspace, or have a merge conflict"]);
    assert.deepEqual(named({}, true), ["Dodd's rules are missing"]);
    // The migration leaves a linked folder and an own import alone: no promise without that.
    const ws = workspace({ "CLAUDE.md": "Rules.\n" });
    fs.rmSync(path.join(ws, CORE_RULES_FILE));
    assert.match(JSON.stringify(byId(read(ws), "loaded-size").items), /unless a link or your own import/);
  });

  await check("a link to nothing is there and can't be read: each one is named, once", () => {
    const ws = workspace({ "CLAUDE.md": "Rules.\n" });
    for (const rel of ["content/vault", "content/ops-runs", ".claude/skills"]) unreadable(ws, rel);
    unreadable(home, path.join(".claude", "projects", memoryDirFor(ws, {}).split(path.sep).at(-2)!, "memory", "MEMORY.md"));
    const h = read(ws);
    assert.deepEqual(h.unread.map((u) => u.source).sort(), [".claude/skills", "MEMORY.md", "ops-runs", "vault"]);
    for (const id of ["reports-unread", "vault-sources", "activation", "loaded-size"]) assert.notEqual(byId(h, id).group, "passing", id);
  });

  await check("a file that can't be read, or with damaged front matter, keeps its check from passing and is named", () => {
    const damagedMd = "---\ntitle: [never closed\n---\nText.\n";
    const ws = workspace({
      "CLAUDE.md": "Rules.\n",
      "content/inbox/2020-01-03-idea.md": damagedMd,
      "content/vault/learnings/odd/README.md": damagedMd,
      "content/ops-runs/nightly/2020-01/2020-01-05-nightly.md": damagedMd,
      "content/missions/beta/README.md": "---\nstatus: active\ntitle: never closed\n",
    });
    unreadable(ws, "content/missions/alpha/sessions/2020-01-02-quiet/summary.md");
    unreadable(ws, "content/vault/learnings/known-issues/README.md");
    const h = read(ws);
    for (const id of ["vault-sources", "known-issues", "session-logs"]) assert.notEqual(byId(h, id).group, "passing", id);
    assert.equal(byId(h, "known-issues").count, null);
    assert.equal(byId(h, "vault-sources").count, null);
    // What was found stays: the damaged report is still an unread one, the damaged mission has no status.
    assert.deepEqual([byId(h, "reports-unread").count, byId(h, "mission-status").count], [1, 1]);
    const named = h.unread.map((u) => u.source).join(" | ");
    for (const part of ["2020-01-03-idea", "2020-01-05-nightly", "odd", "known-issues", "2020-01-02-quiet", "beta"]) assert.ok(named.includes(part), `${part} in ${named}`);
    assert.ok(!JSON.stringify(h.unread).includes(path.basename(ws)), "no path of this computer");
    assert.equal(byId(h, "inbox-old").count, 1, "the damaged note keeps the date of its name");
  });

  await check("lessons that were never approved, or a damaged approval, are not \"verified\"", async () => {
    const lessons = { "CLAUDE.md": "Rules.\n", "content/vault/lessons/old-one/README.md": lessonFile("old-one", "summary: Old.\nlast_verified: 2020-01-01") };
    const never = read(workspace(lessons));
    const damagedState = workspace(lessons);
    await approve(damagedState);
    fs.writeFileSync(path.join(damagedState, ".dodd", "lessons", "activations.json"), "{ not json");
    for (const [name, h] of [["never", never], ["damaged", read(damagedState)]] as const) {
      const c = byId(h, "lessons-unverified");
      assert.deepEqual([c.count, c.group], [null, "needs-you"], name);
      assert.match(c.fixes, /You approve/, name);
      assert.ok(!/agent/i.test(c.fixes), name);
      assert.notEqual(byId(h, "lessons").group, "passing", name);
      assert.ok(h.unread.some((u) => u.source === "lessons" && /approv/.test(u.reason)), name);
    }
  });

  await check("a damaged activation state is unknown, and withheld items have no address", () => {
    const held = byId(problems, "activation");
    assert.deepEqual([held.items[0].href, held.items[0].detail], [null, "It is a link that leads out of its folder"]);
    assert.ok(!held.fixes.includes("Review history"));
    const ws = workspace({ "CLAUDE.md": "Rules.\n", ".dodd/activation/state.json": "{ not json" });
    const c = byId(read(ws), "activation");
    assert.deepEqual([c.count, c.group], [null, "info"]);
  });

  await check("a report with an impossible date counts by the date of its file; a project with a broken file links to the list", () => {
    const ws = workspace({ "CLAUDE.md": "Rules.\n", "content/ops-runs/nightly/2020-01/odd.md": md('title: Odd date\ndate: "2026-13-45"', "Body.\n") });
    fs.utimesSync(path.join(ws, "content/ops-runs/nightly/2020-01/odd.md"), new Date("2020-02-02T12:00:00Z"), new Date("2020-02-02T12:00:00Z"));
    assert.deepEqual(byId(read(ws), "reports-unread").items.map((i) => [i.title, i.since]), [["Odd date", "2020-02-02"]]);
    assert.equal(byId(problems, "project-files").items[0].href, "/projects");
    assert.match(byId(problems, "reports-unread").meaning, /not marked read/);
  });

  await check("a session folder with a handoff is no session without a summary; one with neither is", () => {
    const at = (name: string) => `content/missions/alpha/sessions/2020-01-${name}`, log = md("type: session\ndate: 2020-01-02", "# Text\n");
    const ws = workspace({ "CLAUDE.md": "Rules.\n", "content/missions/alpha/README.md": md("title: Alpha\nstatus: active"),
      [at("01-handoff/handoff.md")]: log, [at("02-both/handoff.md")]: log, [at("02-both/summary.md")]: log, [at("03-summary/summary.md")]: log,
      [at("05-notes/notes.md")]: "x\n", [at("06-like/my-handoff.md")]: "x\n", [at("07-below/old/handoff.md").replace("alpha", "beta")]: log, "content/missions/beta/README.md": md("title: Beta\nstatus: active") });
    fs.mkdirSync(path.join(ws, at("04-empty")));
    assert.deepEqual(byId(read(ws), "session-logs").items.map((i) => i.title).sort(), ["2020-01-04-empty", "2020-01-05-notes", "2020-01-06-like", "2020-01-07-below"]);
  });

  await check("a session with a faulty log and no summary is one item at a file that exists", () => {
    const ws = workspace({ "CLAUDE.md": "Rules.\n", "content/missions/alpha/README.md": md("title: Alpha\nstatus: active"),
      "content/missions/alpha/sessions/2020-01-02-quiet/interaction-log.md": md("type: interaction-log\nschema: 2", "```yaml\nfriction: [\n```\n") });
    const c = byId(read(ws), "session-logs");
    assert.equal(c.count, 1, JSON.stringify(c.items));
    assert.match(c.items[0].detail!, /No summary.*; /);
    assert.ok(fs.existsSync(path.join(ws, "content", new URL(c.items[0].href!, "http://x").searchParams.get("item")!)));
  });

  await check("a memory name that a maintenance review lists is no broken link; a link that leads nowhere is one", () => {
    const review = (day: string) => `content/ops-runs/maintenance-review/${day.slice(0, 7)}/${day}-maintenance-review.md`;
    const ws = workspace({ "CLAUDE.md": "Rules.\n",
      [review("2020-01-01")]: md("type: report", "### Memory links that resolve nowhere (2)\n\n- note_a.md: [[quoted-old]]\n- note_b.md: [[quoted-too]]\r\n\nSee [[gone-review]].\n- [[gone-item]]\n  - note_c.md: [[gone-indented]]\n- note_d.md: [[gone-tail]] and more\n"),
      [review("2020-02-01")]: md("type: report", "- note_a.md: `[[quoted-new]]`\n\n```\n- note_a.md: [[quoted-block]]\n```\n"),
      "content/ops-runs/nightly/2020-01/2020-01-05-a.md": md("title: A", "- note_a.md: [[gone-report]]\n"),
      "content/missions/alpha/README.md": md("title: Alpha\nstatus: active", "- note_a.md: [[gone-mission]]\n"),
      "content/vault/lessons/one/README.md": md("type: lesson\nid: one\ntitle: One", "[[gone-lesson]]\n") });
    assert.deepEqual(byId(read(ws), "wiki-links").items.map((i) => /\[\[(.+)\]\]/.exec(i.detail!)![1]).sort(), ["gone-indented", "gone-item", "gone-lesson", "gone-mission", "gone-report", "gone-review", "gone-tail"]);
  });

  await check("a line like those of a maintenance review, outside its list of memory links, is checked", () => {
    const ws = workspace({ "CLAUDE.md": "Rules.\n", "content/ops-runs/maintenance-review/2020-01/2020-01-01-maintenance-review.md": md("type: report",
      "- x.md: [[gone-before]]\n\n### Memory links that resolve nowhere (2)\n\n- note_a.md: [[quoted-old]]\r\n- note b.md: [[quoted-last]]\n- [[gone-first]] is in a.md: [[x]]\n\n## Knowledge health\n\n- See runbook.md: [[gone-after]]\n") });
    assert.deepEqual(byId(read(ws), "wiki-links").items.map((i) => /\[\[(.+)\]\]/.exec(i.detail!)![1]).sort(), ["gone-after", "gone-before", "gone-first", "x"]);
  });

  await check("a handoff.md that is a folder or a link to nothing is no handoff", () => {
    const at = (name: string) => `content/missions/${name}/sessions/2020-01-02-${name}`, home = md("title: A\nstatus: active");
    const ws = workspace({ "CLAUDE.md": "Rules.\n", "content/missions/folder/README.md": home, "content/missions/nowhere/README.md": home, "content/missions/round/README.md": home, "content/missions/fine/README.md": home, [`${at("fine")}/handoff.md`]: "# Text\n" });
    fs.mkdirSync(path.join(ws, at("folder"), "handoff.md"), { recursive: true });
    unreadable(ws, `${at("nowhere")}/handoff.md`);
    const round = path.join(ws, at("round"), "handoff.md"); // a link to itself
    fs.mkdirSync(path.dirname(round), { recursive: true });
    fs.symlinkSync(round, round, "junction");
    assert.deepEqual(byId(read(ws), "session-logs").items.map((i) => i.title).sort(), ["2020-01-02-folder", "2020-01-02-nowhere", "2020-01-02-round"]);
  });

  await check("titles are visible text, and an address that wouldn't open is left out", () => {
    const ws = workspace({
      "CLAUDE.md": "Rules.\n",
      "content/README.md": "[gone](gone.md)\n",
      "content/ops-runs/nightly/2020-01/2020-01-05-a.md": md("title: 2027", "Body.\n"),
      "content/ops-runs/nightly/2020-01/2020-01-06-b.md": md('title: "Se\\u200Ben\\u202E one"', "Body.\n"),
      "content/roadmaps/my road/README.md": md("title: My road\nstatus: active"),
      "content/roadmaps/my road/streams/1-broken.json": "{ not json",
    });
    const h = read(ws);
    assert.deepEqual(byId(h, "reports-unread").items.map((i) => i.title), ["2027", "Seen one"]);
    assert.equal(byId(h, "file-links").items[0].href, null);
    assert.deepEqual(byId(h, "roadmaps").items.map((i) => i.href), [null]);
  });

  await check("links: no file call follows an address that leads out of the workspace", async () => {
    const { brokenMarkdownLinks } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    const away = temp();
    fs.writeFileSync(path.join(away, "private.md"), "# A private title\n");
    const ws = workspace({ "CLAUDE.md": "# Rules\n", "content/a/inside.md": "x\n" });
    const up = path.relative(path.join(ws, "content", "a"), away).replace(/\\/g, "/");
    const bs = String.fromCharCode(92);
    fs.writeFileSync(path.join(ws, "content/top.md"), `[u](${bs}${bs}host${bs}share${bs}n.md) [e](%5C%5Chost%5Cshare%5Cn.md)\n`);
    fs.writeFileSync(path.join(ws, "content/a/page.md"), [
      `[out](${up}/private.md#nope) [gone](${up}/nope.md) [u](../${bs}${bs}host${bs}share${bs}n.md) [e](..%2F%5C%5Chost%5Cshare%5Cn.md)`,
      "[through](door/private.md#nope) [door](door) [rules](../../CLAUDE.md#rules) [bad](../../CLAUDE.md#none)",
    ].join("\n"));
    fs.symlinkSync(away, path.join(ws, "content/a/door"), "junction");
    const allowed = [ws, fs.realpathSync.native(ws)];
    const asked: string[] = [];
    const names = ["statSync", "lstatSync", "readFileSync", "readdirSync", "existsSync", "readlinkSync", "openSync"] as const;
    const real = names.map((n) => fs[n]);
    names.forEach((n, i) => { (fs as any)[n] = (p: unknown, ...rest: unknown[]) => { asked.push(String(p)); return (real[i] as any)(p, ...rest); }; });
    let got;
    try { got = brokenMarkdownLinks(ws); } finally { names.forEach((n, i) => { (fs as any)[n] = real[i]; }); }
    // Where "\" is a letter like any other, such a name is an ordinary missing file of the workspace.
    const targets = got.broken.map((b) => b.target).filter((t) => path.sep === bs || !(t.includes(bs) || t.includes("%5C")));
    assert.deepEqual(targets, ["../../CLAUDE.md#none"]);
    assert.ok(!JSON.stringify(got).includes("A private title"));
    const outside = asked.filter((p) => !allowed.some((root) => !path.relative(root, p).startsWith("..") && !path.isAbsolute(path.relative(root, p))));
    assert.deepEqual(outside, []);
    assert.ok(asked.length > 5);
  });

  await check("links: the workspace may be spelled in other letter case than its folders", async () => {
    const { brokenMarkdownLinks } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    const ws = workspace({ "content/a/page.md": "[ok](other.md)\n", "content/a/other.md": "x\n" });
    // Where the file system knows two spellings as one folder, ask by the other one.
    const spelled = fs.existsSync(ws.toUpperCase()) ? ws.toUpperCase() : ws;
    assert.deepEqual(brokenMarkdownLinks(spelled).broken, []);
  });

  await check("links: brackets, spaces, every title form, list-line code, escapes, entities, #top and a BOM", async () => {
    const { brokenMarkdownLinks } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    const ws = workspace({
      "content/a/page.md": [
        "[p](paren(1).md) [s](<with space.md> 'a title') [t](amp.md#a--b (title)) [e](a&amp;b.md) [top](amp.md#top) [bom](bom.md#first)",
        "[r]: <with space.md>",
        "- ```js\n  [code](nope-1.md)\n  ```",
        "\\[words](nope-2.md) [words\\](nope-3.md)",
        "[p2](gone(1).md) [s2](<no file.md>)",
        "[r2]: <also gone.md>",
      ].join("\n"),
      "content/a/paren(1).md": "x\n",
      "content/a/with space.md": "x\n",
      "content/a/a&b.md": "x\n",
      "content/a/amp.md": "# A &amp; B\n",
      "content/a/bom.md": "\uFEFF# First\n",
      "content/a/huge.md": "x".repeat(2 * 1024 * 1024 + 1),
      "content/a/going/x.md": "x\n",
    });
    const real = fs.readdirSync;
    (fs as any).readdirSync = (p: string, ...rest: unknown[]) => {
      if (String(p).endsWith("going")) throw Object.assign(new Error("gone"), { code: "ENOENT" });
      return (real as any)(p, ...rest);
    };
    let got;
    try { got = brokenMarkdownLinks(ws); } finally { (fs as any).readdirSync = real; }
    assert.deepEqual(got.broken.map((b) => b.target).sort(), ["also gone.md", "gone(1).md", "no file.md"]);
    assert.deepEqual(got.unread, [{ file: "a/huge.md", why: "too-large" }]);
  });

  await check("links: hostile and long files take neither long nor the square of their length", async () => {
    const { brokenMarkdownLinks, brokenMarkdownLinksAsync } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    const open = "](".repeat(50 * 1024);
    const hostile = workspace({ "content/a/heading.md": `# ${open}\n\n${open}\n`, "content/a/spaces.md": `#${" ".repeat(100_000)}\u2028\n` });
    let from = performance.now();
    brokenMarkdownLinks(hostile);
    assert.ok(performance.now() - from < 1500, `${Math.round(performance.now() - from)} ms`);
    const long = workspace({ "content/a/long.md": "## A heading [with](x.md) words\n`code` and [a link](long.md#a-heading-with-words).\n\n".repeat(11_000) });
    let longest = 0, done = false;
    from = performance.now();
    const tick = () => { const now = performance.now(); longest = Math.max(longest, now - from); from = now; if (!done) setImmediate(tick); };
    setImmediate(tick);
    await brokenMarkdownLinksAsync(long);
    done = true;
    console.log(`     longest piece for 1 MB: ${Math.round(longest)} ms`);
    assert.ok(longest < 750, `${Math.round(longest)} ms`);
  });

  await check("every folder the content checks read makes the link checks unknown when it can't be read", async () => {
    const { WORKSPACE_CONTENT_DIRS } = await import("@dodd/core-lib/content-model-defaults");
    for (const folder of WORKSPACE_CONTENT_DIRS) {
      const h = read(workspace({ "CLAUDE.md": "Rules.\n", [`content/${folder}`]: "a file where the folder belongs\n" }));
      assert.deepEqual([byId(h, "wiki-links").count, byId(h, "file-links").count], [null, null], folder);
      assert.ok(h.unread.some((u) => u.source === folder && u.checks.includes("wiki-links")), folder);
    }
  });

  await check("what the other checks read is named when it can't be; what isn't there is no fault", () => {
    const outside = temp();
    fs.writeFileSync(path.join(outside, "rules.md"), "Rules.\n");
    const ws = workspace({
      "CLAUDE.md": `@folder.md\n@${path.join(outside, "rules.md")}\n`,
      ".claude/skills": "a file where the folder belongs\n",
      "folder.md/x": "a folder where the file belongs\n",
      "content/vault/learnings/known-issues/README.md/x": "a folder where the file belongs\n",
      "content/projects/atlas/project.yaml/x": "a folder where the file belongs\n",
      "claude.json": "{ not json",
    });
    const memory = path.join(home, ".claude", "projects", memoryDirFor(ws, {}).split(path.sep).at(-2)!, "memory", "MEMORY.md");
    fs.mkdirSync(memory, { recursive: true });
    process.env.DODD_CLAUDE_JSON = path.join(ws, "claude.json");
    let h: Health;
    try { h = read(ws); } finally { delete process.env.DODD_CLAUDE_JSON; }
    for (const id of ["activation", "loaded-size", "known-issues"]) assert.notEqual(byId(h, id).group, "passing", id);
    const named = Object.fromEntries(h.unread.map((u) => [u.source, u.checks]));
    assert.deepEqual(named[".claude/skills"], ["activation"]);
    assert.deepEqual(named["projects/atlas"], ["activation"]);
    assert.deepEqual(named["vault/learnings/known-issues"], ["known-issues"]);
    assert.deepEqual(named["MEMORY.md"], ["loaded-size"]);
    assert.deepEqual(named["folder.md"], ["loaded-size"]);
    assert.deepEqual(named["Claude settings"], ["loaded-size"]);
    assert.ok(!byId(h, "loaded-size").items.some((i) => i.title.includes("folder.md")), "not said to be missing");
  });

  await check("a damaged content.yaml leaves the mission statuses unchecked", () => {
    const h = read(workspace({ "CLAUDE.md": "Rules.\n", "content.yaml": "{ not: [yaml\n", "content/missions/alpha/README.md": md("title: Alpha\nstatus: active") }));
    assert.equal(byId(h, "mission-status").count, null);
    assert.deepEqual(h.unread.filter((u) => u.source === "content.yaml").map((u) => u.checks), [["mission-status"]]);
  });

  await check("a lesson that isn't approved yet keeps both lesson checks from passing, and Review is where to approve", async () => {
    const ws = workspace({ "CLAUDE.md": "Rules.\n", "content/vault/lessons/one/README.md": lessonFile("one", `summary: Fine.\nlast_verified: ${today}`) });
    await approve(ws);
    fs.mkdirSync(path.join(ws, "content/vault/lessons/two"), { recursive: true });
    fs.writeFileSync(path.join(ws, "content/vault/lessons/two/README.md"), lessonFile("two", "summary: New.\nlast_verified: 2020-01-01"));
    const h = read(ws);
    for (const id of ["lessons", "lessons-unverified"]) {
      assert.equal(byId(h, id).count, null, id);
      assert.match(byId(h, id).fixes, /You approve.*Review/, id);
    }
    assert.deepEqual(h.unread, [{ source: "lessons", place: "lessons", reason: "1 lesson isn't approved yet and wasn't checked.", checks: ["lessons-unverified", "lessons"] }]);
    // With only a damaged lesson there is nothing to approve.
    const damagedOnly = read(workspace({ "CLAUDE.md": "Rules.\n", "content/vault/lessons/bad/README.md": "---\nid: [never closed\n---\n" }));
    assert.ok(!byId(damagedOnly, "lessons").fixes.includes("You approve"), byId(damagedOnly, "lessons").fixes);
    assert.notEqual(byId(damagedOnly, "lessons-unverified").group, "passing");
  });

  await check("no path of this computer is in the answer, also for a stream file that is missing", () => {
    const ws = workspace({
      "CLAUDE.md": "Rules.\n",
      "content/roadmaps/road/README.md": md("title: Road\nstatus: active", "A roadmap.\n"),
      "content/roadmaps/road/roadmap.yaml": "title: Road\nstreams:\n  - file: streams/none.yaml\n",
    });
    const h = read(ws);
    assert.match(byId(h, "roadmaps").items[0].detail!, /none\.yaml/);
    assert.ok(!JSON.stringify(h).includes(path.basename(ws)), byId(h, "roadmaps").items[0].detail!);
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

  await check("links: definitions with a long title or their address on the next line, and a folder that can't be read", async () => {
    const { brokenMarkdownLinks } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    const ws = workspace({
      "content/a/page.md": [
        '[a]: gone-1.md "The \\"big\\" plan"', '[b]: gone-2.md "a title', 'that goes on"', "[c]:", "  gone-3.md", "",
        "[^1]: [paper](there.md)", "[S]: [paper title](there.md)", "[TODO]: `a.ts`", "Review", "", "[into](evidence/x.md)",
      ].join("\n"),
      "content/a/there.md": "x\n",
      "content/a/evidence/x.md": "x\n",
    });
    const real = fs.readdirSync;
    (fs as any).readdirSync = (p: string, ...rest: unknown[]) => {
      if (String(p).endsWith("evidence")) throw Object.assign(new Error("closed"), { code: "EACCES" });
      return (real as any)(p, ...rest);
    };
    let got;
    try { got = brokenMarkdownLinks(ws); } finally { (fs as any).readdirSync = real; }
    assert.deepEqual(got.broken.map((b) => b.target).sort(), ["gone-1.md", "gone-2.md", "gone-3.md"]);
    assert.deepEqual(got.unread, [{ file: "a/evidence", why: "unreadable" }]);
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

  await check("the old address of the part Knowledge leads to its first check that found something, before one that could not run", async () => {
    const { placeOfKnowledge } = await import("../lib/health-checks");
    const rows = [{ id: "loaded-size", count: 1 }, { id: "lessons", count: null }, { id: "wiki-links", count: 4 }] as const;
    assert.equal(placeOfKnowledge(rows), "loaded-size");
    assert.equal(placeOfKnowledge([...rows, { id: "session-logs", count: 2 }]), "session-logs", "in the order of the former part");
    assert.equal(placeOfKnowledge(rows.slice(1)), "lessons", "one that could not run, where none found something");
    assert.equal(placeOfKnowledge(rows.slice(2)), null);
  });

  await check("doctor warns with the same number and doesn't fail for it", () => {
    const script = path.join(path.dirname(SELF), "..", "..", "..", "ops", "scripts", "doctor.mjs");
    const run = spawnSync(process.execPath, [script, "--ws", broken, "--home", home, "--quick", "--json"], { encoding: "utf8" });
    const rows = JSON.parse(run.stdout.slice(run.stdout.search(/[[{]/))) as { rows?: unknown } | unknown[];
    const list = (Array.isArray(rows) ? rows : rows.rows) as { check: string; result: string; detail: string }[];
    const row = list.find((r) => r.check === "links between files")!;
    assert.deepEqual([row.result, /^(\d+) broken/.exec(row.detail)?.[1]], ["warn", String(byId(problems, "file-links").count)]);
  });

  await check("a process that reads a workspace leaves no folder behind", () => {
    const tmp = temp();
    read(broken, { TMPDIR: tmp, TEMP: tmp, TMP: tmp });
    assert.deepEqual(fs.readdirSync(tmp).filter((n) => n.startsWith("dodd-health-")), []);
  });

  await check("a run with a failed check leaves no folder behind either", () => {
    const tmp = temp();
    const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", SELF, "fail"], { env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp }, encoding: "utf8" });
    assert.equal(run.status, 1, run.stderr.slice(-600));
    assert.match(run.stderr, /made to fail/);
    assert.deepEqual(fs.readdirSync(tmp).filter((n) => n.startsWith("dodd-health-")), []);
  });

  console.log(`health.selftest: ${passed} checks passed`);
}

(READS ? readOne() : process.argv[2] === "fail" ? Promise.reject(new Error("made to fail")) : main()).catch((err) => {
  console.error(err);
  process.exit(1);
});
