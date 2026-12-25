/* Dodd View Kit (v0.52, G4a). Plain, no build step, inlined by the host together with
 * height.js (kitAssets in src/index.mjs puts it in) into a sandboxed project document (docs/project-hub.md). It reads only the document it is
 * in; it never evaluates a string as code, never builds markup from a string, and posts
 * to its parent only through the bridge messages below ({ dodd: "view/1", id, type, ... }).
 *
 * Elements (light DOM, built once the document has parsed):
 *   dodd-header   title, eyebrow, status, status-label; text = the lede
 *   dodd-stats    children carry data-label, data-value, data-tone, data-note
 *   dodd-progress value, max, label, tone
 *   dodd-table    wraps a <table>; `sortable`, `filter="<label>"`
 *   dodd-tabs     children carry data-tab="<label>"; `selected="<label>"`
 *   dodd-steps    children carry data-state="done|current|todo"
 *   dodd-callout  tone, title
 *   dodd-cols     count="2|3"
 *   dodd-widget   label, value, unit, status, status-label, updated, state="ok|loading|invalid|revoked"
 * Links: [[/tasks?task=T-1|label]] in text and data-dodd-link="/missions" become `navigate`
 * messages; the host decides whether it follows them.
 * Bridge out: ready, resize, navigate (reports and apps), folds (reports) and, in an app document
 * (<html data-dodd-mode="app">), dodd.action(name, input), answered by a `reply` message.
 * Channel (D28): `ready` is the one window message; it carries the nonce the host put in this
 * document's URL fragment (#n=...). The host answers with a `port` message that transfers a
 * MessagePort. The kit's first message on it is `hello` with the nonce again (so a page that caught
 * the port without the nonce gets nothing), then every message and every reply uses the port, never
 * the window. A page the frame is later sent to has neither, so it cannot speak for this document.
 */
