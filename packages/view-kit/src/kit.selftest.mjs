// Self-test for the View Kit: the nine elements, links and the bridge in a DOM fixture (jsdom), plus the
// static rules (no string is evaluated, no colour or font outside the token defaults, the CSP hash).
// Run: node src/kit.selftest.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { JSDOM } from "jsdom";
import { kitAssets } from "./index.mjs";

const { js, css, jsHash } = kitAssets();
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

const ports = [];
/** A host page holding one kit document in an iframe; returns the frame's window and what it posted to the host:
 *  `ready` on the window, then everything else over the port the host hands over (D28), unless `port: false`. */
async function frame(body, { app = false, port = true, hash = "" } = {}) {
  const dom = new JSDOM(`<!doctype html><body><iframe></iframe></body>`, { runScripts: "outside-only", pretendToBeVisual: true });
  const host = dom.window;
  const messages = [];
  host.addEventListener("message", (event) => messages.push(event.data));
  const win = host.document.querySelector("iframe").contentWindow;
  if (hash) win.location.hash = hash;
  win.document.open();
  win.document.write(`<!doctype html><html${app ? ' data-dodd-mode="app"' : ""}><head><title>Fixture</title></head><body>${body}</body></html>`);
  win.document.close();
  // jsdom lays nothing out: no scrollbar takes room.
  Object.defineProperty(win.document.documentElement, "clientHeight", { configurable: true, get: () => win.innerHeight });
  win.eval(js);
  await tick();
  const channel = new MessageChannel();
  ports.push(channel.port1, channel.port2);
  channel.port1.on("message", (data) => messages.push(data));
  const handOver = async (source = win.parent) => {
    win.dispatchEvent(new win.MessageEvent("message", { data: { dodd: "view/1", type: "port" }, source, ports: [channel.port2] }));
    await tick();
  };
  if (port) await handOver();
  return { win, doc: win.document, host, messages, handOver, channel, async reply(message) {
    channel.port1.postMessage({ dodd: "view/1", ...message });
    await tick();
  } };
}

const rows = Array.from({ length: 15 }, (_, i) =>
  `<tr><td>Provider health check ${i + 1}: verify the staging rollback dry-run before the maintenance window</td><td>${(i * 37) % 11}</td><td>${i % 3 ? "Todo" : "Done"}</td></tr>`).join("");
const full = `
  <dodd-header title="Atlas &lt;img src=x onerror=alert(1)&gt;" eyebrow="Project report" status="ok" status-label="Active">A long lede that explains what this report covers and why it matters to the owner this week.</dodd-header>
  <dodd-stats><div data-label="Open tasks" data-value="4" data-tone="warn" data-note="1 done"></div><div data-label="Review" data-value="6"></div></dodd-stats>
  <dodd-progress label="Roadmap" value="10" max="20" tone="info"></dodd-progress>
  <dodd-table sortable filter="Filter tasks"><table><thead><tr><th>Task</th><th>Points</th><th>State</th></tr></thead><tbody>${rows}</tbody></table></dodd-table>
  <dodd-tabs selected="Notes"><section data-tab="Plan">Plan text</section><section data-tab="Notes">Notes text</section><section data-tab="Log">Log text</section></dodd-tabs>
  <dodd-steps><li data-state="done">Plan</li><li data-state="current">Build</li><li data-state="bogus">Ship</li></dodd-steps>
  <dodd-callout tone="warn" title="Heads up">Two tasks are blocked on <b>Q-017</b>.</dodd-callout>
  <dodd-cols count="3"><div>One</div><div>Two</div><div>Three</div></dodd-cols>
  <dodd-widget label="BTC" value="64,210" unit="USD" status="ok" updated="12:04"></dodd-widget>
  <dodd-widget label="Deploys" state="revoked"></dodd-widget>
  <p id="links">See [[/tasks?task=T-0160|Renew library card]] and [[/missions]], not [[javascript:alert(1)]] or [[//evil.test/x]]. <code>[[/review]]</code></p>
  <span id="raw" data-dodd-link="javascript:alert(1)">raw</span>`;

