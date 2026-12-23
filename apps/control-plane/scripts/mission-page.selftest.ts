// @selftest react-server
// Self-test: what a mission's own page reads beside its panel (lib/pages/mission-page.ts), over a made-up workspace.
//   - the day it started, from its file or else its folder;
//   - the finished tasks, the last closed first, and every task's priority;
//   - its README without the heading that the page has already, what its frontmatter says, and nothing of it that runs;
//   - a file that can't be read keeps the rest (damaged and not allowed), and without its README there is no mission, as with a name that is
//     no folder of one. "Not allowed" is a read in a child process of this file, with ops/scripts/lib/fault-preload.mjs.
// Run: node --conditions=react-server --import tsx scripts/mission-page.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const CHILD = process.env.MISSION_PAGE_ASK === "1";
const root = CHILD ? process.env.DODD_HOME! : fs.mkdtempSync(path.join(os.tmpdir(), "dodd-mission-page-"));
process.env.DODD_HOME = root;
const put = (file: string, text: string) => {
  const to = path.join(root, "content", file);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, text);
};
// Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

const readme = "---\ntype: mission\ntitle: Payouts reliability\nstatus: active\nproject: ATLAS\nstarted: 2026-12-02\ntags: [money, retries]\n---\n\n# Payouts reliability\n\n## Goal\n\nKeep payouts moving.\n\n<script>alert(1)</script>\n\nSee [[2026-11-20-dated]].\n";
const task = (id: string, fields: string) => put(`tasks/${id}-task.md`, `---\nid: ${id}\nkey: ${id.replace("T-000", "ATLAS-")}\nproject: ATLAS\nowner: me\ncreated: 2026-12-01T08:00:00Z\nlinks: ["[[payouts]]"]\n${fields}\n---\n`);
if (!CHILD) {
  fs.writeFileSync(path.join(root, "dodd.config.yaml"), "moduleRoots: []\n");
  put("tasks/settings.yaml", "projects:\n  - { key: ATLAS, name: Atlas }\n");
  task("T-0001", 'title: Open one\nstatus: todo\npriority: p1\nupdated: 2026-12-03T08:00:00Z');
  task("T-0002", "title: Closed early\nstatus: done\ndone_at: 2026-12-02T08:00:00Z\nupdated: 2026-12-09T08:00:00Z");
  task("T-0003", "title: Closed late\nstatus: done\ndone_at: 2026-12-04T08:00:00Z\nupdated: 2026-12-04T08:00:00Z");
  put("missions/payouts/README.md", readme);
  put("missions/2026-11-20-dated/README.md", "---\ntype: mission\nstatus: draft\n---\n\n## Only a part\n");
}

const load = async () => ({ ...(await import("../lib/pages/mission-page")), ...(await import("../lib/content-watch")) });
const read = async (slug: string) => {
  const { loadMissionPage, closeContentWatchers } = await load();
  closeContentWatchers();
  return loadMissionPage(slug);
};
const check = (name: string, body: () => Promise<void>) => { if (!CHILD) test(name, body); };
if (!CHILD) after(async () => {
  (await load()).closeContentWatchers();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

check("the page of a mission", async () => {
  const one = await read("payouts");
  assert.deepEqual([one.error, one.partial, one.started], [undefined, [], "2026-12-02"]);
  assert.deepEqual(one.tasks.map((t) => [t.title, t.priority]), [["Open one", "P1"]]);
  assert.deepEqual(one.closed.map((t) => t.title), ["Closed late", "Closed early"], "the last closed first, whatever changed since");
  assert.equal(one.lastActivity, "2026-12-09T08:00:00.000Z");
  const html = String(one.readme!.html);
  assert.doesNotMatch(html, /<h1|<script/);
  assert.match(html, /<h2[^>]*>Goal<\/h2>/);
  assert.match(html, /href="\/library\?item=[^"]*2026-11-20-dated[^"]*"/);
  assert.deepEqual(one.readme!.fields.map((f) => f.name), ["type", "title", "status", "project", "started", "tags"]);
  assert.deepEqual(JSON.parse(JSON.stringify(one.readme!.fields.slice(-2))), [{ name: "started", value: "2026-12-02" }, { name: "tags", value: ["money", "retries"] }]);

  const dated = await read("2026-11-20-dated");
  assert.deepEqual([dated.started, dated.tasks, dated.closed], ["2026-11-20", [], []], "without a day in its file, the one of its folder");
  assert.match(String(dated.readme!.html), /Only a part/);
});

check("a damaged file, and a name that is none", async () => {
  put("missions/payouts/README.md", "---\ntitle: [\n---\n");
  const one = await read("payouts");
  assert.deepEqual([one.status, one.readme, one.started, one.lastActivity, one.tasks.length, one.closed.length], [null, null, null, null, 1, 2]);
  assert.deepEqual(one.partial.map((p) => p.name), ["content/missions/payouts/README.md"]);
  put("missions/payouts/README.md", readme);
  assert.equal((await read("payouts")).status, "active");

  for (const slug of ["never-there", "../tasks", "..", ""]) assert.equal((await read(slug)).missing, true, slug);
});

check("a README that is not there, and one that is not allowed", async () => {
  fs.rmSync(path.join(root, "content", "missions/payouts/README.md"));
  assert.equal((await read("payouts")).missing, true);
  put("missions/payouts/README.md", readme);

  const preload = new URL("../../../ops/scripts/lib/fault-preload.mjs", pathToFileURL(process.argv[1]!)).href;
  const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", preload, process.argv[1]!], {
    encoding: "utf8", env: { ...process.env, NODE_TEST_CONTEXT: "", MISSION_PAGE_ASK: "1", DODD_FAULTS: JSON.stringify([{ op: "readFileSync", match: path.join(root, "content", "missions/payouts/README.md"), code: "EACCES", times: 10_000 }]) },
  });
  assert.equal(run.status, 0, run.stderr);
  const one = JSON.parse(run.stdout.trim().split("\n").at(-1)!);
  assert.deepEqual([one.status, one.readme, one.tasks, one.partial], [null, null, 1, ["content/missions/payouts/README.md"]]);
});

if (CHILD) void read("payouts").then(async (one) => {
  (await load()).closeContentWatchers();
  console.log(JSON.stringify({ status: one.status, readme: one.readme, tasks: one.tasks.length, partial: one.partial.map((p) => p.name) }));
});