(function () {
  "use strict";
  var VERSION = "view/1";
  var MAX_MESSAGE = 64 * 1024;
  var ACTION_WAIT_MS = 120000;
  var TONES = { ok: "done", warn: "late", danger: "failed", info: "running", muted: "todo" };
  // What a status says when the report gives no word of its own.
  var WORDS = { ok: "OK", warn: "Needs attention", danger: "Problem", info: "For information", muted: "Nothing to note" };
  var SPOKEN = { ok: "OK: ", warn: "Warning: ", danger: "Error: ", info: "Note: ", muted: "Note: " };
  // The drawings of @dodd/ui: its status glyphs (a 16 grid) and its icons (a 24 grid). kit.selftest.mjs compares them.
  var RING = ["circle", { cx: 8, cy: 8, r: 5.25 }];
  var DOT = { fill: "currentColor", stroke: "none" };
  function path(d) { return ["path", { d: d }]; }
  var GLYPHS = {
    done: [path("M4.5 8.5l2.5 2.5 4.5-5.5")],
    late: [RING, path("M8 4.75V8.5"), ["circle", Object.assign({ cx: 8, cy: 11, r: 0.75 }, DOT)]],
    failed: [path("M5 5l6 6M11 5l-6 6")],
    running: [["circle", Object.assign({ cx: 8, cy: 8, r: 3 }, DOT)]],
    todo: [RING],
  };
  var ICONS = {
    warning: [path("M12 9v4"), path("M10.363 3.591l-8.106 13.534a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636 -2.87l-8.106 -13.536a1.914 1.914 0 0 0 -3.274 0"), path("M12 16h.01")],
    ascending: [path("M4 6l7 0"), path("M4 12l7 0"), path("M4 18l9 0"), path("M15 9l3 -3l3 3"), path("M18 6l0 12")],
    descending: [path("M4 6l9 0"), path("M4 12l7 0"), path("M4 18l7 0"), path("M15 15l3 3l3 -3"), path("M18 6l0 12")],
    unsorted: [path("M8 9l4 -4l4 4"), path("M8 15l4 4l4 -4")], // the kit's own: a column that can be ordered
  };
  // A name in the report can stand for a property: a field of a form for one of its form ("parentNode"), an image or a form for one of the
  // document ("body"). What is asked of the document and of the report's nodes is asked through the browser's own functions.
  function get(proto, name) { return Object.getOwnPropertyDescriptor(proto, name).get; }
  var parentOf = get(Node.prototype, "parentNode"), childrenOf = get(Node.prototype, "childNodes");
  var textOf = get(Node.prototype, "textContent"), nameOf = get(Node.prototype, "nodeName");
  var fits = Element.prototype.matches, find = Element.prototype.querySelector, closest = Element.prototype.closest, set = Element.prototype.setAttribute;
  var D = Document.prototype;
  var all = D.querySelectorAll.bind(document), byId = D.getElementById.bind(document), byName = D.getElementsByName.bind(document);
  var create = D.createElement.bind(document), createNS = D.createElementNS.bind(document), textNode = D.createTextNode.bind(document);
  var fragment = D.createDocumentFragment.bind(document), walk = D.createTreeWalker.bind(document), on = EventTarget.prototype.addEventListener.bind(document);
  function ofDocument(name) { return get(D, name).call(document); }
  var root = ofDocument("documentElement");
  var isApp = root.getAttribute("data-dodd-mode") === "app";
  var counter = 0;
  var pending = new Map();
  var NONCE = (/^#n=([A-Za-z0-9_-]{16,64})$/.exec(String(location.hash)) || [])[1] || "";
  var channel = null; // the host's MessagePort, after `ready`
  var queue = []; // what was posted before the port arrived

  function h(tag, cls, text) {
    var node = create(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  }
  function attr(node, name) { return (Element.prototype.getAttribute.call(node, name) || "").trim(); }
  function drawing(name) {
    var own = Object.prototype.hasOwnProperty.call(GLYPHS, name);
    var svg = createNS("http://www.w3.org/2000/svg", "svg");
    var look = { width: 16, height: 16, viewBox: own ? "0 0 16 16" : "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": own ? 1.5 : 2.25, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false" };
    Object.keys(look).forEach(function (key) { svg.setAttribute(key, String(look[key])); });
    (own ? GLYPHS[name] : ICONS[name]).forEach(function (shape) {
      var node = svg.appendChild(createNS("http://www.w3.org/2000/svg", shape[0]));
      Object.keys(shape[1]).forEach(function (key) { node.setAttribute(key, String(shape[1][key])); });
    });
    return svg;
  }
  /** The sign beside a word; the word says the same, so the sign is hidden from assistive technology. */
  function sign(name) {
    var node = h("span", "dk-glyph");
    node.setAttribute("aria-hidden", "true");
    node.appendChild(drawing(name));
    return node;
  }
  function number(value, fallback) {
    var n = parseFloat(value);
    return isFinite(n) ? n : fallback;
  }
  function tone(value) { return Object.prototype.hasOwnProperty.call(TONES, value) ? value : ""; }
  function uid(prefix) { counter += 1; return prefix + counter; }
  /** A status is a glyph and a word, never colour alone. */
  function pill(toneName, word) {
    var t = tone(toneName) || "muted";
    var node = h("span", "dk-pill");
    node.setAttribute("data-tone", t);
    node.appendChild(sign(TONES[t]));
    node.appendChild(textNode(word || WORDS[t]));
    return node;
  }

  /* ---- The bridge ---- */
  /** Post to the host; returns the message id, or "" when nothing could be sent (no host, or a closed one). */
  function post(type, body) {
    var id = uid("k");
    if (window.parent === window) return ""; // opened directly: no host to talk to
    var message = Object.assign({ dodd: VERSION, id: id, type: type }, body || {});
    if (type === "ready") {
      try { window.parent.postMessage(Object.assign(message, { nonce: NONCE }), "*"); } catch (error) { return ""; }
      return id;
    }
    if (!channel) { queue.push(message); return id; }
    try { channel.postMessage(message); } catch (error) { return ""; }
    return id;
  }
  /** A dashboard path or an https link, and nothing a URL parser would read differently: no whitespace,
   *  control character or backslash anywhere (a parser strips tab, CR and LF, so "/\t/host" is "//host"). */
  function target(value) {
    var t = String(value || "").trim();
    return t.length <= 2000 && (/^\/(?![/\\])[^\u0000-\u0020\u007f\\]*$/.test(t) || /^https:\/\/[^\u0000-\u0020\u007f\\]+$/.test(t)) ? t : "";
  }
  /** A place in this document, as the browser would go there: a fold around it opens, and the page around the frame scrolls along. */
  function place(name) {
    try { name = decodeURIComponent(name); } catch (error) { /* as it is written */ }
    var to = byId(name) || byName(name)[0] || (/^(top)?$/i.test(name) ? root : null);
    var scroll = Element.prototype.scrollIntoView;
    if (!(to instanceof Element) || !scroll) return;
    var show = function () { scroll.call(to); };
    var opened = false;
    for (var fold = to; fold instanceof Element; fold = parentOf.call(fold)) if (fold instanceof HTMLDetailsElement && !fold.open) opened = fold.open = true;
    show();
    if (!opened) return;
    // The host makes the frame taller only after the fold opened: until then the place may be out of reach.
    var again = function () { window.removeEventListener("resize", again); show(); };
    window.addEventListener("resize", again);
    setTimeout(function () { window.removeEventListener("resize", again); }, 1000);
  }
  /** A press on a link. The host knows its own full address (http://localhost:...), and says so when it follows none: href is "" for an unsafe one. */
  function navigate(value) {
    var t = String(value || "").trim();
    if (t.charAt(0) === "#") place(t.slice(1));
    else if (t && !(isApp && /^javascript:/i.test(t))) post("navigate", { href: target(t) || (t.length <= 2000 && /^http:\/\/[^\u0000-\u0020\u007f\\]+$/.test(t) ? t : "") });
  }
  // The host's port: accepted once, only from the parent window.
  window.addEventListener("message", function (event) {
    var m = event.data;
    if (channel || event.source !== window.parent || !m || m.dodd !== VERSION || m.type !== "port" || !event.ports || !event.ports[0]) return;
    channel = event.ports[0];
    channel.onmessage = function (e) { onReply(e.data); };
    unfold(m); // before anything is said over the port, so that no height of the closed folds is the last one
    try { channel.postMessage({ dodd: VERSION, id: uid("k"), type: "hello", nonce: NONCE }); } catch (error) { /* a closed host */ }
    var waiting = queue;
    queue = [];
    waiting.forEach(function (message) { try { channel.postMessage(message); } catch (error) { /* a closed host */ } });
  });
  function onReply(m) {
    if (!m || m.dodd !== VERSION || m.type !== "reply" || typeof m.id !== "string") return;
    var wait = pending.get(m.id);
    if (!wait) return;
    pending.delete(m.id);
    clearTimeout(wait.timer);
    if (m.ok) wait.resolve(m.result);
    else {
      var error = new Error(String(m.error || "refused"));
      error.code = typeof m.code === "string" ? m.code : "refused";
      wait.reject(error);
    }
  }
  function refuse(reject, code) { reject(Object.assign(new Error(code), { code: code })); }
  function action(name, input) {
    return new Promise(function (resolve, reject) {
      var body;
      try {
        // What is sent is the JSON form of the input, so a function, a cycle or a BigInt is refused here, at once.
        body = { action: String(name), input: input === undefined ? null : JSON.parse(JSON.stringify(input)) };
        if (new TextEncoder().encode(JSON.stringify(body)).length > MAX_MESSAGE) return refuse(reject, "too-large");
      } catch (error) { return refuse(reject, "unsendable"); }
      var id = post("action", body);
      if (!id) return refuse(reject, "no-host");
      var timer = setTimeout(function () {
        pending.delete(id);
        reject(Object.assign(new Error("timeout"), { code: "timeout" }));
      }, ACTION_WAIT_MS);
      pending.set(id, { resolve: resolve, reject: reject, timer: timer });
    });
  }
  var api = { version: VERSION };
  if (root.getAttribute("data-dodd-mode") === "app") api.action = action;
  window.dodd = Object.freeze(api);

  /* ---- Elements ---- */
  var builders = {};
  var built = new WeakSet();
  function ensure(node) {
    if (built.has(node)) return;
    built.add(node);
    builders[node.localName](node);
  }
  function define(name, build, observed) {
    builders[name] = build;
    customElements.define(name, class extends HTMLElement {
      static get observedAttributes() { return observed || []; }
      connectedCallback() { if (ofDocument("readyState") !== "loading") ensure(this); }
      attributeChangedCallback() { if (built.has(this)) build(this); }
    });
  }

  var started = false;
  define("dodd-header", function (el) {
    // Built again for an attribute that a script sets later: the lede stays the element it is, with its links, and a text beside it joins it.
    var lede = h("p", "dk-lede"), text = "";
    Array.prototype.forEach.call(el.childNodes, function (node) {
      if (node.nodeType === 1 && node.classList.contains("dk-lede")) lede = node;
      else if (/^[13]$/.test(node.nodeType) && !(node.nodeType === 1 && /^dk-(eyebrow|header-row)$/.test(node.className))) text += node.textContent;
    });
    if (text.trim()) lede.appendChild(document.createTextNode(lede.firstChild ? text : text.trim()));
    if (started) linkify(lede);
    el.textContent = "";
    if (attr(el, "eyebrow")) el.appendChild(h("p", "dk-eyebrow", attr(el, "eyebrow")));
    var row = el.appendChild(h("div", "dk-header-row"));
    row.appendChild(h("h1", "dk-title", attr(el, "title") || ofDocument("title")));
    if (tone(attr(el, "status"))) row.appendChild(pill(attr(el, "status"), attr(el, "status-label")));
    if (lede.textContent.trim()) el.appendChild(lede);
  }, ["title", "eyebrow", "status", "status-label"]);

  define("dodd-stats", function (el) {
    var tiles = Array.prototype.slice.call(el.children);
    el.textContent = "";
    var list = el.appendChild(h("dl", "dk-stats"));
    tiles.forEach(function (tile) {
      var box = list.appendChild(h("div", "dk-stat"));
      if (tone(attr(tile, "data-tone"))) box.setAttribute("data-tone", attr(tile, "data-tone"));
      box.appendChild(h("dt", "dk-stat-label", attr(tile, "data-label")));
      var value = attr(tile, "data-value");
      box.appendChild(h("dd", value.length > 9 ? "dk-stat-value dk-long" : "dk-stat-value", value));
      if (attr(tile, "data-note")) box.appendChild(h("dd", "dk-stat-note", attr(tile, "data-note")));
    });
  });

  define("dodd-progress", function (el) {
    var max = Math.max(number(attr(el, "max"), 100), 1);
    var given = number(attr(el, "value"), null), known = given !== null;
    var value = Math.min(Math.max(given || 0, 0), max);
    var label = attr(el, "label") || "Progress";
    el.textContent = "";
    if (tone(attr(el, "tone"))) el.setAttribute("data-tone", attr(el, "tone"));
    var head = el.appendChild(h("div", "dk-progress-head"));
    head.appendChild(h("span", "dk-progress-label", label));
    head.appendChild(h("span", "dk-progress-count", known ? value + " of " + max : "Not known"));
    var bar = el.appendChild(h("div", "dk-bar"));
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", label);
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", String(max));
    if (known) bar.setAttribute("aria-valuenow", String(value));
    bar.appendChild(h("div", "dk-bar-fill")).style.setProperty("--dk-pct", (value / max) * 100 + "%");
  });

  var NUMBER = /^[-+]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?%?$/, DATE = /^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[-+]\d{2}:?\d{2})?)?$/, VERSION_NO = /^v?\d+(\.\d+)+$/;
  /** A whole-cell number, an ISO date or a dotted version compares as such; anything else naturally as text. */
  function compare(x, y) {
    if (NUMBER.test(x) && NUMBER.test(y)) return parseFloat(x.replace(/,/g, "")) - parseFloat(y.replace(/,/g, ""));
    if (DATE.test(x) && DATE.test(y)) { var dx = Date.parse(x.replace(" ", "T")), dy = Date.parse(y.replace(" ", "T")); if (isFinite(dx) && isFinite(dy)) return dx - dy; }
    if (VERSION_NO.test(x) && VERSION_NO.test(y)) {
      var ax = x.replace(/^v/, "").split("."), ay = y.replace(/^v/, "").split(".");
      for (var i = 0; i < Math.max(ax.length, ay.length); i += 1) { var d = (+ax[i] || 0) - (+ay[i] || 0); if (d) return d; }
      return 0;
    }
    return x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
  }
  function cellText(row, index) {
    var cell = row.cells[index];
    return cell ? cell.textContent.trim() : "";
  }
  var reached = new WeakSet(), judged = new WeakMap();
  /**
   * A plain table wider than the element it stands in is marked, and the styles make it a box that scrolls. One in a box that scrolls
   * already is left in it. It is judged again only for another width or other cells: what a report itself makes wider than the
   * frame would else change back and forth with every height that is told to the host.
   */
  function fit(table) {
    var room = table.parentElement;
    if (!room || !room.clientWidth) return;
    var style = window.getComputedStyle(room);
    if (/auto|scroll/.test(style.overflowX)) return;
    var width = room.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
    var key = width + " " + table.getElementsByTagName("td").length;
    if (judged.get(table) === key) return;
    judged.set(table, key);
    var content = table.hasAttribute("data-dk-wide") ? table.scrollWidth : table.offsetWidth;
    table.toggleAttribute("data-dk-wide", content > width + 1);
  }
  /** A plain table or `pre` that scrolls sideways takes the focus, so that the keys can move it. */
  function reach() {
    Array.prototype.forEach.call(all("pre, table"), function (box) {
      if (box.closest(".dk-table-wrap")) return;
      if (box.nodeName === "TABLE") fit(box);
      var scrolls = box.scrollWidth > box.clientWidth + 1 && /auto|scroll/.test(window.getComputedStyle(box).overflowX);
      if (scrolls && !box.hasAttribute("tabindex")) { box.setAttribute("tabindex", "0"); reached.add(box); }
      else if (!scrolls && reached.delete(box)) box.removeAttribute("tabindex");
    });
  }
  function mark(th, name) {
    var button = th.querySelector(".dk-sort");
    if (button) button.replaceChild(drawing(name), button.lastChild);
  }
  define("dodd-table", function (el) {
    var table = el.querySelector("table");
    if (!table || !table.tBodies.length) return;
    var wrap = h("div", "dk-table-wrap");
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", attr(el, "label") || "Table");
    wrap.tabIndex = 0;
    Node.prototype.insertBefore.call(parentOf.call(table), wrap, table);
    wrap.appendChild(table);
    var body = table.tBodies[0];
    if (el.hasAttribute("filter")) {
      var bar = h("div", "dk-table-tools");
      var input = bar.appendChild(h("input", "dk-input"));
      input.type = "search";
      input.setAttribute("aria-label", attr(el, "filter") || "Filter rows");
      input.placeholder = attr(el, "filter") || "Filter rows";
      var count = bar.appendChild(h("span", "dk-table-count"));
      count.setAttribute("aria-live", "polite");
      var apply = function () {
        var q = input.value.trim().toLowerCase();
        var rows = Array.prototype.slice.call(body.rows);
        var shown = 0;
        rows.forEach(function (row) {
          row.hidden = q !== "" && row.textContent.toLowerCase().indexOf(q) < 0;
          if (!row.hidden) shown += 1;
        });
        count.textContent = q ? shown + " of " + rows.length + " rows" : "";
      };
      input.addEventListener("input", apply);
      el.insertBefore(bar, wrap);
    }
    if (el.hasAttribute("sortable") && table.tHead && table.tHead.rows.length) {
      var heads = Array.prototype.slice.call(table.tHead.rows[0].cells);
      heads.forEach(function (th, index) {
        var button = h("button", "dk-sort", th.textContent.trim());
        button.type = "button";
        button.appendChild(drawing("unsorted"));
        th.textContent = "";
        th.appendChild(button);
        button.addEventListener("click", function () {
          var next = th.getAttribute("aria-sort") === "ascending" ? "descending" : "ascending";
          heads.forEach(function (other) { other.removeAttribute("aria-sort"); mark(other, "unsorted"); });
          th.setAttribute("aria-sort", next);
          mark(th, next);
          var sign = next === "ascending" ? 1 : -1;
          var rows = Array.prototype.slice.call(body.rows);
          rows.sort(function (a, b) {
            var x = cellText(a, index), y = cellText(b, index);
            return sign * compare(x, y);
          });
          rows.forEach(function (row) { body.appendChild(row); });
        });
      });
    }
  });

  define("dodd-tabs", function (el) {
    var panels = Array.prototype.slice.call(el.children).filter(function (c) { return fits.call(c, "[data-tab]"); });
    if (!panels.length) return;
    var list = h("div", "dk-tablist");
    list.setAttribute("role", "tablist");
    var buttons = panels.map(function (panel) {
      var id = uid("dk-tab");
      var button = h("button", "dk-tab", attr(panel, "data-tab"));
      button.type = "button";
      button.id = id;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-controls", id + "-panel");
      set.call(panel, "id", id + "-panel");
      set.call(panel, "role", "tabpanel");
      set.call(panel, "aria-labelledby", id);
      set.call(panel, "tabindex", "0");
      list.appendChild(button);
      return button;
    });
    function select(index, focus) {
      buttons.forEach(function (button, i) {
        button.setAttribute("aria-selected", i === index ? "true" : "false");
        button.tabIndex = i === index ? 0 : -1;
        Element.prototype.toggleAttribute.call(panels[i], "hidden", i !== index);
      });
      if (focus) buttons[index].focus();
      reach();
    }
    buttons.forEach(function (button, i) { button.addEventListener("click", function () { select(i, false); }); });
    list.addEventListener("keydown", function (event) {
      var at = buttons.indexOf(ofDocument("activeElement"));
      var key = event.key;
      var next = key === "ArrowRight" ? (at + 1) % buttons.length
        : key === "ArrowLeft" ? (at - 1 + buttons.length) % buttons.length
        : key === "Home" ? 0 : key === "End" ? buttons.length - 1 : -1;
      if (at < 0 || next < 0) return;
      event.preventDefault();
      select(next, true);
    });
    el.insertBefore(list, el.firstChild);
    var wanted = attr(el, "selected");
    select(Math.max(0, panels.findIndex(function (p) { return attr(p, "data-tab") === wanted; })), false);
  });

  var STEP_WORD = { done: "Done", current: "In progress", todo: "To do" };
  var STEP_SIGN = { done: "done", current: "running", todo: "todo" };
  define("dodd-steps", function (el) {
    var steps = Array.prototype.slice.call(el.children);
    var list = h("ol", "dk-steps");
    steps.forEach(function (step) {
      var state = Object.prototype.hasOwnProperty.call(STEP_WORD, attr(step, "data-state")) ? attr(step, "data-state") : "todo";
      var item = list.appendChild(h("li", "dk-step"));
      item.setAttribute("data-state", state);
      var said = item.appendChild(h("span", "dk-step-state"));
      said.appendChild(sign(STEP_SIGN[state]));
      said.appendChild(textNode(STEP_WORD[state]));
      var text = item.appendChild(h("div", "dk-step-body"));
      while (childrenOf.call(step)[0]) text.appendChild(childrenOf.call(step)[0]);
    });
    el.textContent = "";
    el.appendChild(list);
  });

  define("dodd-callout", function (el) {
    var kind = tone(attr(el, "tone")) || "info";
    var heading = attr(el, "title");
    var body = h("div", "dk-callout-body");
    while (el.firstChild) body.appendChild(el.firstChild);
    el.setAttribute("role", "note");
    el.setAttribute("data-tone", kind);
    el.appendChild(sign(kind === "warn" ? "warning" : TONES[kind]));
    var text = el.appendChild(h("div", "dk-callout-text"));
    text.appendChild(h("span", "dk-spoken", SPOKEN[kind]));
    if (heading) text.appendChild(h("p", "dk-callout-title", heading));
    text.appendChild(body);
  });

  define("dodd-cols", function (el) { el.setAttribute("role", "group"); });

  var WIDGET_STATE = { loading: "Loading", invalid: "Invalid value", revoked: "Access revoked" };
  define("dodd-widget", function (el) {
    var state = Object.prototype.hasOwnProperty.call(WIDGET_STATE, attr(el, "state")) ? attr(el, "state") : "ok";
    el.textContent = "";
    el.setAttribute("data-state", state);
    el.appendChild(h("p", "dk-widget-label", attr(el, "label") || "Widget"));
    if (state !== "ok") {
      el.appendChild(pill(state === "loading" ? "muted" : "warn", WIDGET_STATE[state]));
      return;
    }
    var value = el.appendChild(h("p", "dk-widget-value", attr(el, "value") || "—"));
    if (attr(el, "unit")) value.appendChild(h("span", "dk-widget-unit", " " + attr(el, "unit")));
    if (tone(attr(el, "status"))) el.appendChild(pill(attr(el, "status"), attr(el, "status-label")));
    if (attr(el, "updated")) el.appendChild(h("p", "dk-widget-updated", "Updated " + attr(el, "updated")));
  }, ["label", "value", "unit", "status", "status-label", "updated", "state"]);

  /* ---- Links ---- */
  var SKIP = /^(A|BUTTON|CODE|PRE|SCRIPT|STYLE|TEXTAREA|INPUT|SELECT)$/;
  function linkify(scope) {
    var walker = walk(scope, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        for (var p = parentOf.call(node); p && p !== scope; p = parentOf.call(p)) if (SKIP.test(nameOf.call(p))) return NodeFilter.FILTER_REJECT;
        return node.nodeValue.indexOf("[[") >= 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    var found = [];
    while (walker.nextNode()) found.push(walker.currentNode);
    found.forEach(function (node) {
      var parts = node.nodeValue.split(/\[\[([^\]\n]{1,2000})\]\]/);
      if (parts.length < 3) return;
      var frag = fragment();
      parts.forEach(function (part, i) {
        if (i % 2 === 0) return part && frag.appendChild(textNode(part));
        var cut = part.indexOf("|");
        var to = target(cut < 0 ? part : part.slice(0, cut));
        if (!to) return frag.appendChild(textNode("[[" + part + "]]"));
        var link = h("a", "dk-link", cut < 0 ? to : part.slice(cut + 1).trim() || to);
        link.setAttribute("href", "#");
        link.setAttribute("data-dodd-link", to);
        frag.appendChild(link);
      });
      Node.prototype.replaceChild.call(parentOf.call(node), frag, node);
    });
  }
  // A link is opened by the host, never by the browser: a press that asks it for another tab, a window or a file does nothing. Every press, because a
  // link in a closed shadow root can't be seen from here, also not around a box to tick. On the window and with the browser's own functions,
  // taken before any script of an app runs.
  var apply = Reflect.apply, hold = Event.prototype.preventDefault;
  var own = function (name) { return Object.getOwnPropertyDescriptor(MouseEvent.prototype, name).get; };
  var ctrl = own("ctrlKey"), meta = own("metaKey"), shift = own("shiftKey"), alt = own("altKey");
  window.addEventListener("auxclick", function (event) { apply(hold, event, []); }, true); // the menu of the right button is an event of its own
  window.addEventListener("click", function (event) {
    try {
      if (!apply(ctrl, event, []) && !apply(meta, event, []) && !apply(shift, event, []) && !apply(alt, event, [])) return;
    } catch (error) { /* made by a script: it has no keys */ }
    apply(hold, event, []);
  }, true);
  // Capture phase, so a page handler cannot get in first. A link is never followed by the frame itself:
  // a place in the document is scrolled to, the rest becomes a navigate message for the host to decide on.
  on("click", function (event) {
    var from = event.target instanceof Element ? event.target : null;
    var link = from && closest.call(from, "[data-dodd-link]");
    var anchor = from && closest.call(from, "a, area");
    if (!link && !anchor) return;
    if (isApp && !link && /^\s*#/.test(anchor.getAttribute("href") || "")) return; // below, after the app's own handlers
    event.preventDefault();
    if (link) navigate(attr(link, "data-dodd-link"));
    else navigate(anchor.getAttribute("href") || anchor.getAttributeNS("http://www.w3.org/1999/xlink", "href"));
  }, true);
  // An app may use such a link as a button: then it cancels the press, and nothing scrolls.
  if (isApp) window.addEventListener("click", function (event) {
    var anchor = event.target instanceof Element && closest.call(event.target, "a, area");
    if (event.defaultPrevented || !anchor) return;
    event.preventDefault(); // also when a handler gave it another address meanwhile
    navigate(anchor.getAttribute("href"));
  });
  on("keydown", function (event) {
    var link = event.target instanceof Element ? closest.call(event.target, "[data-dodd-link]") : null;
    if (link && event.key === "Enter" && !/^(A|BUTTON)$/.test(nameOf.call(link))) navigate(attr(link, "data-dodd-link"));
  });

  /* ---- Folds: what the reader opened or closed in a report, for the frame that comes after this one ---- */
  var MOST_FOLDS = 200;
  var folds = []; // every fold of the report: { node, key, n, of, open: as the report has it }
  var allFolds = ""; // stands for how many there are, and which, in their order
  var saidFolds = "[]";
  /** 16 hex digits that stand for the words: the host compares folds and gets none of the report's text. */
  function hash(words) {
    var a = 0x811c9dc5, b = 0x050c5d1f;
    for (var i = 0; i < words.length; i++) {
      a = Math.imul(a ^ words.charCodeAt(i), 0x01000193);
      b = Math.imul(b ^ words.charCodeAt(i), 0x01000197);
    }
    return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
  }
  /**
   * What a thing that names folds says, as a hash, read once: a heading that is never closed holds the whole report, and it names every
   * fold under it. `text`: its own words where those aren't all that is in it.
   */
  var read = new Map(); // by the way of reading, then by what was read
  function words(node, text) {
    if (!node) return "";
    var known = read.get(text) || read.set(text, new Map()).get(text), said = known.get(node);
    if (said === undefined) known.set(node, said = hash((text ? text(node) : textOf.call(node)).replace(/\s+/g, " ").trim()));
    return said;
  }
  /** A heading takes the place of those before it that are of its level or under it: what is left is the path to here. */
  function under(path, next) {
    while (path.length && path[path.length - 1].level >= next.level) path.pop();
    path.push(next);
    return path;
  }
  /** The nearest element over it that fits. */
  function above(node, selector) {
    for (var at = parentOf.call(node); at instanceof Element; at = parentOf.call(at)) if (fits.call(at, selector)) return at;
    return null;
  }
  /** What else names the thing a fold stands in, where that is no heading: a row, a table, an item of a list, a box with a title. */
  var NAMED = "tr, table, li, [title], [label], [data-label], [aria-label]";
  function ofItsOwn(child) { return child instanceof Element ? !fits.call(child, "details, ul, ol, table") && !find.call(child, "details") : child instanceof Text; }
  function inItem(item) { return Array.prototype.filter.call(childrenOf.call(item), ofItsOwn).map(function (child) { return textOf.call(child); }).join(" "); }
  function titled(box) { return attr(box, "title") || attr(box, "label") || attr(box, "data-label") || attr(box, "aria-label"); }
  function tabName(panel) { return attr(panel, "data-tab"); }
  function names(node) {
    var said = [];
    for (var at = above(node, NAMED); at; at = above(at, NAMED)) {
      // One of HTML: a "tr" in a drawing has no cells.
      if (at instanceof HTMLTableRowElement) said.push(words(Array.prototype.find.call(at.cells, function (cell) { return !cell.contains(node); })));
      else if (at instanceof HTMLTableElement) said.push(words(at.caption));
      else said.push(words(at, at instanceof HTMLLIElement ? inItem : titled));
    }
    return said;
  }
  /**
   * A fold is known by what a reader knows it by: the headings over it, its tab, its own title and those of the folds around it, its id, and
   * what names the row or box it stands in. `n` of `of`: which one it is among those that are known by the same.
   */
  function readFolds() {
    // The path of headings so far in each fold, and outside all of them (null): one in another fold is not over this one.
    var headings = new Map(), counts = new Map();
    function around(node) { return above(node, "details"); }
    // The one heading of the first level is the report's title: it is over no part of it, and often changes with each version.
    var tops = all("h1"), title = tops.length === 1 ? tops[0] : null;
    Array.prototype.forEach.call(all("h1, h2, h3, h4, h5, h6, details"), function (node, at) {
      if (node === title) return;
      if (node.localName !== "details") return void headings.set(around(node), under(headings.get(around(node)) || [], { at: at, level: Number(node.localName.charAt(1)), node: node }));
      var over = headings.get(null) || [], chain = [words(node.querySelector(":scope > summary"))];
      for (var fold = around(node); fold; fold = around(fold)) {
        over = over.concat(headings.get(fold) || []);
        chain.push(words(fold.querySelector(":scope > summary")));
      }
      var path = over.slice().sort(function (a, b) { return a.at - b.at; }).reduce(function (path, next) { return under(path, next); }, []);
      var tab = node.closest("[data-tab]");
      var key = hash(JSON.stringify([path.map(function (heading) { return words(heading.node); }), words(tab, tabName), node.id, chain, names(node)]));
      var n = counts.get(key) || 0;
      counts.set(key, n + 1);
      folds.push({ node: node, key: key, n: n, of: 0, open: node.open });
    });
    read.clear();
    folds.forEach(function (fold) { fold.of = counts.get(fold.key); });
    allFolds = hash(JSON.stringify(folds.map(function (fold) { return fold.key; })));
  }
  /** Those that are not as the report has them; said when that changes. */
  function sayFolds() {
    var changed = folds.filter(function (fold) { return fold.node.open !== fold.open; }).slice(0, MOST_FOLDS)
      .map(function (fold) { return [fold.key, fold.n, fold.of, fold.node.open ? 1 : 0]; });
    var now = JSON.stringify(changed);
    if (now === saidFolds) return;
    saidFolds = now;
    post("folds", { all: allFolds, folds: changed });
  }
  /**
   * What the reader left in the frame before. In the same words (`same`), with the same folds in them, a fold is where it was. In others
   * only one that is alone under its key, then and now, is taken for the same one; every other fold stays as the report has it.
   */
  function unfold(m) {
    if (!Array.isArray(m.folds)) return;
    var same = m.same === true && m.all === allFolds;
    m.folds.forEach(function (left) {
      if (!Array.isArray(left)) return;
      folds.forEach(function (fold) {
        if (fold.key === left[0] && fold.n === left[1] && fold.of === left[2] && (same || fold.of === 1)) fold.node.open = left[3] === 1;
      });
    });
  }

  /* ---- How tall it is: watchHeight, from height.js ---- */
  /** A report is as tall as what is in it up to here; on a phone a long one is several times as tall as on a wide screen. */
  var TALLEST = 100000;
  /* @height.js */

  /* ---- Start ---- */
  function start() {
    Object.keys(builders).forEach(function (name) {
      Array.prototype.forEach.call(all(name), ensure);
    });
    linkify(ofDocument("body"));
    started = true;
    reach();
    window.addEventListener("resize", reach);
    on("toggle", reach, true); // a table in a fold has a width only once the fold is open
    if (!isApp) {
      try { readFolds(); } catch (error) { folds = []; } // no memory of the folds is better than no report
      on("toggle", sayFolds, true);
    }
    Array.prototype.forEach.call(all("[data-dodd-link]"), function (node) {
      if (!/^(A|BUTTON)$/.test(nameOf.call(node))) { set.call(node, "tabindex", "0"); set.call(node, "role", "link"); }
    });
    post("ready");
    if (root.getAttribute("data-dodd-mode") === "app") return void post("resize", { height: window.innerHeight, fills: true });
    // The document as the browser has it: no name in the report stands for a property of it.
    var plain = new Proxy(document, { get: function (_, key) { var value = Reflect.get(D, key, document); return typeof value === "function" ? value.bind(document) : value; } });
    watchHeight(window, plain, function (height, fills) { post("resize", fills ? { height: height, fills: true } : { height: height }); }, TALLEST);
  }
  if (ofDocument("readyState") === "loading") on("DOMContentLoaded", start);
  else start();
})();