await check("every element builds from realistic markup, and author strings stay text", async () => {
  const { doc } = await frame(full);
  const title = doc.querySelector(".dk-title");
  assert.equal(title.children.length, 0, "a title attribute is text, never markup");
  assert.match(title.textContent, /^Atlas <img/);
  assert.equal(doc.querySelector("dodd-header .dk-pill").textContent.trim(), "✓ Active");
  assert.equal(doc.querySelectorAll(".dk-stat").length, 2);
  assert.equal(doc.querySelector(".dk-stat[data-tone=warn] dd").textContent, "4");
  const bar = doc.querySelector("[role=progressbar]");
  assert.deepEqual([bar.getAttribute("aria-valuenow"), bar.getAttribute("aria-valuemax"), bar.getAttribute("aria-label")], ["10", "20", "Roadmap"]);
  assert.equal(doc.querySelector(".dk-bar-fill").style.getPropertyValue("--dk-pct"), "50%");
  assert.equal(doc.querySelectorAll("dodd-steps li").length, 3);
  assert.equal(doc.querySelectorAll("dodd-steps li")[2].getAttribute("data-state"), "todo", "an unknown step state is To do");
  assert.equal(doc.querySelector("dodd-callout").getAttribute("role"), "note");
  assert.equal(doc.querySelector("dodd-callout b").textContent, "Q-017", "callout keeps the author's inline markup");
  assert.equal(doc.querySelector("dodd-cols").getAttribute("role"), "group");
  assert.equal(doc.querySelector("dodd-widget .dk-widget-value").textContent, "64,210 USD");
  const revoked = doc.querySelectorAll("dodd-widget")[1];
  assert.match(revoked.textContent, /Access revoked/);
  assert.equal(revoked.querySelector(".dk-widget-value"), null, "a revoked widget shows no value");
});

await check("table sorts numerically and by text, and filters rows", async () => {
  const { doc } = await frame(full);
  const body = doc.querySelector("tbody");
  const heads = doc.querySelectorAll("th");
  heads[1].querySelector("button").click();
  const asc = [...body.rows].map((r) => Number(r.cells[1].textContent));
  assert.deepEqual(asc, [...asc].sort((a, b) => a - b));
  assert.equal(heads[1].getAttribute("aria-sort"), "ascending");
  heads[1].querySelector("button").click();
  assert.equal(heads[1].getAttribute("aria-sort"), "descending");
  assert.equal(Number(body.rows[0].cells[1].textContent), Math.max(...asc));
  heads[0].querySelector("button").click();
  assert.equal(heads[1].hasAttribute("aria-sort"), false, "one sorted column at a time");
  assert.match(body.rows[0].cells[0].textContent, /check 1:/, "text sort is natural: 1 before 10");
  const input = doc.querySelector("input[type=search]");
  input.value = "check 12";
  input.dispatchEvent(new doc.defaultView.Event("input"));
  assert.equal([...body.rows].filter((r) => !r.hidden).length, 1);
  assert.equal(doc.querySelector(".dk-table-count").textContent, "1 of 15 rows");
  input.value = "";
  input.dispatchEvent(new doc.defaultView.Event("input"));
  assert.equal([...body.rows].filter((r) => r.hidden).length, 0);
  assert.equal(doc.querySelector(".dk-table-wrap").tabIndex, 0, "a scrolling table region is focusable");
});

await check("tabs: one panel shown, roving focus, arrow keys, Home and End", async () => {
  const { doc, win } = await frame(full);
  const tabs = [...doc.querySelectorAll("[role=tab]")];
  const panels = [...doc.querySelectorAll("[role=tabpanel]")];
  assert.deepEqual(panels.map((p) => !p.hidden), [false, true, false], "selected attribute picks the first panel");
  assert.deepEqual(tabs.map((t) => t.tabIndex), [-1, 0, -1]);
  assert.equal(panels[1].getAttribute("aria-labelledby"), tabs[1].id);
  tabs[1].focus();
  const press = (key) => doc.activeElement.dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true }));
  press("ArrowRight");
  assert.equal(doc.activeElement, tabs[2]);
  assert.equal(tabs[2].getAttribute("aria-selected"), "true");
  press("ArrowRight");
  assert.equal(doc.activeElement, tabs[0], "wraps");
  press("End");
  assert.equal(doc.activeElement, tabs[2]);
  press("Home");
  assert.equal(doc.activeElement, tabs[0]);
  assert.equal(doc.querySelectorAll("[role=tabpanel]:not([hidden])").length, 1);
});

await check("links: [[target|label]] and data-dodd-link post navigate; unsafe targets stay inert", async () => {
  const { doc, messages, win } = await frame(full);
  const links = [...doc.querySelectorAll("#links a")];
  assert.deepEqual(links.map((a) => a.textContent), ["Renew library card", "/missions"]);
  assert.match(doc.querySelector("#links").textContent, /\[\[javascript:alert\(1\)\]\]/, "a javascript: target is left as text");
  assert.match(doc.querySelector("#links").textContent, /\[\[\/\/evil\.test\/x\]\]/, "a protocol-relative target is left as text");
  assert.equal(doc.querySelector("#links code a"), null, "code is not linked");
  assert.equal(messages[0].type, "ready");
  links[0].click();
  doc.querySelector("#raw").click();
  await tick();
  const navigations = messages.filter((m) => m.type === "navigate");
  assert.deepEqual(navigations.map((m) => m.href), ["/tasks?task=T-0160"], "only the safe link navigates");
  assert.equal(navigations[0].dodd, "view/1");
  assert.equal(doc.querySelector("#raw").getAttribute("role"), "link");
  assert.equal(win.dodd.version, "view/1");
});

