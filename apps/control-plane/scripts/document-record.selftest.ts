// @selftest react-server
// Self-test: one document of the Library as its panel and its own page read it (lib/pages/document.ts, app/api/library/record,
// app/api/library/picture, app/api/reports/read), over a made-up workspace.
//   - its text without its title a second time, its fields, its mission, its sessions, and what replaces, cites and links it;
//   - links and pictures beside it lead somewhere, or say that they don't; a picture is one by its bytes and never from outside;
//   - one that the list doesn't have is as whole as the others;
//   - not there, unreadable, a folder that can't be looked into and a damaged header: each says what it is, without a path of this PC;
//   - what can be done with it, for every kind.
// Run: node --conditions=react-server --import tsx scripts/document-record.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { homeOf, itemPage } from "../lib/pages/library-fields";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-document-record-")));
process.env.DODD_HOME = path.join(root, "ws");
process.env.TZ = "Pacific/Pago_Pago"; // eleven hours behind UTC
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

const at = (id: string) => path.join(root, "ws", "content", ...id.split("/"));
const put = (id: string, header: string, body: string | Buffer = "Text.") => {
  fs.mkdirSync(path.dirname(at(id)), { recursive: true });
  fs.writeFileSync(at(id), header ? `---\n${header}\n---\n\n${body}\n` : body);
};
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const MISSION = "missions/2026-12-01-audit/README.md";
const session = (day: string, file = "summary.md") => `missions/2026-12-01-audit/sessions/2026-12-${day}-look/${file}`;
const RULE = "vault/decisions/rounding/README.md", NEWER = "vault/decisions/rounding-again/README.md";
const REPORT = "ops-runs/health/2026-12/2026-12-03-health.md";

fs.mkdirSync(path.join(root, "ws"), { recursive: true });
fs.writeFileSync(path.join(root, "ws", "dodd.config.yaml"), "moduleRoots: []\n");
put(MISSION, "type: mission\ntitle: Audit\nstatus: active\nproject: ATLAS\ntags: [Money]\ncreated: 2026-12-01\nlast_seen: 2026-12-02T05:00:00Z\nempty:\nrelated: [[rounding]]", [
  "# Audit", "", "See [[rounding]] and [[never-written]].",
  "[the rule](../../vault/decisions/rounding/README.md) [its folder](../../vault/decisions/rounding) [a log](run.log) [out](../../../dodd.config.yaml) [the web](https://example.com/a) [below](#end)",
  "![A shot](shot.png) ![Gone](gone.png) ![](../../../../secret.png)",
].join("\n"));
put("missions/2026-12-01-audit/shot.png", "", PNG);
put("missions/2026-12-01-audit/fake.png", "", "<!doctype html><script>alert(1)</script>");
put("missions/2026-12-01-audit/run.log", "", "a log");
fs.writeFileSync(path.join(root, "secret.png"), PNG);
// The names of files that Dodd's own checkout has at its top, too.
const PLAN = "missions/2026-12-01-audit/plan.md";
put(PLAN, "title: Plan", [
  "[start](README.md) [again](./README.md) [here](.) [agents](AGENTS.md) [news](CHANGELOG.md) [the shelf](../../README.md) [a look](sessions/2026-12-02-look) [from the top](vault/decisions/rounding/README.md)",
  "![Big](big.png) ![Fake](fake.png) ![Logo](docs/assets/banner-dark.svg)",
].join("\n"));
put("missions/2026-12-01-audit/big.png", "", Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]));
for (const day of ["02", "03", "04"]) put(session(day), `title: Look ${day}\ndate: 2026-12-${day}\nsummary: What was **done**.`, "The log.");
put(session("03", "learnings.md"), "title: What was learned", "It rounds twice.");
put(RULE, `title: Round at the line\ndate: 2026-10-01\nsources:\n  - ${REPORT}\n  - https://example.com/rules`, "Why it is so.");
put(NEWER, "title: Round at the invoice\ndate: 2026-11-01\nsupersedes: [[rounding]]", "Why it changed.");
put(REPORT, "title: 2026\ndate: 2026-12-03\njob: health\nreviewed: false", "# Another heading\n\nNothing found.");
put("vault/learnings/broken/README.md", "title: Ledger: with a colon", "Its text.");
put("vault/learnings/nothing/README.md", "title: Nothing yet", "");

