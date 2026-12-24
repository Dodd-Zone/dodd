// @selftest react-server
// A page that a pack writes itself (lib/data/pack-snapshot.ts) and its document (lib/snapshot-document.ts):
//   - not written yet is null; damaged, without a page, too large, a folder, not allowed and a link that leads out of the cache each say so,
//     without a folder of this PC, and it reads again after the repair;
//   - the document can run nothing and ask no address, and its links lead to a page of the dashboard, to an https address, to a place in it, or nowhere.
// The browser is in e2e/specs/42-pack-pages.spec.mjs.
//   node --conditions=react-server --import tsx scripts/pack-snapshot.selftest.ts   (from apps/control-plane)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { readPackSnapshot as Read } from "../lib/data/pack-snapshot";
import { snapshotDocument, snapshotLink, SNAPSHOT_SANDBOX } from "../lib/snapshot-document";

const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-pack-page-"));
const prior = process.env.DODD_HOME;
const dir = path.join(workspace, ".dodd/cache/pack-pages/reviewer");
const file = path.join(dir, "reviews.json");
const GOOD = JSON.stringify({ html: "<p>Review queue</p>", summary: "Two reviews" });
let readPackSnapshot: typeof Read;
const read = () => readPackSnapshot("reviewer", "reviews");

before(async () => {
  process.env.DODD_HOME = workspace;
  const moduleDir = path.join(workspace, "sample-pack/modules/reviewer");
  fs.mkdirSync(moduleDir, { recursive: true });
  fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), "moduleRoots: [sample-pack/modules]\n");
  fs.writeFileSync(path.join(workspace, "sample-pack/dodd.pack.yaml"), "id: sample-pack\n");
  fs.writeFileSync(path.join(moduleDir, "dodd.module.yaml"), [
    "name: reviewer",
    "contributes:",
    "  pages:",
    "    - { id: reviews, label: Reviews, snapshot: true, today: true }",
    "    - { id: invalid, label: Invalid, sources: [github], snapshot: true }",
  ].join("\n"));
  ({ readPackSnapshot } = await import("../lib/data/pack-snapshot"));
});
after(() => {
  if (prior === undefined) delete process.env.DODD_HOME;
  else process.env.DODD_HOME = prior;
  fs.rmSync(workspace, { recursive: true, force: true });
});

test("a pack's page is found, and one that is declared wrongly is not", async () => {
  const { listPacks, packNav } = await import("../lib/data/packs");
  const pack = listPacks().find((p) => p.id === "sample-pack");
  assert.deepEqual(pack?.pages.map((p) => [p.id, p.today, p.sources]), [["reviews", true, []]]);
  assert.ok(packNav().some((p) => p.pages.some((page) => page.href === "/packs/sample-pack/reviews")));
});

