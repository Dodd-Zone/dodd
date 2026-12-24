/* Dodd View Kit (v0.52, G4a). One plain file, no build step, inlined by the host into a
 * sandboxed project document (docs/project-hub.md). It reads only the document it is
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
 *   dodd-widget   label, value, unit, status, updated, state="ok|loading|invalid|revoked"
 * Links: [[/tasks?task=T-1|label]] in text and data-dodd-link="/missions" become `navigate`
 * messages; the host decides whether it follows them.
 * Bridge out: ready, resize, navigate (reports and apps) and, in an app document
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
  var TONES = { ok: "✓", warn: "!", danger: "✕", info: "i", muted: "○" };
  var root = document.documentElement;
  var counter = 0;
  var pending = new Map();
  var NONCE = (/^#n=([A-Za-z0-9_-]{16,64})$/.exec(String(location.hash)) || [])[1] || "";
  var channel = null; // the host's MessagePort, after `ready`
  var queue = []; // what was posted before the port arrived

  function h(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  }
  function attr(node, name) { return (node.getAttribute(name) || "").trim(); }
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
    node.appendChild(h("span", "dk-glyph", TONES[t])).setAttribute("aria-hidden", "true");
    node.appendChild(document.createTextNode(" " + (word || t)));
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
  function navigate(value) {
    var t = target(value);
    if (t) post("navigate", { href: t });
  }
  // The host's port: accepted once, only from the parent window.
  window.addEventListener("message", function (event) {
    var m = event.data;
    if (channel || event.source !== window.parent || !m || m.dodd !== VERSION || m.type !== "port" || !event.ports || !event.ports[0]) return;
    channel = event.ports[0];
    channel.onmessage = function (e) { onReply(e.data); };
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
      connectedCallback() { if (document.readyState !== "loading") ensure(this); }
      attributeChangedCallback() { if (built.has(this)) build(this); }
    });
  }

  define("dodd-header", function (el) {
    var lede = el.textContent.trim();
    el.textContent = "";
    if (attr(el, "eyebrow")) el.appendChild(h("p", "dk-eyebrow", attr(el, "eyebrow")));
    var row = el.appendChild(h("div", "dk-header-row"));
    row.appendChild(h("h1", "dk-title", attr(el, "title") || document.title));
    if (tone(attr(el, "status"))) row.appendChild(pill(attr(el, "status"), attr(el, "status-label")));
    if (lede) el.appendChild(h("p", "dk-lede", lede));
  });

  define("dodd-stats", function (el) {
    var tiles = Array.prototype.slice.call(el.children);
    el.textContent = "";
    var list = el.appendChild(h("dl", "dk-stats"));
    tiles.forEach(function (tile) {
      var box = list.appendChild(h("div", "dk-stat"));
      if (tone(attr(tile, "data-tone"))) box.setAttribute("data-tone", attr(tile, "data-tone"));
      box.appendChild(h("dt", "dk-stat-label", attr(tile, "data-label")));
      box.appendChild(h("dd", "dk-stat-value", attr(tile, "data-value")));
      if (attr(tile, "data-note")) box.appendChild(h("dd", "dk-stat-note", attr(tile, "data-note")));
    });
  });

  define("dodd-progress", function (el) {
    var max = Math.max(number(attr(el, "max"), 100), 1);
    var value = Math.min(Math.max(number(attr(el, "value"), 0), 0), max);
    var label = attr(el, "label") || "Progress";
    el.textContent = "";
    if (tone(attr(el, "tone"))) el.setAttribute("data-tone", attr(el, "tone"));
    var head = el.appendChild(h("div", "dk-progress-head"));
    head.appendChild(h("span", "dk-progress-label", label));
    head.appendChild(h("span", "dk-progress-count", value + " of " + max));
    var bar = el.appendChild(h("div", "dk-bar"));
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", label);
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", String(max));
    bar.setAttribute("aria-valuenow", String(value));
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
  define("dodd-table", function (el) {
    var table = el.querySelector("table");
    if (!table || !table.tBodies.length) return;
    var wrap = h("div", "dk-table-wrap");
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", attr(el, "label") || "Table");
    wrap.tabIndex = 0;
    table.parentNode.insertBefore(wrap, table);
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
        th.textContent = "";
        th.appendChild(button);
        button.addEventListener("click", function () {
          var next = th.getAttribute("aria-sort") === "ascending" ? "descending" : "ascending";
          heads.forEach(function (other) { other.removeAttribute("aria-sort"); });
          th.setAttribute("aria-sort", next);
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
    var panels = Array.prototype.slice.call(el.children).filter(function (c) { return c.hasAttribute("data-tab"); });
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
      panel.id = id + "-panel";
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", id);
      panel.tabIndex = 0;
      list.appendChild(button);
      return button;
    });
    function select(index, focus) {
      buttons.forEach(function (button, i) {
        button.setAttribute("aria-selected", i === index ? "true" : "false");
        button.tabIndex = i === index ? 0 : -1;
        panels[i].hidden = i !== index;
      });
      if (focus) buttons[index].focus();
    }
    buttons.forEach(function (button, i) { button.addEventListener("click", function () { select(i, false); }); });
    list.addEventListener("keydown", function (event) {
      var at = buttons.indexOf(document.activeElement);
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
  define("dodd-steps", function (el) {
    var steps = Array.prototype.slice.call(el.children);
    var list = h("ol", "dk-steps");
    steps.forEach(function (step) {
      var state = Object.prototype.hasOwnProperty.call(STEP_WORD, attr(step, "data-state")) ? attr(step, "data-state") : "todo";
      var item = list.appendChild(h("li", "dk-step"));
      item.setAttribute("data-state", state);
      item.appendChild(h("span", "dk-step-state", STEP_WORD[state]));
      var text = item.appendChild(h("div", "dk-step-body"));
      while (step.firstChild) text.appendChild(step.firstChild);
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
    el.appendChild(h("span", "dk-glyph", TONES[kind])).setAttribute("aria-hidden", "true");
    var text = el.appendChild(h("div", "dk-callout-text"));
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
    if (tone(attr(el, "status"))) el.appendChild(pill(attr(el, "status")));
    if (attr(el, "updated")) el.appendChild(h("p", "dk-widget-updated", "Updated " + attr(el, "updated")));
  }, ["label", "value", "unit", "status", "updated", "state"]);

  /* ---- Links ---- */
  var SKIP = /^(A|BUTTON|CODE|PRE|SCRIPT|STYLE|TEXTAREA|INPUT|SELECT)$/;
  function linkify(scope) {
    var walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        for (var p = node.parentNode; p && p !== scope; p = p.parentNode) if (SKIP.test(p.nodeName)) return NodeFilter.FILTER_REJECT;
        return node.nodeValue.indexOf("[[") >= 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    var found = [];
    while (walker.nextNode()) found.push(walker.currentNode);
    found.forEach(function (node) {
      var parts = node.nodeValue.split(/\[\[([^\]\n]{1,2000})\]\]/);
      if (parts.length < 3) return;
      var frag = document.createDocumentFragment();
      parts.forEach(function (part, i) {
        if (i % 2 === 0) return part && frag.appendChild(document.createTextNode(part));
        var cut = part.indexOf("|");
        var to = target(cut < 0 ? part : part.slice(0, cut));
        if (!to) return frag.appendChild(document.createTextNode("[[" + part + "]]"));
        var link = h("a", "dk-link", cut < 0 ? to : part.slice(cut + 1).trim() || to);
        link.setAttribute("href", "#");
        link.setAttribute("data-dodd-link", to);
        frag.appendChild(link);
      });
      node.parentNode.replaceChild(frag, node);
    });
  }
  // Capture phase, so a page handler cannot get in first. A link is never followed by the frame itself:
  // a safe target becomes a navigate message for the host to decide on, anything else is dropped.
  document.addEventListener("click", function (event) {
    var from = event.target instanceof Element ? event.target : null;
    var link = from && from.closest("[data-dodd-link]");
    var anchor = from && from.closest("a, area");
    if (!link && !anchor) return;
    event.preventDefault();
    if (link) navigate(link.getAttribute("data-dodd-link"));
    else navigate(anchor.getAttribute("href") || anchor.getAttributeNS("http://www.w3.org/1999/xlink", "href"));
  }, true);
  document.addEventListener("keydown", function (event) {
    var link = event.target instanceof Element ? event.target.closest("[data-dodd-link]") : null;
    if (link && event.key === "Enter" && !/^(A|BUTTON)$/.test(link.nodeName)) navigate(link.getAttribute("data-dodd-link"));
  });

  /* ---- How tall it is ---- */
  // The page gives the frame each height that is said here. It starts with the height of the browser's window, and `fills` asks for that again.
  // A document can take its height from its frame (100vh), so an answer can change what was measured. Therefore:
  // - what changes by itself is said at once, by the difference, so an answer is never answered;
  // - the rest is done in steps, from a document that rests. When more than SHARE of a step comes back as height, it follows its frame:
  //   the step is taken back, and what is too much scrolls inside. After a change there are at most STEPS of them.
  var SHARE = 0.4, STEPS = 8, REST = 150, NODES = 2000;
  var view = 0, width = 0, height = 0, windowHeight = 0, said = "fills";
  /** The step that is under way; what stays too much; the height to find again after a step was taken back; how low the content went at rest. */
  var step = null, held = null, back = null, low = null;
  var steps = 0, steppedAt = -Infinity, movedAt = -Infinity, resting = 0;

  /** What is in the document. root.scrollHeight is never lower than the frame, so a short document would keep a tall one. */
  function measure() {
    var most = Math.max(root.getBoundingClientRect().height, document.body.scrollHeight);
    // What is placed against the window itself counts in no box around it.
    var all = document.body.getElementsByTagName("*");
    for (var i = 0; i < all.length && i < NODES; i++) {
      var place = getComputedStyle(all[i]).position, over = all[i].offsetParent;
      if (place !== "fixed" && (place !== "absolute" || (over && over !== document.body))) continue;
      var box = all[i].getBoundingClientRect();
      if (box.height > 1) most = Math.max(most, box.bottom + (place === "fixed" ? 0 : window.scrollY)); // 1px: words for screen readers
    }
    return Math.ceil(most + Math.max(0, window.innerHeight - root.clientHeight)); // with the room of a scrollbar
  }
  /** How low the last text or picture stands. With min-height: 100vh the document stays as tall as its frame when something closes; this doesn't. */
  function lowest() {
    var left = NODES, most = 0, range = document.createRange();
    (function each(parent, end) {
      for (var node = parent.firstChild; node && left > 0; node = node.nextSibling) {
        left--;
        if (node.nodeType === 3 && /\S/.test(node.nodeValue)) {
          range.selectNodeContents(node);
          most = Math.max(most, Math.min(end, range.getBoundingClientRect().bottom));
        } else if (node.nodeType === 1 && (!node.checkVisibility || node.checkVisibility())) {
          var bottom = Math.min(end, node.getBoundingClientRect().bottom);
          if (!node.firstChild) most = Math.max(most, bottom);
          else each(node, getComputedStyle(node).overflowY === "visible" ? end : bottom);
        }
      }
    })(document.body, Infinity);
    return most + window.scrollY;
  }
  function say(to) {
    if (to !== "fills") to = Math.round(to);
    if (to === said) return false;
    said = to;
    post("resize", to === "fills" ? { height: windowHeight, fills: true } : { height: to });
    return true;
  }
  function go(to, down) {
    step = { view: view, height: height, said: said, down: down };
    steppedAt = performance.now();
    if (!say(to)) step = null;
  }
  function wait(again) {
    if (resting && !again) return;
    clearTimeout(resting);
    resting = setTimeout(function () { resting = 0; if (!look()) settle(); }, REST);
  }
  /** Something may have changed: the frame, or what is in it. Says whether it had. */
  function look() {
    var now = measure(), turned = window.innerHeight !== view || window.innerWidth !== width, more = now - height;
    if (!turned && !more) return false;
    if (window.innerWidth !== width) step = held = back = null;
    view = window.innerHeight;
    width = window.innerWidth;
    height = now;
    low = null;
    if (turned) {
      if (said === "fills") windowHeight = view;
      if (step && performance.now() - movedAt > REST) return settle(), true;
    } else {
      movedAt = performance.now();
      steps = 0;
      step = back = null;
      if (held === null) go((said === "fills" ? view : said) + more); // a step too: it can be taken back
    }
    wait(true);
    return true;
  }
  /** Nothing scrolls inside, and at most a pixel is empty. One pixel too low would show a scrollbar. */
  function fits(over) { return over === 0 || over === -1; }
  /** It rests: is its frame right? */
  function settle() {
    if (step && step.view === view && performance.now() - steppedAt < 1000) return wait(true); // the page hasn't answered yet
    var over = height - view, was = step, to = height, before = low;
    step = null;
    if (was && was.view !== view) {
      var share = (height - was.height) / (view - was.view);
      if (was.down && over > 0 && over <= was.height - was.view + 2) held = over;
      else if (!was.down && !fits(over) && share > SHARE) {
        held = was.height - was.view;
        back = was.height;
        return say(was.said);
      } else if (share > 0 && share <= SHARE) to = view + over / (1 - share);
    }
    if (back !== null && Math.abs(height - back) > 2) held = null; // it had only grown by itself meanwhile
    back = null;
    if (view > windowHeight && over > -2) {
      low = lowest();
      if (before !== null && before - low > 1) {
        to = view - (before - low);
        return go(to > windowHeight ? to : "fills", true);
      }
    }
    if (fits(over) || (held !== null && Math.abs(over - held) <= 64)) return;
    held = null;
    if (performance.now() - steppedAt > 1000) steps = 0;
    if (steps++ < STEPS) go(to);
  }
  function watchSize() {
    view = windowHeight = window.innerHeight;
    width = window.innerWidth;
    height = measure();
    if (fits(height - view)) post("resize", { height: view, fills: true });
    else if (height) go(height);
    window.addEventListener("resize", look);
    window.addEventListener("load", look);
    if (typeof ResizeObserver === "function") {
      var sizes = new ResizeObserver(look);
      sizes.observe(root);
      sizes.observe(document.body);
    }
    // What changes no box of those two: something placed, or something in a part with min-height: 100vh.
    var poked = function () { wait(false); };
    new MutationObserver(poked).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    ["change", "toggle", "transitionend"].forEach(function (type) { document.addEventListener(type, poked, true); });
  }

  /* ---- Start ---- */
  function start() {
    Object.keys(builders).forEach(function (name) {
      Array.prototype.forEach.call(document.querySelectorAll(name), ensure);
    });
    linkify(document.body);
    Array.prototype.forEach.call(document.querySelectorAll("[data-dodd-link]"), function (node) {
      if (!/^(A|BUTTON)$/.test(node.nodeName)) { node.tabIndex = 0; node.setAttribute("role", "link"); }
    });
    post("ready");
    watchSize();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
