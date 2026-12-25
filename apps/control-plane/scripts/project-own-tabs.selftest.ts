// @selftest react-server
// The tabs that a project brings itself (app/projects/[key]/tabs/custom/load.ts), on a made-up workspace: a report that is there, missing,
// too large, damaged or not allowed, one whose id is now a tab of Dodd's own, the app before and after its approval, and which tab opens.
// How the documents are built and served: scripts/project-documents.selftest.ts. What is drawn: e2e/specs/42-project-own-tabs.spec.mjs.
//
//   node --conditions=react-server --import tsx scripts/project-own-tabs.selftest.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), "dodd-own-tabs-")));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0" });
for (const key of ["DODD_WORKSPACE", "DODD_STAGING"]) delete process.env[key];
// Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

const at = (rel: string) => path.join(workspace, rel);
const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), text);
};
let passed = 0;
const check = async (name: string, fn: () => unknown) => {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    process.exitCode = 1;
    console.log(`  FAIL  ${name}\n${(error as Error).message.split("\n").slice(0, 12).join("\n")}`);
  }
};
/** Nothing in this folder can be opened meanwhile. Rights can't do that on every system. */
const shut = async (rel: string, fn: () => Promise<void> | void, calls = ["openSync", "readFileSync", "readdirSync"]) => {
  const real = Object.fromEntries(calls.map((name) => [name, (fs as unknown as Record<string, unknown>)[name]]));
  for (const [name, call] of Object.entries(real)) {
    Object.assign(fs, { [name]: (file: unknown, ...rest: unknown[]) => {
      if (typeof file === "string" && !path.relative(at(rel), file).startsWith("..")) throw Object.assign(new Error(`EACCES: permission denied, open '${file}'`), { code: "EACCES" });
      return (call as (...all: unknown[]) => unknown).call(fs, file, ...rest);
    } });
  }
  try { await fn(); } finally { Object.assign(fs, real); }
};
const DIR = "content/projects/atlas", WEEKLY = `${DIR}/reports/weekly.html`;
const manifest = (nav: string, more = "") => put(`${DIR}/project.yaml`, `version: 1\nkey: AA\nname: Atlas\nui:\n${more}  nav:\n${nav}`);
const NAV = "    - {id: weekly, label: Weekly report, path: reports/weekly.html}\n    - {id: gone, label: Gone report, path: reports/gone.html}\n    - {id: big, label: Big report, path: reports/big.html}\n";