await check("bridge: dodd.action exists only in an app document, and its reply is trusted only from the host", async () => {
  const report = await frame("<p>x</p>");
  assert.equal(report.win.dodd.action, undefined);
  const app = await frame("<p>x</p>", { app: true });
  assert.equal(typeof app.win.dodd.action, "function");
  const done = app.win.dodd.action("task.get", { id: "T-0001" });
  await tick();
  const sent = app.messages.find((m) => m.type === "action");
  assert.equal(JSON.stringify([sent.action, sent.input]), JSON.stringify(["task.get", { id: "T-0001" }]));
  app.win.dispatchEvent(new app.win.MessageEvent("message", { data: { dodd: "view/1", type: "reply", id: sent.id, ok: true, result: "forged" }, source: app.win }));
  await tick();
  await app.reply({ type: "reply", id: sent.id, ok: true, result: { title: "Renew library card" } });
  assert.deepEqual(await done, { title: "Renew library card" }, "a reply whose source is the frame itself is ignored");
  const refused = assert.rejects(app.win.dodd.action("task.update", {}), (error) => error.code === "out-of-scope" && error.message === "out of scope");
  await tick();
  await app.reply({ type: "reply", id: app.messages.filter((m) => m.type === "action").at(-1).id, ok: false, error: "out of scope", code: "out-of-scope" });
  await refused;
  await assert.rejects(app.win.dodd.action("project.data.save", { text: "x".repeat(70 * 1024) }), (error) => error.code === "too-large");
  assert.equal(app.messages.filter((m) => m.type === "action").length, 2, "an oversized call is never posted");
});

await check("a plain link is never followed by the frame: a safe target becomes navigate, the rest is dropped", async () => {
  const { doc, messages, win } = await frame(`<a id="ok" href="/missions">m</a> <a id="web" href="https://example.test/x?a=1">w</a>
    <a id="js" href="javascript:alert(1)">j</a> <a id="tab" href="/&#9;/evil.test/x">t</a> <a id="nl" href="/&#10;/evil.test">n</a> <a id="cr" href="/&#13;/evil.test">c</a>
    <a id="proto" href="//evil.test/x">p</a> <a id="back" href="/\\evil.test">b</a> <a id="data" href="data:text/html,x">d</a> <a id="rel" href="other.html">r</a>
    <map><area id="area" href="/library?item=x" shape="rect" coords="0,0,1,1"></map><a id="both" data-dodd-link="/review" href="https://evil.test/">b</a>
    <svg><a id="svg" href="https://example.test/svg"><text>s</text></a></svg>`);
  const before = messages.length;
  const click = (id) => {
    const event = new win.MouseEvent("click", { bubbles: true, cancelable: true });
    doc.getElementById(id).dispatchEvent(event);
    return event.defaultPrevented;
  };
  for (const id of ["ok", "web", "js", "tab", "nl", "cr", "proto", "back", "data", "rel", "area", "both", "svg"]) assert.equal(click(id), true, `${id}: the frame does not follow it`);
  await tick();
  assert.deepEqual(messages.slice(before).filter((m) => m.type === "navigate").map((m) => m.href),
    ["/missions", "https://example.test/x?a=1", "/library?item=x", "/review", "https://example.test/svg"], "only safe targets reach the host");
});

await check("table sort: numbers by value, ISO dates as dates, versions as dotted numbers, the rest naturally", async () => {
  const sorted = async (cells) => {
    const { doc } = await frame(`<dodd-table sortable><table><thead><tr><th>V</th></tr></thead><tbody>${cells.map((c) => `<tr><td>${c}</td></tr>`).join("")}</tbody></table></dodd-table>`);
    doc.querySelector("th button").click();
    return [...doc.querySelectorAll("tbody td")].map((td) => td.textContent);
  };
  assert.deepEqual(await sorted(["2025-11-30", "2026-12-14", "2026-01-03", "2026-07-21", "2026-03-09"]), ["2025-11-30", "2026-01-03", "2026-03-09", "2026-07-21", "2026-12-14"]);
  assert.deepEqual(await sorted(["1.10.0", "1.2.0", "v1.9", "1.2.10"]), ["1.2.0", "1.2.10", "v1.9", "1.10.0"]);
  assert.deepEqual(await sorted(["1,200", "95", "12.5", "7%"]), ["7%", "12.5", "95", "1,200"]);
  assert.deepEqual(await sorted(["10 items", "9 items", "2 items"]), ["2 items", "9 items", "10 items"], "a cell that is not wholly a number sorts as text");
});

