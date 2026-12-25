// Self-test for the View Kit: the nine elements, links and the bridge in a DOM fixture (jsdom), plus the
// static rules (no string is evaluated, no colour or font outside the token defaults, the CSP hash).
// Run: node src/kit.selftest.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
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
async function frame(body, { app = false, port = true, hash = "", before } = {}) {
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
  before?.(win);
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
  assert.equal(doc.querySelector("dodd-header .dk-pill").textContent, "Active");
  assert.equal(doc.querySelector("dodd-header .dk-pill .dk-glyph[aria-hidden=true] svg path").getAttribute("d"), "M4.5 8.5l2.5 2.5 4.5-5.5", "a sign beside the word");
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
  assert.equal(doc.querySelector("dodd-widget .dk-pill").textContent, "OK");
  const revoked = doc.querySelectorAll("dodd-widget")[1];
  assert.match(revoked.textContent, /Access revoked/);
  assert.equal(revoked.querySelector(".dk-widget-value"), null, "a revoked widget shows no value");
});

await check("a status says a word: the report's own, else the kit's, never the name of the tone", async () => {
  const tones = ["ok", "warn", "danger", "info", "muted"];
  const { doc } = await frame(`${tones.map((t) => `<dodd-widget label="x" value="1" status="${t}"></dodd-widget>`).join("")}
    <dodd-widget label="x" value="1" status="warn" status-label="Late by a day"></dodd-widget><dodd-widget label="x" value="1" status="bogus"></dodd-widget><dodd-header title="x" status="warn"></dodd-header>`);
  const said = [...doc.querySelectorAll("dodd-widget, dodd-header")].map((e) => e.querySelector(".dk-pill")?.textContent ?? null);
  assert.deepEqual(said, ["OK", "Needs attention", "Problem", "For information", "Nothing to note", "Late by a day", null, "Needs attention"]);
  const widget = doc.querySelector("dodd-widget");
  widget.setAttribute("status-label", "Quiet");
  assert.equal(widget.querySelector(".dk-pill").textContent, "Quiet", "a word that comes later");
});

await check("a header follows its status and words that a script sets later, and keeps its lede", async () => {
  const { doc } = await frame(`<dodd-header title="Atlas" status="ok" status-label="Active">What this is about.</dodd-header>`);
  const header = doc.querySelector("dodd-header");
  header.setAttribute("status-label", "Late by a day");
  header.setAttribute("status", "warn");
  header.setAttribute("title", "Atlas, week 2");
  assert.equal(header.querySelector(".dk-pill").textContent, "Late by a day");
  assert.equal(header.querySelector(".dk-pill").dataset.tone, "warn");
  assert.equal(header.querySelector("h1").textContent, "Atlas, week 2");
  assert.deepEqual([...header.querySelectorAll(".dk-lede")].map((p) => p.textContent), ["What this is about."]);
  header.textContent = "Something else.";
  header.setAttribute("status", "ok");
  assert.equal(header.querySelector(".dk-lede").textContent, "Something else.");
  // What stands in the lede by then stays as it is: a link, and what a script changed or added.
  const { doc: later } = await frame(`<dodd-header title="T">See [[/tasks?task=T-1|the card]] now.</dodd-header>`);
  const head = later.querySelector("dodd-header"), again = (status) => { head.setAttribute("status", status); return head.querySelector(".dk-lede"); };
  assert.equal(again("warn").textContent, "See the card now.");
  assert.equal(head.querySelector(".dk-lede a").getAttribute("data-dodd-link"), "/tasks?task=T-1");
  head.append(" And [[/missions|more]].");
  assert.equal(again("ok").textContent, "See the card now. And more.");
  assert.equal(head.querySelectorAll(".dk-lede a").length, 2, "a link in a new text too");
  head.querySelector(".dk-lede").textContent = "New";
  assert.equal(again("warn").textContent, "New");
  head.querySelector(".dk-lede").textContent = "";
  assert.ok(again("ok") === null, "an emptied lede stays empty");
  assert.deepEqual([...head.children].map((e) => e.className), ["dk-header-row"], "nothing twice");
});

await check("a long number in a card is marked, so that it gets smaller type before a short one does", async () => {
  const { doc } = await frame(`<dodd-stats><div data-label="a" data-value="1,234,567,890"></div><div data-label="b" data-value="12"></div></dodd-stats>`);
  assert.deepEqual([...doc.querySelectorAll(".dk-stat-value")].map((e) => e.classList.contains("dk-long")), [true, false]);
});

