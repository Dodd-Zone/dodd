// The shared assertions prove themselves: each runs against fixture pages that break exactly one rule
// (it must fail, with the right message) and pages that keep it (it must pass). No dashboard involved;
// it needs only the browser. The fixtures are served from a fake origin so history and reload work.
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import playwright from "playwright-core";
import { launchBrowser } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { expectDetailPattern, expectNotClipped, expectPersisted, expectReachable, expectSingleFrame, expectTargets } from "../lib/assertions.mjs";
import { closeContext, VIEWPORTS } from "../lib/spec.mjs";

const ORIGIN = "http://fixture.test";
const doc = (body, css = "") => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>t</title><style>body{margin:0;font:16px sans-serif}${css}</style></head><body>${body}</body></html>`;

let browser;
before(async () => {
  const pool = process.env.E2E_BROWSER_WS_POOL ? JSON.parse(process.env.E2E_BROWSER_WS_POOL) : [];
  const ws = pool.length ? pool[process.pid % pool.length] : process.env.E2E_BROWSER_WS;
  browser = ws ? await playwright.chromium.connect(ws) : await launchBrowser(playwright, process.env.E2E_BROWSER);
});
after(async () => { await browser?.close(); });

/** A page at ORIGIN/<name> whose HTML is `html`, on the phone viewport. */
async function open(html, path = "/p") {
  // The phone's size and touch, but not isMobile: a mobile browser widens its viewport to fit wide content.
  const ctx = await browser.newContext({ viewport: VIEWPORTS.phone.viewport, hasTouch: true, baseURL: ORIGIN });
  await ctx.route(`${ORIGIN}/**`, (route) => route.fulfill({ contentType: "text/html", body: typeof html === "function" ? html(new URL(route.request().url())) : html }));
  const page = await ctx.newPage();
  await page.goto(path);
  return { page, close: () => ctx.close() };
}

/** Check one assertion on one fixture: `fails` is a RegExp the message must match, or null for a pass. */
function check(name, html, run, fails) {
  test(name, async () => {
    const { page, close } = await open(html);
    try {
      if (fails) await assert.rejects(() => run(page), fails);
      else await run(page);
    } finally {
      await close();
    }
  });
}

describe("expectNotClipped", { concurrency: true }, () => {
  const run = (page) => expectNotClipped(page);
  check("a clean page passes", doc("<main><p>short</p><button>ok</button></main>"), run, null);
  check("text cut by an overflow: hidden frame fails", doc('<main style="width:300px;overflow:hidden"><button style="white-space:nowrap;width:500px">a long label</button></main>'), run, /clipped: .*a long label.*past/);
  check("a control wider than the viewport fails", doc('<span style="display:inline-block;width:900px">wide</span>'), run, /past the viewport/);
  check("a short strip that scrolls sideways passes", doc('<div style="overflow-x:auto;white-space:nowrap;height:40px"><span style="display:inline-block;width:900px">strip</span></div>'), run, null);
  check("a tall region that overflows by accident fails", doc('<div style="overflow-x:auto;height:400px"><button style="width:900px">x</button></div>'), run, /clipped/);
  check("an ellipsis is not clipping", doc('<span style="display:block;width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">a long text that is cut with an ellipsis</span>'), run, null);
  check("inline text and links inside a line that ends in an ellipsis are not clipping", doc('<p style="width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><span>a long context line with <a href="#x">a link at its end</a></span></p>'), run, null);
  check("the same line cut without an ellipsis fails", doc('<p style="width:100px;overflow:hidden;white-space:nowrap"><span>a long context line with <a href="#x">a link at its end</a></span></p>'), run, /clipped/);
});

describe("expectReachable", { concurrency: true }, () => {
  const rows = '<div style="height:2000px"></div><button id="last" style="height:48px;width:200px">Last</button>';
  const bar = '<nav style="position:fixed;left:0;right:0;bottom:0;height:80px;background:#333">tabs</nav>';
  check("the last control under a fixed bar fails", doc(rows + bar), (p) => expectReachable(p), /covered: "Last" is under .*nav/);
  check("padding above the bar keeps it reachable", doc(rows + bar, "body{padding-bottom:100px}"), (p) => expectReachable(p), null);
  check("a stretched link over its own card is not a cover", doc(`<div style="height:2000px"></div><div style="position:relative"><a href="#a">Title</a><a href="#b" aria-label="Open" style="position:absolute;inset:0"></a></div>`), (p) => expectReachable(p), null);
});