const load = async (id: string) => (await import("../lib/pages/document")).loadDocument(id);

test("a mission: its text, its fields, its links and its sessions", async () => {
  const files = () => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const f = path.join(e.parentPath, e.name); return [f, fs.statSync(f).mtimeMs]; });
  const before = files();
  const d = await load(MISSION);
  assert.deepEqual([files(), d.error, d.partial], [before, undefined, []], "reading writes nothing");
  assert.deepEqual([d.title, d.kind, d.status, d.project, d.slug, d.tags, d.mission], ["Audit", "mission", "active", "ATLAS", "2026-12-01-audit", ["money"], undefined]);
  assert.doesNotMatch(d.html, /<h1/, "the title is not said twice");
  const fields = Object.fromEntries(d.fields.map((f) => [f.name, f.value]));
  assert.deepEqual([fields.created, fields.related, "empty" in fields, "title" in fields, "status" in fields], ["2026-12-01", ["rounding"], false, false, false]);
  assert.match(String(fields["last seen"]), /2026-12-01/, "an instant is on the workspace's clock");

  // Every link leads into the Library or says that it doesn't.
  const rule = `href="/library?item=${encodeURIComponent(RULE)}"`;
  assert.equal(d.html.split(rule).length - 1, 3, d.html);
  for (const words of ["never-written (no document has this name)", "a log (not in the Library)", "out (not in the Library)", "Gone (this picture is not there, or can't be shown)", "A picture (this picture is not there, or can't be shown)"]) assert.ok(d.html.includes(words), `${words}: ${d.html}`);
  assert.match(d.html, /<a href="https:\/\/example\.com\/a"[^>]*>the web<\/a>/);
  assert.match(d.html, /<a href="#end"/);
  assert.match(d.html, /<img src="\/api\/library\/picture\?id=missions%2F2026-12-01-audit%2Fshot\.png" alt="A shot"/);
  assert.doesNotMatch(d.html, /secret|broken|data-target-id/);

  assert.deepEqual(d.sessions!.map((s) => [s.id, s.title, s.summary, s.files, s.date]), [
    [session("04"), "Look 04", "What was done.", 0, "2026-12-04"], [session("03"), "Look 03", "What was done.", 1, "2026-12-03"], [session("02"), "Look 02", "What was done.", 0, "2026-12-02"],
  ]);
  assert.deepEqual(d.linksTo, [{ id: RULE, title: "Round at the line", date: "2026-10-01" }, { id: null, title: "never-written" }]);
});

test("an address counts from the document's own folder, and never leads into Dodd's own code", async () => {
  const { html } = await load(PLAN);
  const to = (words: string) => new RegExp(`<a href="([^"]*)"[^>]*>${words}</a>`).exec(html)?.[1];
  const item = (id: string) => `/library?item=${encodeURIComponent(id)}`;
  assert.deepEqual([to("start"), to("again"), to("here")], [item(MISSION), item(MISSION), item(MISSION)], html);
  assert.deepEqual([to("a look"), to("from the top")], [item(session("02")), item(RULE)]);
  for (const words of ["agents (not in the Library)", "news (not in the Library)", "the shelf (not in the Library)", ...["Big", "Fake", "Logo"].map((name) => `${name} (this picture is not there, or can't be shown)`)]) assert.ok(html.includes(words), `${words}: ${html}`);
});