async function main() {
  put("dodd.config.yaml", "moduleRoots: []\n");
  manifest(NAV);
  put(WEEKLY, "<h1>Weekly report</h1>");
  put(`${DIR}/reports/big.html`, "a".repeat(1024 * 1024 + 1));
  const { loadApp, loadReport, ownTabs, reportFile } = await import("../app/projects/[key]/tabs/custom/load");
  const { findProject } = await import("../lib/pages/project");
  const { whichTab } = await import("../lib/pages/project-tab");
  const { bringsScript, reportDocument, versionOf } = await import("../lib/project-documents");
  const { closedApp } = await import("../lib/project-access");
  const activation = await import("@dodd/activation");
  const own = () => {
    const found = findProject("AA");
    assert.ok("project" in found);
    return ownTabs(found.project);
  };

  await check("a report says why it can't be shown: missing, too large, a folder in its place", async () => {
    assert.deepEqual([...own().closed], ["gone", "big"]);
    const gone = await loadReport("AA", "gone"), big = await loadReport("AA", "big");
    assert.deepEqual([gone.missing, gone.path, gone.shown, gone.error], [true, "reports/gone.html", undefined, undefined]);
    assert.deepEqual([big.missing, big.shown], [false, undefined]);
    assert.match(big.reason!, /over 1 MB/);
    assert.ok(reportFile("AA", "big"), "a file that is too large is watched, for when it is saved smaller");
    fs.mkdirSync(at(`${DIR}/reports/gone.html`));
    const folder = await loadReport("AA", "gone");
    assert.deepEqual([folder.missing, folder.shown], [false, undefined], "something is there, so it isn't missing");
    fs.rmdirSync(at(`${DIR}/reports/gone.html`));
    assert.match((await loadReport("AA", "never")).error!.reason, /not in the project any more/);
  });

  await check("another text, kit style or name is another version; the same file is the same", async () => {
    const version = async () => (await loadReport("AA", "weekly")).shown!.version;
    const first = await version();
    assert.equal(await version(), first);
    put(WEEKLY, "<h1>Weekly report</h1><p>More</p>");
    const second = await version();
    assert.notEqual(second, first);
    put("content/_kit/dodd-kit.css", "h1 { color: teal }");
    assert.notEqual(await version(), second);
    put("content/_kit/dodd-kit.css", "@import 'x.css';");
    const { shown } = await loadReport("AA", "weekly");
    assert.deepEqual([shown!.version, /was not used/.test(shown!.kitNotice!)], [second, true]);
    fs.rmSync(at("content/_kit"), { recursive: true });
    assert.match(versionOf("a"), /^[0-9a-f]{64}$/);
  });

  await check("hash, size and time of a report are those of the version that is shown, also when the file changes while it is read", async () => {
    const real = fs.openSync;
    let n = 0, writing = false;
    Object.assign(fs, { openSync: (file: fs.PathLike, ...rest: [never, never]) => {
      if (!writing && String(file).endsWith("weekly.html")) {
        writing = true;
        put(WEEKLY, `<h1>Weekly report ${"I".repeat(++n)}</h1>`);
        writing = false;
      }
      return real(file, ...rest);
    } });
    const { shown } = await loadReport("AA", "weekly").finally(() => Object.assign(fs, { openSync: real }));
    assert.ok(n > 1, "it is read more than once");
    const bytes = fs.readFileSync(at(WEEKLY)), found = findProject("AA");
    assert.deepEqual([shown!.provenance.sha256, shown!.provenance.bytes], [createHash("sha256").update(bytes).digest("hex"), bytes.length]);
    assert.ok("project" in found);
    const asked = (stamp: string) => reportDocument(workspace, found.project.record!, "weekly", stamp);
    const document = asked(shown!.stamp);
    assert.ok(document.ok && document.html.includes("I".repeat(n)));
    put(WEEKLY, "<h1>Weekly report</h1>");
    const is = () => (loadReport("AA", "weekly")).then((r) => r.shown!);
    const refuses = (stamp: string, why: string) => {
      const answer = asked(stamp);
      assert.deepEqual([answer.ok, "status" in answer && answer.status], [false, 409], why);
    };
    refuses(shown!.stamp, "a frame never gets another version than its page speaks of");
    // What the page says beside the words belongs to it, too: when it was changed, and a notice.
    const one = await is();
    fs.utimesSync(at(WEEKLY), 1_700_000_000, 1_700_000_000);
    refuses(one.stamp, "saved again");
    const again = await is();
    assert.equal(again.version, one.version, "the words are the same, so an open frame stays");
    put("content/_kit/dodd-kit.css", "@import 'x.css';");
    refuses(again.stamp, "with a notice about the kit's stylesheet");
    assert.equal((await is()).version, one.version);
    fs.rmSync(at("content/_kit"), { recursive: true });
    // It goes between the two readings of one request.
    let reads = 0;
    Object.assign(fs, { openSync: (file: fs.PathLike, ...rest: [never, never]) => {
      if (String(file).endsWith("weekly.html") && ++reads === 2) fs.rmSync(at(WEEKLY));
      return real(file, ...rest);
    } });
    try { assert.match((asked("") as { reason: string }).reason, /does not exist|cannot be read/); } finally { Object.assign(fs, { openSync: real }); }
    assert.equal(reads, 2);
    put(WEEKLY, "<h1>Weekly report</h1>");
  });

  await check("a script of the report's own is told from its data and from one that is commented out", async () => {
    for (const [markup, brings] of [
      ["<script>draw()</script>", true], ['<SCRIPT src="x.js"></SCRIPT>', true], ['<script type="module">draw()</script>', true], ['<script type="text/javascript">draw()</script>', true],
      ['<script type="application/json">{}</script>', false], ["<script id=a type=application/ld+json>{}</script>", false], ['<script type="text/template"><p></p></script>', false],
      ["<!-- <script>draw()</script> --><p>One</p>", false], ["<p>&lt;script&gt;</p>", false],
      ["<!-- one --><script>draw()</script><!-- two -->", true], ["<!--><script>draw()</script>", true], ["<p>One</p><!-- <script>draw()</script>", false],
      ['<script type="application/json">{"a":"<!-- <script>"}</script><p>One</p>', false], ['<script type="application/json">{"a":"<!--"}</script><script>draw()</script>', true],
      ["<style>/* <!-- */</style><script>draw()</script>", true], ["<title><script></title><p>One</p>", false], ["<textarea><!--</textarea><script>draw()</script>", true],
      ["<title-bar><script>draw()</script></title-bar>", true], ["<script-note>One</script-note>", false], ["<script type='text/x-javascript'>draw()</script>", true],
      ["<!-- one --!><script>draw()</script>", true], ["<!---><script>draw()</script>", true], ["<!----><script>draw()</script>", true],
    ] as const) assert.equal(bringsScript(markup), brings, markup);
  });

  await check("a large report is read fast", async () => {
    const full = (text: string) => text.repeat(Math.floor((1024 * 1024) / text.length));
    for (const [start, text, brings] of [
      ["", "<!--", false], ["", "<!-- -->", false], ["", "<script type=text/plain ", false], ["", "<script type=text/plain>", false], ["", "<script type=text/plain></script>", false],
      ["", "<style>", false], ["", "<style></style>", false], ["<!--", "--", false],
      ["<script", " type=application/a+", true], ["<script type", " ", true],
    ] as const) {
      const markup = start + full(text), started = performance.now();
      assert.equal(bringsScript(markup), brings, start + text);
      const took = performance.now() - started;
      assert.ok(took < 1000, `${start}${text}: ${Math.round(took)} ms`);
    }
    put(WEEKLY, full("<!--"));
    const started = performance.now();
    assert.ok((await loadReport("AA", "weekly")).shown);
    assert.ok(performance.now() - started < 3000, "the page itself");
    put(WEEKLY, "<h1>Weekly report</h1>");
  });

  await check("a page whose id is now one of Dodd's own keeps its name under a new id, and says so; Settings was never free", async () => {
    manifest("    - {id: missions, label: Our plan, path: reports/weekly.html}\n    - {id: missions-page, label: Other, path: reports/weekly.html}\n    - {id: settings, label: Set, path: reports/set.html}\n", "  defaultTab: missions\n");
    const { reports, moved, notices } = own();
    assert.deepEqual(reports.map((r) => [r.id, r.label, r.state]), [["missions-page-2", "Our plan", "ok"], ["missions-page", "Other", "ok"]]);
    assert.deepEqual([...moved], [["missions", "missions-page-2"]]);
    assert.equal(notices.length, 2);
    assert.match(notices[0]!, /^“missions” is now one of Dodd's own tabs, so the page reports\/weekly\.html has the id “missions-page-2”/);
    assert.match(notices[1]!, /reports\/set\.html has no tab: “settings”/);
    assert.ok((await loadReport("AA", "missions-page-2")).shown);
    // Until 0.65 a file of that name in the project's folder had the id without a line in project.yaml.
    manifest(NAV, "  defaultTab: roadmaps\n");
    put(`${DIR}/roadmaps.html`, "<h1>Our roads</h1>");
    const byName = own();
    assert.deepEqual([[...byName.moved], byName.reports.filter((r) => r.was).map((r) => r.path)], [[["roadmaps", "roadmaps-2"]], ["roadmaps.html"]]);
    assert.match(byName.notices.join(), /the page roadmaps\.html has the id “roadmaps-2”\. Give the file another name/);
    // A page in project.yaml that has the id goes first.
    manifest("    - {id: roadmaps, label: Written, path: reports/weekly.html}\n");
    assert.deepEqual([...own().moved], [["roadmaps", "roadmaps-page"]]);
    fs.rmSync(at(`${DIR}/roadmaps.html`));
    manifest(NAV);
  });

  await check("which tab opens", () => {
    const tabs = [["overview", "Overview"], ["missions", "Missions"], ["weekly", "Weekly report"], ["missions-page", "Our plan"], ["app", "App"]].map(([id, name]) => ({ id: id!, name: name! }));
    const said = { closed: new Set(["weekly", "app"]), moved: new Map([["missions", "missions-page"]]) };
    assert.deepEqual(whichTab(tabs, "app", undefined, said), { id: "app" }, "asked for, it says in its own place why it is closed");
    assert.deepEqual(whichTab(tabs, "missions", "missions", said), { id: "missions" }, "an address means Dodd's own tab");
    assert.deepEqual(whichTab(tabs, null, "missions", said), { id: "missions-page" }, "project.yaml means the page it names");
    assert.match(whichTab(tabs, null, "weekly", said).why!, /opens with “Weekly report”, which can't be shown now/);
    assert.match(whichTab(tabs, null, "nowhere", said).why!, /“nowhere”, which it doesn't have/);
    assert.match(whichTab(tabs, "constructor", "missions", said).why!, /no tab “constructor”/);
    assert.deepEqual([whichTab(tabs, null, undefined, said), whichTab(tabs, "", undefined, said)], [{}, {}]);
  });

  await check("the app: paused, waiting, approved, another version waiting, damaged", async () => {
    put(`${DIR}/app/view.yaml`, "schema: dodd.view/1\nlabel: Atlas app\nentry: index.html\nactions: [task.get]\n");
    put(`${DIR}/app/index.html`, "<h1>Atlas app</h1>");
    const status = async () => { const { access, version, newer, error } = await loadApp("AA"); return [error, access.app.status, Boolean(version), newer]; };
    const approve = () => {
      const row = activation.pendingGroups(workspace).groups.find((g) => g.group === "view:AA/app")!;
      activation.approveGroup(workspace, { group: row.group, expectedCurrentDigest: row.current!.digest, expectedApprovedDigest: row.approved?.effectiveDigest ?? null });
    };
    assert.deepEqual([own().app, own().closed.has("app"), await status()], [true, true, [undefined, "none", false, false]]);
    activation.approveCurrentGroups(workspace, { expected: {} });
    assert.deepEqual(await status(), [undefined, "unapproved", false, false]);
    assert.match(closedApp("AA", { status: "none" }).words, /^This app waits for your approval\. .* in Review /);
    assert.deepEqual(closedApp("AA", { status: "unapproved" }), { words: "Waiting for approval", wrong: false, href: "/review?item=activation%3Aview%3AAA%2Fapp" });
    approve();
    assert.deepEqual([own().closed.has("app"), await status()], [false, [undefined, "ok", true, false]]);
    const { version } = await loadApp("AA");
    put(`${DIR}/app/index.html`, "<h1>Atlas app, better</h1>");
    assert.deepEqual([await status(), (await loadApp("AA")).version], [[undefined, "ok", true, true], version], "the approved one goes on");
    approve();
    const { version: second } = await loadApp("AA");
    assert.notEqual(second, version);
    put(`${DIR}/app/view.yaml`, "schema: dodd.view/1\nlabel: Atlas app\nentry: index.html\nactions: [task.get, task.update]\n");
    assert.deepEqual(await status(), [undefined, "ok", true, true]);
    approve();
    assert.notEqual((await loadApp("AA")).version, second, "the document is the same, the approval is another one");
    // A folder that can't be opened: of another project it is no matter, of this one the approved app goes on and nobody knows what waits.
    put("content/projects/bolt/project.yaml", "version: 1\nkey: BB\nname: Bolt\n");
    put("content/projects/bolt/app/view.yaml", "schema: dodd.view/1\nlabel: Bolt app\nentry: index.html\n");
    put("content/projects/bolt/app/index.html", "<h1>Bolt app</h1>");
    await shut("content/projects/bolt/app", async () => {
      assert.throws(() => activation.pendingGroups(workspace), /EACCES/, "it really can't be opened");
      assert.deepEqual(await status(), [undefined, "ok", true, false]);
    });
    await shut(`${DIR}/app`, async () => assert.deepEqual(await status(), [undefined, "ok", true, null]));
    await shut(`${DIR}/app`, () => assert.equal(own().app, true, "a folder that may not be looked into is no missing app"), ["lstatSync"]);
    const objects = at(".dodd/activation/objects");
    for (const file of fs.readdirSync(objects, { recursive: true, withFileTypes: true })) if (file.isFile()) fs.writeFileSync(path.join(file.parentPath, file.name), "damaged");
    assert.deepEqual([own().closed.has("app"), (await status()).slice(0, 2)], [true, [undefined, "damaged"]]);
    assert.equal(closedApp("AA", { status: "damaged" }).wrong, true);
  });

  fs.rmSync(workspace, { recursive: true, force: true });
  console.log(`own tabs: ${passed} checks passed`);
}
void main();