test("not written yet is empty; everything else that can't be used says so, and reads again after the repair", (t) => {
  assert.equal(read(), null, "no folder");
  fs.mkdirSync(dir, { recursive: true });
  assert.equal(read(), null, "no file");
  const good = () => {
    fs.rmSync(file, { recursive: true, force: true });
    fs.writeFileSync(file, GOOD);
    const at = new Date("2026-12-24T01:02:03.000Z");
    fs.utimesSync(file, at, at);
    assert.deepEqual(read(), { html: "<p>Review queue</p>", at: at.toISOString() });
  };
  good();
  const outside = path.join(workspace, "outside.json");
  fs.writeFileSync(outside, GOOD);
  const breaks: [string, () => void, RegExp][] = [
    ["damaged", () => fs.writeFileSync(file, "{"), /damaged/],
    ["no page in it", () => fs.writeFileSync(file, JSON.stringify({ html: 5 })), /holds no page/],
    ["null", () => fs.writeFileSync(file, "null"), /holds no page/],
    ["too large", () => fs.writeFileSync(file, JSON.stringify({ html: "x".repeat(1024 * 1024) })), /larger than 1 MB/],
    ["a folder", () => { fs.rmSync(file); fs.mkdirSync(file); }, /not a file/],
  ];
  for (const [name, broke, says] of breaks) {
    broke();
    assert.throws(read, (err: Error) => says.test(err.message) && !err.message.includes(path.basename(workspace)), name);
    good();
  }
  try {
    fs.rmSync(file);
    fs.symlinkSync(outside, file);
    assert.throws(read, /not a file in the dashboard's cache/, "a link that leads out of the cache");
    fs.rmSync(file);
    fs.symlinkSync(path.join(workspace, "never-there.json"), file);
    assert.throws(read, /leads to a file that isn't there/, "a link to nothing is not \"not written yet\"");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EPERM") throw err;
    t.diagnostic("no right to make a link here");
  }
  good();
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    fs.chmodSync(file, 0);
    assert.throws(read, /can't be read \(EACCES\)/);
    fs.chmodSync(file, 0o600);
  }
  for (const name of ["..", ".", "", "a/b"]) assert.throws(() => readPackSnapshot(name, "reviews"), /name/, `"${name}" is no folder of a pack`);
});

test("the document can run nothing, and asks no address", () => {
  assert.equal(SNAPSHOT_SANDBOX, "allow-same-origin", "never together with allow-scripts: the document would then be the dashboard");
  const text = snapshotDocument("<p>Mine</p>");
  const policy = /Content-Security-Policy" content="([^"]+)"/.exec(text)?.[1] ?? "";
  assert.deepEqual(policy.split("; ").sort(), ["base-uri 'none'", "default-src 'none'", "form-action 'none'", "img-src data:", "style-src 'unsafe-inline'"]);
  assert.ok(text.indexOf("Content-Security-Policy") < text.indexOf("<p>Mine</p>"), "before anything of the pack");
  assert.doesNotMatch(snapshotDocument('<div><template ShadowRootMode="closed"><a href="/tasks">x</a></template></div>'), /shadowrootmode/i);
  assert.ok(text.indexOf("<style>") < text.indexOf("<p>Mine</p>"), "a style of the pack wins");
  for (const [html, shown] of [["<iframe srcdoc='x'></iframe>", "<iframe inert srcdoc='x'></iframe>"], ["<IFRAME/srcdoc=x>", "<IFRAME inert/srcdoc=x>"], ["<iframe\nsrcdoc=x>", "<iframe inert\nsrcdoc=x>"], ["<iframes>", "<iframes>"]]) {
    assert.ok(snapshotDocument(html).endsWith(shown), `a frame in it is only shown: ${html}`);
  }
});

test("where its links lead", () => {
  const here = "http://127.0.0.1:4100/packs/sample-pack/reviews";
  const to = (href: string) => { const link = snapshotLink(href, here); return link && `${link.kind} ${link.to}`; };
  assert.equal(to("/tasks?task=T-0001#x"), "page /tasks?task=T-0001#x");
  assert.equal(to("http://127.0.0.1:4100/inbound"), "page /inbound");
  assert.equal(to("/review"), "page /review");
  assert.equal(to("/"), "page /");
  assert.equal(to("/library/item/notes/A%20day"), "page /library/item/notes/A%20day");
  assert.equal(to("https://example.test/a?b=1"), "website https://example.test/a?b=1");
  assert.equal(to("#part-2"), "place part-2");
  const nowhere = [
    "http://example.test/", "javascript:alert(1)", "data:text/html,x", "file:///etc/hosts", "mailto:a@example.com", "//example.test/", `https://u:${"p"}@example.test/`, "https://", "/api/tasks",
    "/.//example.test/x", "/..//example.test/x", "/tasks//example.test", "/%2F/example.test", "/%5Cexample.test", "/%E0%A4%A", "/%61pi/tasks", "/library/%6cessons", "/%72eview/activation", "/Library/Lessons?candidate=x", "/LIBRARY/project-context/updates", "/Review/activation", "/API/tasks", "/Projects/ATLAS?tab=access", "/?question=Q-1", "/today?question=Q-1", "/today/?question=Q-1",
    "blob:http://127.0.0.1:4100/api/tasks", "blob:http://127.0.0.1:4100/review/activation", "http://127.0.0.1:4100//example.test/x", "/api",
    "/review/activation", "/review?item=x", "/library/lessons?tab=pending", "/library/project-context/updates", "/projects/ATLAS?tab=settings", "/projects/ATLAS?x=1&tab=access",
  ];
  for (const href of nowhere) assert.equal(to(href), null, href);
});