test("one session that says too little or can't be read takes nothing from its mission", async () => {
  const odd = "missions/2026-12-03-odd/README.md", log = (day: string) => `missions/2026-12-03-odd/sessions/2026-12-${day}-log/summary.md`;
  put(odd, "title: Odd", "Text.");
  put(log("05"), "title: Fifth\nsummary: 2026", "Text.");
  put(log("06"), "title: Sixth\nsummary: 2026-12-06", "Text.");
  put(log("07"), "title: Seventh", "Text.");
  const read = fs.readFileSync;
  fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...more: []) => { if (path.resolve(String(file)) === at(log("07"))) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }); return read(file, ...more); }) as typeof read;
  try {
    const d = await load(odd);
    assert.deepEqual([d.error, d.partial], [undefined, []]);
    assert.deepEqual(d.sessions!.map((s) => [s.id, s.summary]).slice(1), [[log("06"), "2026-12-06"], [log("05"), "2026"]]);
    assert.match(d.sessions![0]!.summary, /^Its file can't be read: /);
    assert.ok(!d.sessions![0]!.summary.includes(root));
  } finally {
    fs.readFileSync = read;
  }
});

test("a session, and a file beside it that the list doesn't have", async () => {
  const main = await load(session("03"));
  assert.deepEqual([main.project, main.mission], ["ATLAS", { slug: "2026-12-01-audit", title: "Audit" }], "the project of its mission");
  assert.deepEqual([main.session!.older?.title, main.session!.newer?.title, main.session!.files], ["Look 02", "Look 04", [{ id: session("03", "learnings.md"), title: "learnings.md" }]]);
  assert.equal(main.sessions, undefined);
  const { loadLibraryPage } = await import("../lib/pages/library");
  const id = session("03", "learnings.md");
  assert.ok(!(await loadLibraryPage()).rows.some((r) => r.id === id));
  const file = await load(id);
  assert.deepEqual([file.error, file.missing, file.title, file.project, file.mission?.title], [undefined, undefined, "What was learned", "ATLAS", "Audit"]);
  assert.match(file.html, /It rounds twice\./);
  assert.deepEqual(file.session!.files.map((f) => f.id), [session("03")]);
});

test("what replaces it, what it stands on, and who names it", async () => {
  const old = await load(RULE), newer = await load(NEWER), report = await load(REPORT);
  assert.deepEqual(old.replacedBy, [{ id: NEWER, title: "Round at the invoice", date: "2026-11-01" }]);
  assert.deepEqual(newer.replaces.map((d) => d.id), [RULE]);
  assert.deepEqual(old.linkedFrom.map((d) => d.id), [MISSION]);
  assert.deepEqual(old.sources.map((s) => [s.itemId, s.href, s.problem]), [[REPORT, undefined, undefined], [undefined, "https://example.com/rules", undefined]]);
  assert.deepEqual(report.citedBy.map((d) => d.id), [RULE]);
  assert.deepEqual([report.title, report.reviewed, report.job], ["2026", false, "health"], "a title of digits is one");
  assert.match(report.html, /<h1[^>]*>Another heading/, "a heading that is not the title stays");
  assert.equal((await load("vault/learnings/nothing/README.md")).html.trim(), "");
});

test("not there, unreadable, and a damaged header", async () => {
  for (const id of ["vault/never/README.md", "vault/decisions", "", "../dodd.config.yaml", "vault/../vault/decisions/rounding/README.md", "missions/2026-12-01-audit/run.log", "vault\\decisions\\rounding\\README.md"]) {
    const none = await load(id);
    assert.deepEqual([none.missing, none.error], [true, undefined], id);
  }
  const damaged = await load("vault/learnings/broken/README.md");
  assert.match(damaged.html, /Its text\./);
  assert.deepEqual(damaged.partial.map((p) => p.name), ["content/vault/learnings/broken/README.md"]);
  assert.match(damaged.partial[0]!.reason, /^Its details at the top can't be read: .+\. The whole file is shown as text\.$/);

  const { GET } = await import("../app/api/library/record/route");
  const get = (id: string) => GET(new Request(`http://localhost/api/library/record?id=${encodeURIComponent(id)}`));
  assert.deepEqual([(await (await get(RULE)).json()).title, (await (await get("vault/never/README.md")).json()).missing], ["Round at the line", true]);

  // A file that is there and can't be opened, and a folder that can't be looked into: neither is "gone".
  const read = fs.readFileSync;
  const locked = Object.assign(new Error(`EACCES: permission denied, open '${at(NEWER)}'`), { code: "EACCES" });
  fs.utimesSync(at(NEWER), new Date(), new Date(Date.now() + 60_000)); // not from what was kept
  fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...more: []) => { if (path.resolve(String(file)) === at(NEWER)) throw locked; return read(file, ...more); }) as typeof read;
  try {
    const shut = await load(NEWER);
    assert.deepEqual([shut.missing, shut.error?.reason.startsWith("content/vault/decisions/rounding-again/README.md can't be read: ")], [undefined, true]);
    assert.ok(!shut.error!.reason.includes(root), shut.error!.reason);
  } finally {
    fs.readFileSync = read;
  }
  assert.equal((await load(NEWER)).error, undefined, "and it is there again");
});