await check("dodd.action: the limit is in bytes, and an input that cannot be sent rejects at once", async () => {
  const app = await frame("<p>x</p>", { app: true });
  await assert.rejects(app.win.dodd.action("project.data.save", { text: "😀".repeat(20000) }), (e) => e.code === "too-large");
  const cycle = {};
  cycle.self = cycle;
  await assert.rejects(app.win.dodd.action("task.update", cycle), (e) => e.code === "unsendable");
  await assert.rejects(app.win.dodd.action("task.update", { n: 10n }), (e) => e.code === "unsendable");
  await assert.rejects(app.win.dodd.action("task.update", () => {}), (e) => e.code === "unsendable");
  assert.equal(app.messages.filter((m) => m.type === "action").length, 0, "nothing unsendable is posted");
  const direct = new JSDOM('<!doctype html><html data-dodd-mode="app"><body></body></html>', { runScripts: "outside-only" });
  direct.window.eval(js);
  await assert.rejects(direct.window.dodd.action("task.get", {}), (e) => e.code === "no-host");
});

await check("empty and broken markup builds without throwing", async () => {
  const { doc, messages } = await frame(`<dodd-stats></dodd-stats><dodd-table></dodd-table><dodd-tabs></dodd-tabs><dodd-steps></dodd-steps>
    <dodd-table sortable filter><table><thead><tr><th>A</th></tr></thead><tbody></tbody></table></dodd-table><dodd-progress></dodd-progress><dodd-widget></dodd-widget>`);
  assert.equal(doc.querySelectorAll(".dk-stat").length, 0);
  assert.equal(doc.querySelector("[role=progressbar]").getAttribute("aria-valuenow"), "0");
  assert.equal(doc.querySelector("dodd-widget .dk-widget-value").textContent, "—");
  assert.equal(doc.querySelector(".dk-table-count").textContent, "");
  assert.equal(messages[0].type, "ready");
});