describe("expectTargets", { concurrency: true }, () => {
  check("a 20px button fails on the phone", doc('<button style="height:20px;width:80px">tiny</button>'), (p) => expectTargets(p), /targets under 44px: "tiny" 80x20/);
  check("44px controls pass", doc('<button style="height:44px;width:80px">ok</button>'), (p) => expectTargets(p), null);
  check("a checkbox inside a 44px label is a 44px target", doc('<label style="display:flex;align-items:center;height:44px;width:300px"><input type="checkbox"> I reviewed it</label>'), (p) => expectTargets(p), null);
  check("an inline link in running text is exempt", doc('<p style="height:60px">Read <a href="#x">the note</a> first.</p>'), (p) => expectTargets(p), null);
});

describe("expectSingleFrame", { concurrency: true }, () => {
  const frame = "border:1px solid #888";
  check("a card inside a framed dialog fails", doc(`<div role="dialog" style="${frame};width:300px;height:400px"><aside style="${frame};width:280px;height:380px">task</aside></div>`), (p) => expectSingleFrame(p), /double frame/);
  check("a dialog drawn once passes", doc(`<div role="dialog" style="${frame};width:300px;height:400px"><p>task</p></div>`), (p) => expectSingleFrame(p), null);
});

describe("expectPersisted", { concurrency: true }, () => {
  const app = (store) => doc(`<button id="save" onclick="${store ? "localStorage.note='saved'" : "window.note='saved'"};render()">Save</button><p id="out"></p><script>function render(){out.textContent=${store ? "localStorage.note" : "window.note"}||'nothing'}render()</script>`);
  const run = (page) => expectPersisted(page, () => page.locator("#save").click(), async () => assert.equal(await page.locator("#out").innerText(), "saved"), { timeout: 1200 });
  check("a write that is stored passes", app(true), run, null);
  check("a write kept only in memory fails", app(false), run, /nothing/);
});

describe("expectDetailPattern", { concurrency: true }, () => {
  // A list with one row. `mode` picks which rule the detail breaks.
  const detail = (mode) => doc(`<button id="row" onclick="openIt()">Row</button><div id="d" role="dialog" tabindex="-1" hidden style="position:fixed;inset:0;background:#222">detail</div>
    <script>
    const d = document.getElementById("d");
    const mode = ${JSON.stringify(mode)};
    function show() { d.hidden = false; d.focus(); }
    function hide() { d.hidden = true; }
    function openIt() { if (mode === "noUrl") {} else if (mode === "replace") history.replaceState(null, "", "?item=1"); else history.pushState(null, "", "?item=1"); show(); }
    addEventListener("popstate", () => { if (location.search.includes("item=")) show(); else hide(); });
    addEventListener("keydown", (e) => { if (e.key === "Escape" && mode !== "noEscape") { if (mode === "noUrl") hide(); else history.back(); } });
    if (location.search.includes("item=")) show();
    </script>`);
  const run = (page, checks) => expectDetailPattern(page, { open: () => page.locator("#row").click(), reset: () => page.goto("/p"), param: "item", phone: true, checks });
  check("a sheet with a URL, focus, Escape and Back passes", detail("good"), (p) => run(p), null);
  check("a detail without a URL fails", detail("noUrl"), (p) => run(p), /the URL has no \?item=/);
  check("a detail Escape does not close fails", detail("noEscape"), (p) => run(p), /Escape did not close/);
  check("a detail opened with replaceState: Back leaves the page", detail("replace"), (p) => run(p), /Back left the page/);
});

// A held read is over only after the close. Without the quiet end it fails with nobody listening, and this file is red.
test("a page closes while a route still reads an answer", { timeout: 30_000 }, async () => {
  const server = http.createServer((_, res) => res.end("answer")).listen(0, "127.0.0.1");
  await new Promise((up) => server.once("listening", up));
  try {
    const ctx = await browser.newContext(), page = await ctx.newPage();
    let has, letGo, failed;
    const fetched = new Promise((r) => { has = r; }), held = new Promise((r) => { letGo = r; }), failure = new Promise((r) => { failed = r; });
    await page.route("**/late", async (route) => {
      const answer = await route.fetch();
      has();
      await held;
      await answer.text().catch((e) => { failed(e); throw e; });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(() => { void fetch("/late").catch(() => {}); });
    await fetched;
    await closeContext(ctx);
    letGo();
    assert.match(String(await failure), /disposed|closed/);
    await new Promise((r) => setTimeout(r, 50)); // Node says it a moment later
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