test("a picture beside a document", async () => {
  const { GET } = await import("../app/api/library/picture/route");
  const get = (id: string) => GET(new Request(`http://localhost/api/library/picture?id=${encodeURIComponent(id)}`));
  const shot = get("missions/2026-12-01-audit/shot.png");
  assert.deepEqual([shot.status, shot.headers.get("content-type"), Buffer.from(await shot.arrayBuffer()).equals(PNG)], [200, "image/png", true]);
  assert.match(shot.headers.get("content-security-policy")!, /^sandbox; default-src 'none'/);
  for (const id of ["missions/2026-12-01-audit/fake.png", "missions/2026-12-01-audit/run.log", MISSION, "missions/2026-12-01-audit", "missions/2026-12-01-audit/gone.png", "missions/2026-12-01-audit/big.png", "docs/assets/banner-dark.svg", "../../secret.png", "missions/../../../secret.png", ""]) assert.equal(get(id).status, 404, id);
});

test("a report that can't be marked says why", async () => {
  const { POST } = await import("../app/api/reports/read/route");
  const mark = async (reviewed: boolean) => {
    const answer = await POST(new Request("http://localhost/api/reports/read", { method: "POST", body: JSON.stringify({ id: REPORT.replace("ops-runs/", ""), reviewed }) }));
    return [answer.status, (await answer.json()).error];
  };
  assert.deepEqual([await mark(true), (await load(REPORT)).reviewed], [[200, undefined], true], "the next reading has it");
  const write = fs.writeFileSync, rename = fs.renameSync;
  const full = () => { throw Object.assign(new Error(`ENOSPC: no space left on device, write '${at(REPORT)}'`), { code: "ENOSPC" }); };
  Object.assign(fs, { writeFileSync: full, renameSync: full });
  try {
    const [status, error] = await mark(false);
    assert.equal(status, 500);
    assert.match(error, /^Its file can't be written: /);
    assert.ok(!error.includes(root), error);
  } finally {
    Object.assign(fs, { writeFileSync: write, renameSync: rename });
  }
  assert.equal((await load(REPORT)).reviewed, true);
});

test("where each kind is worked with", () => {
  const home = (kind: string, id: string, slug?: string) => { const to = homeOf({ id, kind, slug }); return to && [to.label, to.href]; };
  assert.deepEqual([
    home("mission", MISSION, "2026-12-01-audit"), home("lesson", "vault/lessons/one-thing/README.md"), home("roadmap", "roadmaps/year/README.md"),
    home("task", "tasks/T-0042-do-it.md"), home("inbox-item", "inbox/a note.md"), home("report", REPORT), home("decision", RULE),
  ], [
    ["Open mission", "/missions?mission=2026-12-01-audit"], ["Open in Lessons", "/library/lessons?lesson=one-thing"], ["Open roadmap", "/roadmaps/year"],
    ["Open the task", "/tasks?task=T-0042"], ["Open in Inbox", "/inbox?note=inbox%2Fa%20note.md"], null, null,
  ]);
  assert.equal(itemPage("inbox/50% of it.md"), "/library/item/inbox/50%25%20of%20it.md");
});
