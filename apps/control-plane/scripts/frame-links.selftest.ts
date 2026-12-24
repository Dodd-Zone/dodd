// Self-test: where the links of a project's report or app (navigationTarget) and of a pack's page (snapshotLink) lead, for every way to
// write one address (lib/frame-links.ts):
//   - parts that are "." or "..", encoded once or more, several slashes, backslashes, another host or scheme, tabs and line breaks, capitals;
//   - what a query or an anchor names is no address, and an old address counts as the page that it leads to (lib/redirects.mjs);
//   - the answer is the address that was checked, and what the documentation promises goes on working (docs/project-hub.md, docs/dashboard/pack-pages.md).
// Run: node --import tsx scripts/frame-links.selftest.ts   (from apps/control-plane)
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { navigationTarget } from "../lib/project-bridge";
import { ROWS } from "../lib/redirects.mjs";
import { snapshotLink } from "../lib/snapshot-document";

const OWN = "http://127.0.0.1:4100", HERE = `${OWN}/packs/sample-pack/reviews`;
const app = (href: string, own = OWN) => { const to = navigationTarget(href, own); return to && `${to.kind} ${to.href}`; };
const pack = (href: string, here = HERE) => { const to = snapshotLink(href, here); return to && `${to.kind} ${to.to}`; };
const nowhere = (hrefs: string[]) => { for (const href of hrefs) assert.deepEqual([app(href), pack(href)], [null, null], JSON.stringify(href)); };

test("parts that are dots: what they lead to counts", () => {
  nowhere([
    "/library/../review/updates?project=ATLAS", "/library/x/../lessons", "/library/./lessons", "/library/x/y/../../lessons", "/library/item/../../review/activation?group=x",
    "/library/../projects/ATLAS?tab=settings", "/library/../projects/ATLAS?tab=access", "/library/..?question=Q-1", "/library/../api/tasks", "/library/project-context/./updates",
  ]);
  assert.equal(app("/missions/.."), null);
  assert.equal(app("/roadmaps/.."), null);
});

test("encoded dots, slashes and letters, once and more than once", () => {
  nowhere([
    "/library/%2e%2e/review/updates", "/library/%2E./review/updates", "/library/%252e%252e/review/updates", "/library/%25252e%25252e/review/updates", "/library/..%2freview/updates", "/library/%2e%2e%2freview%2fupdates",
    "/library/%6cessons", "/library/%256cessons", "/library%2flessons", "/library%252flessons", "/library%252f%252flessons", "/%2572eview/activation", "/%2561pi/tasks",
  ]);
  const often = (times: number) => `/library/item/%${"25".repeat(times)}41`;
  assert.equal(pack(often(4)), `page ${often(4)}`);
  assert.equal(pack(often(7)), null, "no name is encoded so often");
});

test("several slashes, backslashes, another host, another scheme", () => {
  nowhere([
    "/library//lessons", "/library//lessons?candidate=x", "/library/project-context//updates", "/library/x//../../lessons", "/library/..//review/updates", "/library/..//example.test/x",
    "\\library\\lessons", "/library\\lessons", "/library/..\\review\\updates", "/\\example.test/x", "//example.test/x", "\\\\example.test\\x", "http://example.test/x", "ftp://example.test/x",
    "javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,x", "blob:https://example.test/x", `https://u:${"p"}@example.test/`,
  ]);
});

test("tabs and line breaks", () => {
  nowhere(["/lib\trary/lessons", "/library/les\nsons", "/library/lessons\n", "\n/library/lessons", "/library/.\t./review/updates", "/\t/example.test/x", "java\nscript:alert(1)", " /review/updates "]);
  assert.equal(app("ht\ntps://example.test/\ta"), "external https://example.test/a", "the question shows the address that is opened");
});

test("capitals", () => {
  nowhere(["/library/Lessons", "/library/LESSONS?tab=pending", "/library/Lessons?candidate=x", "/library/Project-Context/Updates", "/Library/lessons", "/REVIEW/updates", "/Projects/ATLAS?tab=settings"]);
});

test("an old address that leads to a page of Review is refused as that page, however it is written", () => {
  let tried = 0;
  for (const { from, has, to } of ROWS as { from: string; has?: { key: string; value?: string }[]; to: string }[]) {
    if (!/^\/(review|\?|$)/.test(to)) continue;
    // Another name of the start page: a question named there opens in Review.
    const query = to === "/" ? "question=Q-1" : has?.map(({ key, value }) => `${key}=${value && !value.startsWith("(") ? value : "x"}`).join("&");
    const at = from.replace(/:\w+(\([^)]*\))?/g, "x") + (query ? `?${query}` : "");
    const [path, rest] = at.split("?");
    const asked = rest ? `?${rest}` : "";
    nowhere([at, path.toUpperCase() + asked, `${path}/${asked}`, path.replace(/\/(?=[^/]+$)/, "//") + asked, path.replace(/\/(?=[^/]+$)/, "/./") + asked]);
    if (path.startsWith("/library/")) nowhere([`/library/${path.slice(9).toUpperCase()}${asked}`]);
    tried++;
  }
  assert.ok(tried > 5, `${tried} rows`);
});