await check("kit.js evaluates no string and writes no markup from data", () => {
  for (const banned of [/\beval\s*\(/, /\bnew\s+Function\b/, /\bFunction\s*\(/, /\.innerHTML\b/, /\.outerHTML\b/, /insertAdjacentHTML/, /document\.write/, /setTimeout\s*\(\s*["'`]/, /setInterval\s*\(\s*["'`]/, /\bimport\s*\(/, /\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/, /localStorage|sessionStorage|document\.cookie/, /\.src\s*=|setAttribute\(\s*["']on/]) {
    assert.doesNotMatch(js, banned, `kit.js must not contain ${banned}`);
  }
});

await check("kit.css uses tokens only outside its defaults block, and loads nothing", () => {
  const outside = css.replace(/\/\* tokens:start \*\/[\s\S]*?\/\* tokens:end \*\//, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(outside, /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\bcolor-mix\(/, "no colour literal outside the defaults");
  assert.doesNotMatch(outside, /font-family:(?!\s*var\()|@import|@font-face|url\(/, "no literal font and nothing loaded");
  assert.match(css, /:where\(:root\)/, "the defaults have zero specificity, so the host's tokens win");
  for (const token of ["--surface-1", "--fg", "--accent", "--project-accent"]) assert.match(outside + css, new RegExp(token.replace(/-/g, "\\-")));
});

await check("channel (D28): ready carries the nonce on the window; everything else waits for the port and then uses only it", async () => {
  const nonce = "Nonce_abcdefghij0123456789";
  const app = await frame("<p>x</p>", { app: true, port: false, hash: `#n=${nonce}` });
  assert.deepEqual(app.messages.map((m) => [m.type, m.nonce]), [["ready", nonce]], "only ready, with the nonce, before the port");
  const done = app.win.dodd.action("task.get", { id: "T-0001" });
  await tick();
  assert.equal(app.messages.filter((m) => m.type === "action").length, 0, "an action waits for the port");
  // A port offered by anyone but the parent window is refused.
  await app.handOver(app.win);
  assert.equal(app.messages.filter((m) => m.type === "action").length, 0);
  await app.handOver();
  assert.deepEqual(app.messages.filter((m) => m.type !== "ready").map((m) => [m.type, m.nonce ?? null]).slice(0, 2), [["hello", nonce], ["action", null]], "hello with the nonce first, then the queue");
  const sent = app.messages.find((m) => m.type === "action");
  assert.ok(sent, "the queued action is sent over the port once it arrives");
  // A reply on the window is never trusted; only the port's.
  app.win.dispatchEvent(new app.win.MessageEvent("message", { data: { dodd: "view/1", type: "reply", id: sent.id, ok: true, result: "window" }, source: app.win.parent }));
  await tick();
  await app.reply({ type: "reply", id: sent.id, ok: true, result: "port" });
  assert.equal(await done, "port");
  const bad = await frame("<p>x</p>", { port: false, hash: "#n=short" });
  assert.equal(bad.messages[0].nonce, "", "a malformed fragment gives no nonce");
});

await check("size: a document says how tall what is in it is, and one that grows with its window says that it does", async () => {
  /** What it says while the page gives the frame each height that it asked for. `tall`: its height in a window. */
  const heights = async (tall, scrollbar = 0) => {
    const { win, doc, messages } = await frame("<p>x</p>"), said = [];
    let view = 700;
    const get = (on, name, value) => Object.defineProperty(on, name, { configurable: true, get: value });
    get(win, "innerHeight", () => view);
    get(doc.documentElement, "clientHeight", () => view - scrollbar);
    get(doc.body, "scrollHeight", () => tall(view));
    get(win, "innerWidth", () => 500);
    win.dispatchEvent(new win.Event("resize")); // another width: nothing follows from its height
    for (let step = 0; step < 6; step++) {
      messages.length = 0;
      win.dispatchEvent(new win.Event("resize"));
      await tick();
      const { height, fills } = messages.at(-1);
      said.push(fills ? "fills" : height);
      if (fills || height === view) break;
      view = height;
    }
    return said;
  };
  assert.deepEqual(await heights(() => 180), [180, 180], "short, in a tall frame; the second time its frame is as tall");
  assert.deepEqual(await heights(() => 3000), [3000, 3000]);
  assert.deepEqual(await heights(() => 180, 15), [195, 195], "with the room of a scrollbar");
  assert.deepEqual(await heights((view) => view), [700], "it takes what it gets");
  assert.deepEqual(await heights((view) => view + 32), [732, 764, "fills"]);
  // It grew by itself twice, each time just before its frame did. The page then gives it the window's height, and it doesn't get lower.
  const steps = async (list) => {
    const { win, doc, messages } = await frame("<p>x</p>");
    let view = 700, tall = 740;
    for (const [on, name, value] of [[win, "innerWidth", () => 500], [win, "innerHeight", () => view], [doc.documentElement, "clientHeight", () => view], [doc.body, "scrollHeight", () => tall]]) Object.defineProperty(on, name, { configurable: true, get: value });
    const said = [];
    for (const [frameTo, contentTo] of list) {
      if (frameTo) {
        [view, tall] = [frameTo, contentTo];
        win.dispatchEvent(new win.Event("resize"));
      }
      await (frameTo ? tick() : new Promise((resolve) => setTimeout(resolve, 260)));
      const { height, fills } = messages.at(-1);
      said.push(fills ? "fills" : height);
    }
    return said;
  };
  const moving = [[701, 740], [740, 780], [780, 820]];
  assert.deepEqual(await steps([...moving, [700, 820], [820, 860], [860, 900], [900, 900]]), [740, 780, "fills", 820, 860, 900, 900], "taken for one that fills its window once at most");
  // The window's height is more than its frame had, and it still grew: only at rest it can say that it doesn't follow.
  assert.deepEqual(await steps([...moving, [1000, 960], [0], [960, 960], [990, 990], [1020, 1020]]), [740, 780, "fills", "fills", 960, 960, 990, 1020], "asked once more when it rests");
  assert.deepEqual(await steps([...moving, [1000, 960], [0], [960, 920], [920, 880], [880, 840]]), [740, 780, "fills", "fills", 960, 920, "fills", "fills"], "it does follow, twice as before");
  assert.deepEqual(await heights((view) => 900 + view / 10), [970, 997, 1000, 1000], "a little of it follows: it comes to rest");
});

await check("kitAssets: the hash is the script's SHA-256, ready for a CSP source", () => {
  assert.equal(jsHash, `sha256-${createHash("sha256").update(js, "utf8").digest("base64")}`);
  assert.equal(kitAssets(), kitAssets(), "read once");
  assert.ok(js.length > 1000 && css.length > 1000);
});

console.log(`view-kit selftest: ${passed} checks passed`);
for (const port of ports) port.close();