await check("a progress without a value, or with one that is no number, says that it isn't known, never 0", async () => {
  const { doc } = await frame(`<dodd-progress label="a"></dodd-progress><dodd-progress label="b" value="soon" max="9"></dodd-progress><dodd-progress label="c" value="0"></dodd-progress>`);
  assert.deepEqual([...doc.querySelectorAll(".dk-progress-count")].map((e) => e.textContent), ["Not known", "Not known", "0 of 100"]);
  assert.deepEqual([...doc.querySelectorAll("[role=progressbar]")].map((e) => e.getAttribute("aria-valuenow")), [null, null, "0"]);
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
  assert.deepEqual(navigations.map((m) => m.href), ["/tasks?task=T-0160", ""], "only the safe link has an address");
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

await check("a plain link is never followed by the frame: a safe target becomes navigate, the rest reaches the host without its address", async () => {
  const { doc, messages, win } = await frame(`<a id="ok" href="/missions">m</a> <a id="web" href="https://example.test/x?a=1">w</a>
    <a id="js" href="javascript:alert(1)">j</a> <a id="tab" href="/&#9;/evil.test/x">t</a> <a id="nl" href="/&#10;/evil.test">n</a> <a id="cr" href="/&#13;/evil.test">c</a>
    <a id="proto" href="//evil.test/x">p</a> <a id="back" href="/\\evil.test">b</a> <a id="data" href="data:text/html,x">d</a> <a id="rel" href="other.html">r</a> <a id="own" href="http://localhost:38472/missions">o</a> <a id="none">n</a>
    <map><area id="area" href="/library?item=x" shape="rect" coords="0,0,1,1"></map><a id="both" data-dodd-link="/review" href="https://evil.test/">b</a>
    <svg><a id="svg" href="https://example.test/svg"><text>s</text></a></svg>`);
  const before = messages.length;
  const click = (id) => {
    const event = new win.MouseEvent("click", { bubbles: true, cancelable: true });
    doc.getElementById(id).dispatchEvent(event);
    return event.defaultPrevented;
  };
  for (const id of ["ok", "web", "js", "tab", "nl", "cr", "proto", "back", "data", "rel", "own", "none", "area", "both", "svg"]) assert.equal(click(id), true, `${id}: the frame does not follow it`);
  await tick();
  assert.deepEqual(messages.slice(before).filter((m) => m.type === "navigate").map((m) => m.href),
    ["/missions", "https://example.test/x?a=1", "", "", "", "", "", "", "", "", "http://localhost:38472/missions", "/library?item=x", "/review", "https://example.test/svg"], "no unsafe address reaches the host");
});

await check("the browser opens no link itself: the middle button, Ctrl, Shift, Cmd and Alt, in a report and in an app, also from a closed shadow root", async () => {
  for (const app of [false, true]) {
    const { doc, messages, win } = await frame(`<a id="link" href="/missions">m</a> <a id="place" href="#x">x</a> <svg><a id="svg" href="/missions"><text id="text">t</text></a></svg>
      <map><area id="area" href="/missions"></map><div id="host"></div><p id="plain">p</p><math><input type="checkbox" id="sum"></input></math><input id="field"><label id="label"><input type="checkbox" id="box">b</label>`, { app });
    // An app's own scripts come later. None of these keeps the kit from its work.
    const quiet = (event) => event.stopImmediatePropagation();
    for (const type of ["click", "auxclick"]) win.addEventListener(type, quiet, true);
    win.Event.prototype.preventDefault = () => {};
    Object.defineProperty(win.MouseEvent.prototype, "ctrlKey", { configurable: true, get: () => false });
    const root = doc.getElementById("host").attachShadow({ mode: "closed" });
    root.innerHTML = '<a href="/missions">hidden</a>';
    const press = (at, type, init) => {
      const event = new win.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, ...init });
      at.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const ways = [["auxclick", { button: 1 }], ["click", { ctrlKey: true }], ["click", { shiftKey: true }], ["click", { metaKey: true }], ["click", { altKey: true }]];
    for (const [type, init] of ways) {
      for (const at of [...["link", "place", "text", "area", "plain", "sum", "field", "box"].map((id) => doc.getElementById(id)), root.firstChild]) assert.equal(press(at, type, init), true, `${app ? "app" : "report"}, ${type} ${JSON.stringify(init)} on ${at.id || "the hidden link"}`);
    }
    const box = doc.getElementById("box");
    assert.equal(box.checked, false, "a link may stand around it");
    assert.equal(press(box, "click", {}), false);
    assert.equal(box.checked, true, "a plain press ticks it");
    assert.equal(press(doc.getElementById("plain"), "click", {}), false, "a plain press on no link is left alone");
    assert.equal(press(doc.getElementById("link"), "contextmenu", { button: 2 }), false, "the menu of the right button stays");
    win.dispatchEvent(new win.Event("click"));
    assert.equal(messages.filter((m) => m.type === "navigate").length, 0, "nothing was sent past the app's own handler");
  }
  // Without such a handler, Ctrl on a link that can be seen does what a plain press does: the host opens it. The middle button does nothing.
  const { doc, messages, win } = await frame('<a id="link" href="/missions">m</a>');
  const link = doc.getElementById("link");
  link.dispatchEvent(new win.MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
  link.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
  await tick();
  assert.deepEqual(messages.filter((m) => m.type === "navigate").map((m) => m.href), ["/missions"]);
});

await check("a link to a place in the document scrolls there, opens the folds around it and tells the host nothing", async () => {
  const { doc, messages, win } = await frame(`<a id="to" href="#Teil%20zwei">two</a> <a id="named" href="#old">old</a> <a id="up" href="#top">up</a> <a id="gone" href="#nowhere">gone</a>
    <details><summary>s</summary><details><summary>t</summary><h2 id="Teil zwei">Two</h2></details></details><a name="old">Old</a>`);
  const seen = [], before = messages.length;
  win.Element.prototype.scrollIntoView = function () { seen.push(this.id || this.getAttribute("name") || this.nodeName); };
  for (const id of ["to", "named", "up", "gone"]) doc.getElementById(id).click();
  await tick();
  assert.deepEqual(seen, ["Teil zwei", "old", "HTML"]);
  assert.deepEqual([...doc.querySelectorAll("details")].map((d) => d.open), [true, true]);
  // The frame gets its new height after the fold opened: once more then, and only then.
  for (const more of [["Teil zwei"], []]) { seen.length = 0; win.dispatchEvent(new win.Event("resize")); assert.deepEqual(seen, more); }
  doc.getElementById("to").click();
  seen.length = 0;
  win.dispatchEvent(new win.Event("resize"));
  assert.deepEqual(seen, [], "no fold had to open");
  assert.deepEqual(messages.slice(before).filter((m) => m.type === "navigate"), []);
});

await check("an app may use a link as a button: what it cancels doesn't scroll, and a javascript: address says nothing", async () => {
  const { doc, messages, win } = await frame(`<a id="own" href="#">own</a> <a id="tab" href="#b">b</a> <a id="void" href="javascript:void(0)">v</a> <a id="file" href="x.md">f</a> <p id="b">B</p>`, { app: true });
  const seen = [], before = messages.length;
  win.Element.prototype.scrollIntoView = function () { seen.push(this.id || this.nodeName); };
  doc.getElementById("own").addEventListener("click", (event) => event.preventDefault());
  for (const id of ["own", "tab", "void", "file"]) doc.getElementById(id).click();
  await tick();
  assert.deepEqual(seen, ["b"]);
  assert.deepEqual(messages.slice(before).filter((m) => m.type === "navigate").map((m) => m.href), [""], "only the file");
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
  assert.ok(doc.querySelector("[role=progressbar]"));
  assert.equal(doc.querySelector("dodd-widget .dk-widget-value").textContent, "—");
  assert.equal(doc.querySelector(".dk-table-count").textContent, "");
  assert.equal(messages[0].type, "ready");
});

await check("kit.js evaluates no string and writes no markup from data", () => {
  for (const banned of [/\beval\s*\(/, /\bnew\s+Function\b/, /\bFunction\s*\(/, /\.innerHTML\b/, /\.outerHTML\b/, /insertAdjacentHTML/, /document\.write/, /setTimeout\s*\(\s*["'`]/, /setInterval\s*\(\s*["'`]/, /\bimport\s*\(/, /\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/, /localStorage|sessionStorage|document\.cookie/, /\.src\s*=|setAttribute\(\s*["']on/]) {
    assert.doesNotMatch(js, banned, `kit.js must not contain ${banned}`);
  }
});

const ui = (name) => readFileSync(new URL(`../../ui/src/${name}`, import.meta.url), "utf8");
const block = /\/\* tokens:start \*\/([\s\S]*?)\/\* tokens:end \*\//.exec(css)[1];
const declared = (source) => [...source.matchAll(/(--[\w-]+|color-scheme)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]);

await check("the defaults are the tokens of @dodd/ui, and every other name points at one of them", () => {
  const tokens = new Map(declared(ui("tokens/tokens.css").split("@media")[0]));
  const own = declared(block);
  const copied = own.filter(([name]) => name.startsWith("--dodd-"));
  assert.ok(copied.length > 40, `${copied.length} copied`);
  for (const [name, value] of copied) assert.equal(value.toLowerCase(), tokens.get(name)?.replace(/var\((--[\w-]+)\)/g, (all, to) => tokens.get(to) ?? all).toLowerCase(), name);
  for (const [name, value] of own) {
    if (name.startsWith("--dodd-") || name === "color-scheme") continue;
    assert.match(value, /^var\(--[\w-]+\)$/, `${name} has no value of its own`);
  }
  assert.equal(new Map(own).get("--font-display"), "var(--dodd-font-sans)", "the frame loads no font file, so headings take the text's font");
  // Nothing outside the block writes a corner, a text size or a colour by hand.
  const rest = css.replace(block, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(rest, /border(?:-[a-z]+)*-radius\s*:\s*[1-9]/, "a corner comes from a token");
  // A report or the workspace sets the short names. A rule that reads a colour past them puts their text on our ground.
  assert.doesNotMatch(rest, /--dodd-color-/, "a colour is read by the name that can be set");
});

await check("signs are drawings, those of @dodd/ui, and no character stands for one", () => {
  const theirs = ui("status/glyphs.ts") + ui("icons/data.generated.ts");
  const drawn = [...js.slice(js.indexOf("var RING"), js.indexOf("function number(")).matchAll(/path\("([^"]+)"\)/g)].map((m) => m[1]);
  const own = ["M8 9l4 -4l4 4", "M8 15l4 4l4 -4"];
  assert.ok(drawn.length > 12, `${drawn.length} paths`);
  for (const d of drawn.filter((d) => !own.includes(d))) assert.ok(theirs.includes(d), `not a drawing of @dodd/ui: ${d}`);
  assert.match(ui("status/glyphs.ts"), /\['cx', '8'\], \['cy', '8'\], \['r', '5\.25'\]/, "the ring");
  assert.match(js, /cx: 8, cy: 8, r: 5\.25/);
  assert.doesNotMatch(js + css, /[←-⇿■-◿✓✔✕✖✗✘]/u, "no arrow, tick, cross or shape character");
});

await check("no coloured bar at a left edge; a step and a callout say their state by sign and word", async () => {
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /border-(left|inline-start)|box-shadow\s*:[^;]*inset/);
  const tones = ["ok", "warn", "danger", "info", "muted"];
  const { doc } = await frame(`<dodd-steps><li data-state="done">A</li><li data-state="current">B</li><li>C</li></dodd-steps>${tones.map((t) => `<dodd-callout tone="${t}">x</dodd-callout>`).join("")}`);
  const steps = [...doc.querySelectorAll(".dk-step")];
  // Two parts, as before: a report that carries its own copy of the older styles lays them out in two columns.
  assert.deepEqual(steps.map((s) => s.children.length), [2, 2, 2]);
  assert.deepEqual(steps.map((s) => s.querySelector(".dk-step-state").textContent), ["Done", "In progress", "To do"]);
  const drawing = (node) => node.querySelector(".dk-glyph svg").innerHTML;
  assert.equal(new Set(steps.map(drawing)).size, 3);
  const callouts = [...doc.querySelectorAll("dodd-callout")];
  assert.equal(new Set(callouts.map(drawing)).size, 5);
  assert.deepEqual(callouts.map((c) => c.querySelector(".dk-spoken").textContent), ["OK: ", "Warning: ", "Error: ", "Note: ", "Note: "]);
  assert.deepEqual(callouts.map((c) => c.children.length), [2, 2, 2, 2, 2]);
});

await check("a plain table has quiet lines, and every style of the report's own wins over them", () => {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((line) => /body table/.test(line));
  assert.ok(rules.length >= 4, rules.join("\n"));
  for (const line of rules) assert.match(line, /^(@media [^{]+\{ )?:where\([^{}]*body table/, "at zero specificity");
  // Zero specificity gives way only for what the report sets itself: a fill or a text colour here would meet its other half.
  for (const line of [...rules, ...css.split("\n").filter((l) => l.startsWith(":where(pre)"))]) {
    assert.doesNotMatch(line.slice(line.indexOf(") {")), /[{;]\s*(color|background[a-z-]*)\s*:/, `no fill and no text colour: ${line}`);
  }
  assert.match(css, /\.dk-table-wrap table \{[^}]*border: 0;/, "no second frame inside the box of dodd-table");
});

await check("a plain table wider than its place is marked to scroll in its own box, and unmarked when it fits", async () => {
  let room = 300;
  const sized = (win) => {
    for (const [name, value] of [["offsetWidth", () => 600], ["scrollWidth", () => 600], ["clientWidth", () => room]]) Object.defineProperty(win.HTMLElement.prototype, name, { configurable: true, get: value });
  };
  const table = "<table><tbody><tr><td>x</td></tr></tbody></table>";
  const { doc, win } = await frame(`${table}<div style="overflow-x: auto">${table}</div>`, { before: sized });
  const marked = () => [...doc.querySelectorAll("table")].map((t) => t.hasAttribute("data-dk-wide"));
  assert.deepEqual(marked(), [true, false], "a table in a box that scrolls already is left in it");
  room = 900;
  win.dispatchEvent(new win.Event("resize"));
  assert.deepEqual(marked(), [false, false]);
});

await check("a plain table or pre takes the focus only while it scrolls sideways", async () => {
  let width = 900;
  const wide = (win) => {
    for (const [name, value] of [["scrollWidth", () => 600], ["clientWidth", () => width]]) Object.defineProperty(win.HTMLElement.prototype, name, { configurable: true, get: value });
  };
  width = 300;
  const { doc, win } = await frame('<pre style="overflow-x: auto">x</pre><pre tabindex="-1">own</pre><pre style="overflow: visible">runs over</pre><table style="overflow-x: auto"><tbody><tr><td>x</td></tr></tbody></table>', { before: wide });
  const focusable = () => [...doc.querySelectorAll("pre, table")].map((e) => e.getAttribute("tabindex"));
  assert.deepEqual(focusable(), ["0", "-1", null, "0"], "the report's own tabindex stays, and what only runs over can't be moved");
  width = 900;
  win.dispatchEvent(new win.Event("resize"));
  assert.deepEqual(focusable(), [null, "-1", null, null]);
});

await check("a table for the layout has no lines, and one that asks for a border has upright ones too", () => {
  const { window } = new JSDOM(`<!doctype html><style>${css}</style><body><table role="presentation"><tr><td></table><table border="1"><tr><td></table><table><tr><td></table>`);
  const lines = [...window.document.querySelectorAll("td")].map((td) => { const s = window.getComputedStyle(td); return [s.borderBottomStyle, s.borderLeftWidth]; });
  assert.notEqual(lines[0][0], "solid", "the layout's");
  assert.deepEqual([lines[1][1], lines[2][1]].map((width) => /^0/.test(width)), [false, true], `upright lines only where the report asks for them: ${lines}`);
});

await check("text has 4.5:1 on every surface it stands on", () => {
  const value = new Map(declared(block));
  const hex = (name) => { const v = value.get(name); const to = /^var\((--[\w-]+)\)$/.exec(v); return to ? hex(to[1]) : v; };
  const light = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [light(hex(a)), light(hex(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const surface of ["--surface-0", "--surface-1", "--surface-2", "--surface-3"]) {
    for (const ink of ["--fg", "--fg-2", "--fg-3", "--ok", "--warn", "--danger", "--info", "--accent"]) assert.ok(ratio(ink, surface) >= 4.5, `${ink} on ${surface}: ${ratio(ink, surface).toFixed(2)}`);
  }
});

await check("an app's button: its ground is that of the tokens under a light text, and light under a dark one", () => {
  const value = new Map(declared(block));
  const lightness = (hex) => { const y = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0); return 116 * Math.cbrt(y) - 16; };
  const grounds = [...css.matchAll(/background: lab\(from currentColor clamp\((\d+), \(50 - l\) \* 999999, (\d+)\)/g)].map((m) => m.slice(1).map(Number));
  assert.equal(grounds.length, 3, "as it is, under the pointer, disabled");
  ["raised", "selected", "surface"].forEach((token, i) => {
    const [dark, light] = grounds[i];
    assert.ok(Math.abs(dark - lightness(value.get(`--dodd-color-${token}`))) < 1, `${token}: ${dark}, not ${lightness(value.get(`--dodd-color-${token}`))}`);
    assert.ok(light >= 85, `${token}: ${light} under a dark text`);
  });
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
  assert.deepEqual(app.messages.filter((m) => m.type !== "ready" && m.type !== "resize").map((m) => [m.type, m.nonce ?? null]).slice(0, 2), [["hello", nonce], ["action", null]], "hello with the nonce first, then the queue");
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

/**
 * A page and a document that answer each other, as jsdom lays nothing out. `tall(frame, content)`: how tall the document is in a frame of
 * that height, with so much in it. The browser's window leaves the frame 700.
 */
async function sized(body, tall = (_, content) => content, { content = 200, app = false, before = () => {}, wide = () => 500 } = {}) {
  const it = { view: 700, content, said: [] };
  let changed = () => {};
  const own = (on, name, value) => Object.defineProperty(on, name, { configurable: true, get: value });
  const { win, channel, messages } = await frame(body, { app, before: (win) => {
    before(win);
    own(win, "innerHeight", () => it.view);
    own(win, "innerWidth", () => wide(it.view));
    own(win.document.body, "scrollHeight", () => tall(it.view, it.content));
    win.matchMedia = (media) => ({ matches: !/print|max-width/.test(media) });
    win.CSS = { supports: (what) => !/nothing/.test(what) };
    win.ResizeObserver = class { constructor(fn) { changed = fn; } observe() {} };
  } });
  let answer = Promise.resolve();
  const hear = (m) => {
    if (m.type !== "resize") return;
    it.said.push(m.fills ? "fills" : m.height);
    answer = answer.then(tick).then(() => {
      const next = m.fills ? 700 : Math.max(120, Math.min(100000, m.height));
      if (next === it.view) return;
      it.view = next;
      win.dispatchEvent(new win.Event("resize"));
    });
  };
  messages.forEach(hear);
  channel.port1.on("message", hear);
  it.doc = win.document;
  it.set = (next) => { it.content = next; changed(); };
  /** What was said until nothing is said any more. */
  it.rest = async () => {
    for (let last = -1; last !== it.said.length;) { last = it.said.length; await new Promise((resolve) => setTimeout(resolve, 150)); }
    return it.said.splice(0);
  };
  return it;
}

await check("size: a document that takes a height from its window gets the window, and nothing more is said", async () => {
  const uses = {
    "a part with 100vh": "<div style='height:100vh'>x</div>",
    "min-height in a sum": "<style>main{min-height:calc(100dvh - 2rem)}</style><main>x</main>",
    "max-height with .5svh": "<style>.box{max-height:50.5svh}</style><div class='box'>x</div>",
    "a value with a name": "<style>:root{--desk:100vh}</style><p>x</p>",
    "rows of a grid": "<style>main{grid-template-rows:auto 80lvh}</style><main>x</main>",
    "fixed": "<div style='position:fixed;top:0'>x</div>",
    "height in percent on the page": "<style>html,body{height:100%}</style><p>x</p>",
    "min-height in percent on the body": "<style>body{min-height:100%}</style><p>x</p>",
    "inside another rule": "<style>@supports (display:grid){main{height:100vh}}</style><main>x</main>",
    "vmin": "<style>p{height:60vmin}</style><p>x</p>",
    "a font by the window's height": "<style>p{font-size:5vh}</style><p>x</p>",
    "a rule for the shape of the frame": "<style>@media (min-height:900px){p{color:red}}</style><p>x</p>",
    "drawn before it": "<style>p::before{content:'';height:50vh}</style><p>x</p>",
    "a padding of the window's height": "<div style='padding-top:100vh'>x</div>",
    "many small margins": `<style>li{margin-top:1vh}</style><ul>${"<li>x</li>".repeat(45)}</ul>`,
    "placed at the foot of the window": "<div style='position:absolute;bottom:0'>x</div>",
    "placed by a share of the window": "<style>.box{position:absolute;top:20%}</style><div class='box'>x</div>",
    "a picture with 60vh in its attribute": "<svg height='60vh'></svg>",
    "a picture with 60dvh in its attribute": "<svg height='60dvh'></svg>",
    "a picture with 60svh in its attribute": "<svg height='60svh'></svg>",
    "a picture with 60lvh in its attribute": "<svg height='60lvh'></svg>",
    "a picture with 60cqh in its attribute": "<svg height='60cqh'></svg>",
    "a share of a container that isn't there": "<style>:root{--desk:100cqh}</style><p>x</p>",
    "fixed, in one list with what is drawn before it": "<style>.bar,.bar::before{position:fixed}</style><p class='bar'>x</p>",
  };
  // The pages are built one after another and then waited for side by side, so no page is being built in another's quiet time.
  const pages = [];
  for (const [name, body] of Object.entries(uses)) pages.push([name, await sized(body, (view, content) => view + content)]);
  await Promise.all(pages.map(async ([name, it]) => {
    assert.deepEqual(await it.rest(), ["fills"], name);
    it.set(5000);
    assert.deepEqual(await it.rest(), [], `${name}, more in it`);
    assert.equal(it.view, 700, name);
  }));
  const app = await sized("<p>x</p>", undefined, { app: true, content: 3000 });
  assert.deepEqual([await app.rest(), app.view], [["fills"], 700], "an app always");
});

await check("size: every other document is as tall as what is in it, up and down, with one height for each change", async () => {
  const others = {
    "plain": "<p>x</p>",
    "a rule that nothing uses": "<style>.modal{position:fixed;height:100vh}</style><p>x</p>",
    "a height in percent inside": "<style>.bar{height:100%}</style><div class='bar'>x</div>",
    "a width and a font by the window's width": "<style>p{width:50vw;font-size:clamp(1rem,2vw,2rem)}</style><p>x</p>",
    "rules that don't apply": "<style>@media print{body{height:100vh}}@media (max-width:10px){p{height:100vh}}@supports (nothing:here){p{height:100vh}}</style><style media='print'>p{height:100vh}</style><p>x</p>",
    "a layer drawn behind it": "<style>body::before{content:'';position:fixed;top:0;bottom:0}</style><p>x</p>",
    "lines by a share of the font": "<style>html{line-height:150%}body{line-height:150%}</style><p>x</p>",
    "a movement that nothing uses": "<style>@keyframes up{from{transform:translateY(100vh);height:100vh}}</style><p>x</p>",
    "a picture in its own words": "<style>p{background:url(data:image/png;base64,AAAA/64vh+AAAA)}</style><p>x</p>",
    "placed in a part of its own": "<style>.in{position:absolute;bottom:0}</style><div style='position:relative'><p class='in'>x</p></div>",
  };
  const pages = [];
  for (const [name, body] of Object.entries(others)) pages.push([name, await sized(body)]);
  await Promise.all(pages.map(async ([name, it]) => {
    assert.deepEqual(await it.rest(), [200], name);
    for (const content of [2000, 200, 90, 1200]) {
      it.set(content);
      assert.deepEqual([await it.rest(), it.view], [[content], Math.max(120, content)], name);
    }
  }));
});

await check("size: a report says its height up to 100000 pixels, and beyond that takes the window's", async () => {
  const long = await sized("<p>x</p>", undefined, { content: 47000 });
  assert.deepEqual(await long.rest(), [47000]);
  long.set(100001);
  assert.deepEqual([await long.rest(), long.view], [["fills"], 700]);
});

await check("size: folds and movements are followed to their end", async () => {
  const it = await sized("<p>x</p>");
  for (let n = 0; n < 20; n++) { it.set(n % 2 ? 200 : 2000); await tick(); await tick(); }
  await it.rest();
  assert.equal(it.view, 200);
  for (let n = 1; n <= 40; n++) { it.set(200 + n * 45); await tick(); }
  await it.rest();
  assert.equal(it.view, 2000);
});

await check("size: a rule that matches later makes it one that uses its window, and it stays one", async () => {
  const it = await sized("<style>details[open] .x{height:60vh}</style><details><summary>More</summary><p class='x'>x</p></details>");
  assert.deepEqual(await it.rest(), [200]);
  it.doc.querySelector("details").setAttribute("open", "");
  assert.deepEqual([await it.rest(), it.view], [["fills"], 700]);
  it.doc.querySelector("details").removeAttribute("open");
  it.set(300);
  assert.deepEqual(await it.rest(), []);
});

await check("size: what is still taken from the frame comes to rest by itself", async () => {
  // The most that is left as a report's own height.
  const it = await sized("<div style='padding-top:39vh'>x</div>", (view, content) => Math.ceil(0.39 * view) + content, { content: 1600 });
  const said = await it.rest();
  assert.ok(said.length <= 12 && Math.abs(it.view - 1600 / 0.61) <= 2, String(said));
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await check("size, the net: a height that the styles don't tell ends at the window's, and is the same 3 seconds later", async () => {
  const nets = {
    "a little more than its window": (view) => view + 48,
    "its window and a long text": (view) => view + 1650,
    "a part of its window, and one that is as tall": (view) => Math.ceil(1.2 * view) + 90,
    "up and down with its window": (view) => (view > 900 ? 500 : 1000),
    "a scrollbar that comes and goes beside it": (view) => (view > 750 ? 740 : 800),
  };
  await Promise.all(Object.entries(nets).map(async ([name, tall]) => {
    const it = await sized("<p>x</p>", tall, { wide: (view) => (name.includes("scrollbar") && view > 750 ? 485 : 500) });
    for (let n = 0; n < 60 && it.said.at(-1) !== "fills"; n++) await wait(100);
    assert.ok(it.said.length > 1 && it.said.at(-1) === "fills", `${name}: ${it.said.slice(-3)}`);
    await wait(100);
    const { length } = it.said;
    await wait(3000);
    assert.deepEqual([it.said.length, it.view], [length, 700], name);
  }));
});

await check("size, the net: a movement without end ends at the window's height; one that somebody began, and a late height, don't", async () => {
  /** Another height every 50 ms, for so long. */
  const moves = async (it, ms, each = () => {}) => { for (let n = 0; n * 50 < ms; n++) { each(n); it.set(400 + (n % 20) * 9); await wait(50); } };
  await Promise.all([
    (async () => {
      const it = await sized("<p>x</p>");
      await moves(it, 3500);
      assert.equal(it.said.at(-1), "fills", "without end");
      await moves(it, 500);
      assert.equal(it.view, 700);
    })(),
    ...["pointerdown", "keydown", "click", "input", "change", "toggle", "wheel", "focusin", "focusout", "load", "pointerout"].map(async (type) => {
      const it = await sized("<p>x</p>");
      await wait(2300);
      // A load does not bubble, as that of a picture.
      it.doc.body.firstElementChild.dispatchEvent(new it.doc.defaultView.Event(type, { bubbles: type !== "load" }));
      await moves(it, 600);
      assert.ok(!it.said.includes("fills"), type);
    }),
    (async () => {
      const it = await sized("<p>x</p>");
      await moves(it, 4000, (n) => { if (n % 20 === 0) it.doc.body.append(it.doc.createElement("p")); });
      assert.ok(!it.said.includes("fills"), "rows that come one by one");
    })(),
    (async () => {
      const it = await sized("<p>x</p>");
      await wait(2300);
      it.set(900);
      await it.rest();
      assert.equal(it.view, 900, "one height that comes late");
    })(),
    (async () => {
      let skew = 0; // the clock of the frame, moved on by hand
      const it = await sized("<p>x</p>", undefined, { before: (win) => { const real = win.performance.now.bind(win.performance); Object.defineProperty(win.performance, "now", { value: () => real() + skew }); } });
      for (const content of [900, 1000, 1100, 1200, 1300]) {
        skew += 11000;
        it.set(content);
        await it.rest();
      }
      assert.equal(it.view, 1300, "late heights with quiet times between them");
    })(),
    (async () => {
      const it = await sized("<p>x</p>");
      const over = (screenX) => it.doc.body.dispatchEvent(new it.doc.defaultView.MouseEvent("pointerover", { screenX }));
      await moves(it, 4000, () => over(5));
      assert.equal(it.said.at(-1), "fills", "the page moves under a pointer that rests");
    })(),
    (async () => {
      const it = await sized("<p>x</p>");
      const over = (screenX) => it.doc.body.dispatchEvent(new it.doc.defaultView.MouseEvent("pointerover", { screenX }));
      await moves(it, 4000, (n) => { if (n % 20 === 0) over(n); });
      assert.ok(!it.said.includes("fills"), "a pointer that moves");
    })(),
  ]);
});

await check("size, the net: a sheet that may not be read doesn't stop the height", async () => {
  const it = await sized("<style>p{color:red}</style><p>x</p>", undefined, { before: (win) => Object.defineProperty(win.document.styleSheets[0], "cssRules", { get() { throw new Error("no"); } }) });
  assert.deepEqual(await it.rest(), [200]);
});

await check("kitAssets: the hash is the script's SHA-256, ready for a CSP source", () => {
  assert.equal(jsHash, `sha256-${createHash("sha256").update(js, "utf8").digest("base64")}`);
  assert.equal(kitAssets(), kitAssets(), "read once");
  assert.ok(js.length > 1000 && css.length > 1000);
});

/* ---- Folds: what the reader left, for the frame that comes after ---- */

const fold = (title, inside = "x", more = "") => `<details${more}><summary>${title}</summary>${inside}</details>`;
/** Waits for what comes by a message, however busy the machine is. */
async function until(done, what) {
  for (const end = Date.now() + 20_000; !done(); await new Promise((resolve) => setTimeout(resolve, 5))) assert.ok(Date.now() < end, what);
}
/** A report in a frame, its folds, and what it said of them. `left`: what the host hands over with the port. */
async function folding(body, left, before) {
  const it = await frame(body, { port: false, before });
  // As the host does: the port goes to a kit that has said `ready`, and so has read the folds.
  await until(() => it.messages.some((m) => m.type === "ready"), "the kit says ready");
  const all = () => [...it.doc.querySelectorAll("details")];
  const written = all().map((d) => d.open);
  const said = () => it.messages.filter((m) => m.type === "folds");
  /** Until what was said last has as many folds as now are not as the report has them. */
  const heard = () => until(() => (said().at(-1)?.folds.length ?? 0) === Math.min(200, all().filter((d, n) => d.open !== written[n]).length), "what is open is said");
  it.win.dispatchEvent(new it.win.MessageEvent("message", { data: { dodd: "view/1", type: "port", ...left }, source: it.win.parent, ports: [it.channel.port2] }));
  await heard();
  return {
    open: () => all().map((d) => (d.open ? 1 : 0)).join(""),
    /** The reader presses these, by their place in the document. */
    async press(...which) { for (const n of which) all()[n].querySelector("summary").click(); await heard(); },
    said,
    /** As the host would hand it to the next frame. */
    left(same = false) { const last = this.said().at(-1); return last && { folds: last.folds, all: last.all, same }; },
  };
}

const month = `<h2>March</h2>${fold("Details")}${fold("Failed payouts", `text ${fold("Bank A")}`)}<h2>April</h2>${fold("Details")}${fold("Method", "y", " open")}`;

await check("folds: what is not as the report has it is said, without a word of the report, and comes back in the next frame", async () => {
  const first = await folding(month);
  assert.equal(first.said().length, 0, "nothing was changed yet, also by the fold that is open by itself");
  await first.press(0, 1, 2, 4);
  assert.equal(first.open(), "11100");
  const last = first.said().at(-1);
  assert.deepEqual(last.folds.map((f) => f[3]), [1, 1, 1, 0]);
  assert.ok(!/March|Details|Bank|Failed|Method/.test(JSON.stringify(last)), "no words of the report");
  assert.ok(/^[0-9a-f]{16}$/.test(last.all) && last.folds.every((f) => /^[0-9a-f]{16}$/.test(f[0])));
  const next = await folding(month, first.left(true));
  assert.equal(next.open(), "11100");
  // It is said again, so a third frame has it, too; a fold put back as the report has it is no longer said.
  assert.equal(next.said().at(-1).folds.length, 4);
  await next.press(0);
  assert.equal(next.said().at(-1).folds.length, 3);
  await next.press(1, 2, 4);
  assert.deepEqual(next.said().at(-1).folds, []);
});

await check("folds: in a changed report only a fold that is alone under its name is taken for the same one", async () => {
  const first = await folding(month);
  await first.press(0, 1, 2, 3, 4);
  assert.equal(first.open(), "11110");
  // New words, a new fold over all of them: every one that is still alone under its heading and title is found.
  const added = await folding(`${fold("New")}${month.replace("text", "other words")}`, first.left());
  assert.equal(added.open(), "011110");
  // Renamed, and moved under another heading: left as the report has it.
  const changed = await folding(month.replace("Failed payouts", "Failed payouts (2)").replace("<h2>April</h2>", "<h2>May</h2>"), first.left());
  assert.equal(changed.open(), "10001", "only the first Details, which is as it was; Bank A stands in a renamed fold");
  // A title that changes with each version of the report is not over its folds.
  const dated = (day) => `<h1>Audit of ${day}</h1><h2>March</h2>${fold("Details")}`;
  const monday = await folding(dated("Monday"));
  await monday.press(0);
  assert.equal((await folding(dated("Tuesday"), monday.left())).open(), "1", "the title");
  // The same words stand under another heading further up, in another row, box or item: not the same fold.
  const elsewhere = {
    "headings": (a, b) => `<h2>Bank A</h2><h3>Findings</h3>${a}<h2>Bank B</h2><h3>Findings</h3>${b}`,
    "parts": (a, b) => `<h1>Bank A</h1>${a}<h1>Bank B</h1>${b}`,
    "rows": (a, b) => `<table><tr><td>Bank A</td><td>${a}</td></tr><tr><td>Bank B</td><td>${b}</td></tr></table>`,
    "boxes": (a, b) => `<dodd-callout title="Bank A">${a}</dodd-callout><dodd-callout title="Bank B">${b}</dodd-callout>`,
    "items": (a, b) => `<ul><li>Bank A ${a}</li><li>Bank B ${b}</li></ul>`,
  };
  for (const [name, of] of Object.entries(elsewhere)) {
    const before = await folding(of(fold("Details"), "None."));
    await before.press(0);
    assert.equal((await folding(of("None.", fold("Details")), before.left())).open(), "0", name);
    assert.equal((await folding(of(fold("Details", "new words"), "Still none."), before.left())).open(), "1", `${name}, where it was`);
  }
  // Two of one name under one heading: which was which is not known.
  const twins = await folding(`<h2>March</h2>${fold("Details")}${fold("Details")}`, first.left());
  assert.equal(twins.open(), "00");
  const pair = await folding(`${fold("Details")}${fold("Details")}`);
  await pair.press(1);
  assert.equal((await folding(`${fold("Details")}${fold("Details")}`, pair.left(true))).open(), "01", "in the same words they are told apart by their place");
  assert.equal((await folding(`${fold("Details")}${fold("Details", "new")}`, pair.left())).open(), "00", "in others they are not");
  assert.equal((await folding(`${fold("Details")}${fold("Details")}${fold("Other")}`, pair.left(true))).open(), "000", "said to be the same, but the folds are not");
});

await check("folds: the tab, the id and the folds around one are part of what it is known by", async () => {
  const tabs = `<dodd-tabs><section data-tab="One">${fold("Details")}</section><section data-tab="Two">${fold("Details")}</section></dodd-tabs>${fold("Same", "x", " id=a")}${fold("Same", "x", " id=b")}${fold("Out", fold("In"))}${fold("In")}`;
  const first = await folding(tabs);
  await first.press(1, 3, 5);
  assert.equal(first.said().at(-1).folds.every((f) => f[2] === 1), true, "each is alone under its name");
  assert.equal((await folding(tabs.replace(">x<", ">y<"), first.left())).open(), "0101010");
});

await check("folds: names inside the report don't stop the kit, also a field that stands for a property of its form", async () => {
  // As a browser does it: form.parentElement is then the field of that name. jsdom doesn't, so it is done by hand.
  const stands = (name) => (win) => win.document.querySelectorAll("form").forEach((form) => Object.defineProperty(form, name, { value: form.querySelector("input") }));
  for (const name of ["parentElement", "parentNode", "closest", "getAttribute", "matches", "querySelector", "localName", "nodeType", "childNodes", "textContent", "cells", "caption"]) {
    const field = `<input name="${name}">`;
    const report = `<form title="A">${field}<h2>H</h2>${fold("Details")}</form><ul><li>One <form>${field}</form>${fold("Other")}</li></ul>`;
    const first = await folding(report, undefined, stands(name));
    await first.press(0, 1);
    assert.equal((await folding(report, first.left(true), stands(name))).open(), "11", name);
  }
  const drawn = await folding(`<svg><tr><details><summary>S</summary></details></tr></svg>${fold("After")}`);
  await drawn.press(1);
  assert.equal((await folding(`<svg><tr><details><summary>S</summary></details></tr></svg>${fold("After")}`, drawn.left(true))).open(), "01");
});

await check("names inside the report stand for no property the kit reads: not of a form, not of the document", async () => {
  // As a browser does it: form.setAttribute is then the field of that name, document.body the image of that name. By hand, as above.
  const field = (names) => names.map((name) => `<input name="${name}">`).join("");
  const ofForm = ["parentNode", "parentElement", "nodeName", "nodeType", "replaceChild", "insertBefore", "firstChild", "childNodes", "getAttribute", "setAttribute", "hasAttribute", "closest", "matches", "scrollIntoView", "hidden", "tabIndex", "id", "style", "offsetParent", "getBoundingClientRect", "classList", "className", "textContent"];
  const ofDocument = ["body", "documentElement", "title", "readyState", "activeElement", "styleSheets", "querySelectorAll", "getElementById", "getElementsByName", "createElement", "createElementNS", "createTextNode", "createDocumentFragment", "createTreeWalker", "addEventListener"];
  const clobber = (win) => {
    const doc = win.document;
    for (const form of doc.querySelectorAll("form")) for (const input of form.querySelectorAll("input")) Object.defineProperty(form, input.getAttribute("name"), { value: input });
    const image = doc.createElement("img");
    win.Element.prototype.scrollIntoView = function () { win.seen = win.Element.prototype.getAttribute.call(this, "name"); };
    for (const name of ofDocument) Object.defineProperty(doc, name, { configurable: true, value: image });
    win.Element.prototype.getBoundingClientRect = () => ({ height: 120, bottom: 120 }); // jsdom lays nothing out
  };
  const report = `<dodd-header title="T" status="ok">A lede.</dodd-header><dodd-header title="F">With <form>${field(ofForm)}a form</form></dodd-header><dodd-tabs><form data-tab="One">${field(ofForm)}<p>[[/missions|in a tab]]</p></form><form data-tab="Two">two</form></dodd-tabs>
    <dodd-steps><form data-state="done">${field(ofForm)}<b>step</b></form></dodd-steps><form name="place">${field(ofForm)}[[/tasks|in a form]]</form>
    <form data-dodd-link="/review" id="raw">${field(ofForm)}</form><a id="to" href="#place">to the place</a>`;
  const { win, messages } = await frame(report, { before: clobber });
  const all = (selector) => [...win.Document.prototype.querySelectorAll.call(win.document, selector)];
  const get = (node, name) => win.Element.prototype.getAttribute.call(node, name);
  assert.deepEqual(all(".dk-lede").map((p) => p.textContent), ["A lede.", "With a form"]);
  assert.deepEqual(all(".dk-title").map((title) => title.textContent), ["T", "F"]);
  assert.deepEqual(all("form[data-tab]").map((panel) => [get(panel, "role"), get(panel, "hidden") !== null]), [["tabpanel", false], ["tabpanel", true]]);
  assert.deepEqual(all(".dk-step-body b").map((b) => b.textContent), ["step"]);
  assert.deepEqual(all("a.dk-link").map((a) => a.textContent), ["in a tab", "in a form"]);
  assert.deepEqual([get(all("#raw")[0], "role"), get(all("#raw")[0], "tabindex")], ["link", "0"]);
  for (const link of [...all("a.dk-link"), ...all("#raw"), ...all("#to")]) link.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true }));
  await tick();
  assert.deepEqual(messages.filter((m) => m.type === "navigate").map((m) => m.href), ["/missions", "/tasks", "/review"]);
  assert.equal(win.seen, "place");
  assert.equal(messages.filter((m) => m.type === "ready").length, 1);
  assert.equal(messages.some((m) => m.type === "resize"), true, "and it says how tall it is");
});

await check("folds: at most 200 are said, an app says none, and what is handed over in another form changes nothing", async () => {
  const many = Array.from({ length: 250 }, (_, i) => fold(`Fold ${i}`, "x", " open")).join("");
  const first = await folding(many);
  await first.press(...Array.from({ length: 250 }, (_, i) => i));
  assert.equal(first.said().at(-1).folds.length, 200);
  const next = await folding(many, first.left(true));
  assert.equal(next.open(), "0".repeat(200) + "1".repeat(50));
  const app = await frame(fold("Details"), { app: true });
  app.doc.querySelector("summary").click();
  await tick();
  assert.equal(app.messages.filter((m) => m.type === "folds").length, 0);
  for (const left of [{ folds: "all" }, { folds: [null, "x", {}, [1]] }, {}]) assert.equal((await folding(month, left)).open(), "00001", JSON.stringify(left));
});

console.log(`view-kit selftest: ${passed} checks passed`);
for (const port of ports) port.close();