test("what a query or an anchor names is no address", () => {
  assert.equal(app("/library?q=..%2F..%2Freview%2Fupdates"), "dashboard /library?q=..%2F..%2Freview%2Fupdates");
  assert.equal(pack("/library?q=/../review/updates"), "page /library?q=/../review/updates");
  assert.equal(pack("/tasks#/review/activation"), "page /tasks#/review/activation");
  assert.equal(app("/library#/review/updates"), null, "a frame's link has no anchor");
  nowhere(["/review/updates?to=/library", "/review/updates#/library", "/library/lessons#/library"]);
});

test("a whole address of this dashboard counts as its path", () => {
  const own = "https://dash.example.test", here = `${own}/packs/sample-pack/reviews`;
  for (const to of ["/review/updates?project=ATLAS", "/library/../review/updates", "/Library/Lessons?tab=pending", "/projects/ATLAS?tab=settings", "/%72eview/activation"]) {
    assert.deepEqual([app(own + to, own), pack(own + to, here)], [null, null], to);
    assert.deepEqual([app(`HTTPS://DASH.example.test:443${to}`, own), pack(`HTTPS://DASH.example.test:443${to}`, here)], [null, null], `${to}, written another way`);
  }
  assert.deepEqual([app(`${own}/missions`, own), pack(`${own}/missions`, here)], ["dashboard /missions", "page /missions"]);
  assert.deepEqual([app(`${own}//example.test/x`, own), pack(`${own}//example.test/x`, here)], [null, null]);
  // A host with a dot at its end is the same host, on either side.
  for (const [to, shown, around] of [[`${own}.`, own, here], [`${own}.:443`, own, here], [own, `${own}.`, here.replace(".test/", ".test./")]]) {
    assert.deepEqual([app(`${to}/review/updates`, shown), pack(`${to}/review/updates`, around)], [null, null], to);
    assert.deepEqual([app(`${to}/missions`, shown), pack(`${to}/missions`, around)], ["dashboard /missions", "page /missions"], to);
  }
  // A report names Dodd by its address on this PC.
  for (const pc of ["http://localhost:38472", "http://127.0.0.1:38472", "http://LOCALHOST:38472", "http://localhost.:38472"]) {
    assert.equal(app(`${pc}/library/a/../b`, own), "dashboard /library/b", pc);
    for (const to of ["/review/question/1", "/library/../review/question/1", "/library/%2e%2e/projects/ATLAS?tab=access", "/library/x/../lessons", "/library//lessons", "/library/Lessons?candidate=x", "/projects/ATLAS?tab=settings", "//example.test/x"]) assert.equal(app(pc + to, own), null, pc + to);
  }
  assert.equal(app("https://example.test/review/updates", own), "external https://example.test/review/updates", "another website's own pages");
  // The page has to say where it is.
  assert.match(fs.readFileSync(new URL("../components/projects/ProjectDocument.tsx", import.meta.url), "utf8"), /navigationTarget\(m\.href, window\.location\.origin\)/);
});

test("a very long address takes no time", () => {
  const long = (part: string) => part.repeat(Math.ceil(100_000 / part.length));
  for (const part of ["/", "\\", ".", "..", "/..", "/.", "/../", "%2e", "%2f", "%", "%25", "25", "a", "a/", "a.", "0", ":0", "?", "#", "=", "&", "?tab=", " ", "\t", "-", "projects/A", "library/"]) {
    for (const start of ["", "/", "/library/", "/library?", "/library/%", "/projects/ATLAS?tab=", OWN, `${OWN}/`, "https://", "https://example.test.", "http://localhost:38472/library/"]) {
      for (const [name, rule] of [["app", app], ["pack", pack]] as const) {
        const at = performance.now();
        rule(start + long(part) + "!");
        rule(start + long(part));
        const took = performance.now() - at;
        assert.ok(took < 200, `${name}, ${JSON.stringify(start + part)}…: ${Math.round(took)} ms`);
      }
    }
  }
});

test("what works goes on working, and the answer is the address that was checked", () => {
  const same = ["/projects/ATLAS", "/projects/ATLAS?tab=weekly", "/tasks?task=T-0001", "/missions", "/missions/2026-12-03-orbit", "/roadmaps/v0.52", "/library", "/library?tab=lessons", "/library?item=notes%2FA%20day", "/library/health", "/library/item/missions/2026-12-03-orbit/README.md", "/library/item/.notes/a..b.md", "/library/project-context?project=ATLAS", "/review"];
  for (const href of same) assert.deepEqual([app(href), pack(href)], [`dashboard ${href}`, `page ${href}`], href);
  for (const href of ["/library/item/notes/100%25", "/library/item/notes/https%253A%252F%252Fexample.test", "/system?tab=versions#x", "/", "/today", "/overview"]) assert.equal(pack(href), `page ${href}`, href);
  for (const [href, to] of [["/library/../missions", "/missions"], ["/library/a/../b", "/library/b"], ["/library/./item/x", "/library/item/x"]]) assert.deepEqual([app(href), pack(href)], [`dashboard ${to}`, `page ${to}`], href);
  assert.equal(app("/library//item/x"), "dashboard /library/item/x");
  assert.equal(app("https://example.test/a?b=1#c"), "external https://example.test/a?b=1#c");
});
