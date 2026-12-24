/**
 * How tall a document in a frame is: one rule for the reports of projects, where kitAssets() puts this into kit.js and it runs inside the
 * document, and for the pages of packs, where nothing may run in the document and the dashboard asks from outside. Plain, no build step.
 * `window` and `document`: those of the framed document. `say(height, fills)` comes with every new height; `fills`: it uses its window,
 * and nothing is said after that. `most`: taller than this it gets the window's height, too. Gives back what ends it. Pinned by src/kit.selftest.mjs.
 */
export function watchHeight(window, document, say, most) {
  // A name in the document can stand for a property: a field of a form for one of its form ("parentNode"), an image or a form for one of the
  // document ("body"). What is asked of the document and of its nodes is asked through the browser's own functions.
  function get(proto, name) { return Object.getOwnPropertyDescriptor(proto, name).get; }
  var parentOf = get(Node.prototype, "parentNode"), typeOf = get(Node.prototype, "nodeType");
  function ofDocument(name) { return get(Document.prototype, name).call(document); }
  function all(selector) { return Document.prototype.querySelectorAll.call(document, selector); }
  /** A property of an HTML element; what is none, a part of a drawing, has no fields that could stand for it. */
  function own(node, name) {
    var property = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
    if (property && property.get) try { return property.get.call(node); } catch (e) { /* not of HTML */ }
    return node[name];
  }
  var root = ofDocument("documentElement");
  // Two kinds of document, told apart by their styles before the first height:
  // - one that uses its window (usesWindow): the frame has the height of the browser's window, and what is longer scrolls inside;
  // - every other one is as tall as what is in it.
  // It is asked before the first height and again when something changes, and only ever goes from the second kind to the first.
  // What the second kind may still take from its frame is less than SHARE of it, so its height comes to rest.
  // The net, for what the styles don't tell (a padding with var(), a scrollbar that comes and goes, a movement without end): a document is also of
  // the first kind when it still has new heights LONG after the reader or its content did something, or when it is taller than MOST.
  var SHARE = 40, NODES = 2000, LONG = 2000, QUIET = 10000, MOST = most || 20000, fills = false, said = 0;
  /** When something was last done, and how many heights came LONG after it. One or two may: a busy PC, a tab that was hidden. */
  var did = 0, late = 0, lastLate = 0;
  function act() {
    did = performance.now();
    late = 0;
  }

  /** Whether the styles in use here take a height from the window. */
  function usesWindow() {
    var share = 0; // of the window's height, in what is no height itself: a padding of 5vh, a square of 20vmin
    /** Placed in a part of the page, not against the window. */
    function within(node) {
      for (var over = parentOf.call(node); over && typeOf.call(over) === 1; over = parentOf.call(over)) if (getComputedStyle(over).position !== "static") return true;
      return false;
    }
    function takes(style, node, pseudo) {
      var page = node === root || node === ofDocument("body");
      for (var i = 0; i < style.length; i++) {
        var name = style[i], value = style.getPropertyValue(name).replace(/url\(("[^"]*"|[^)]*)\)/g, "");
        var tall = /(height|block-size)$/.test(name) && name !== "line-height", part = /([\d.]+)([dsl]?v|cq)(h|b|min|max)\b/.exec(value);
        if (name === "position" && value === "fixed" && !pseudo) return true; // one that is drawn before or after holds nothing up
        if (part && (tall || /(rows|basis|font-size)$|^--/.test(name))) return true;
        if (part && (share += Number(part[1])) >= SHARE) return true;
        if (tall && page && !/^max/.test(name) && /%|stretch|fill/.test(value)) return true;
        // Placed against the window itself.
        if (node && !pseudo && ((/^(bottom|inset-block-end)$/.test(name) && value !== "auto") || (/^(top|inset-block-start|(min-)?(height|block-size))$/.test(name) && /%/.test(value)))) {
          if (getComputedStyle(node).position === "absolute" && !within(node)) return true;
        }
      }
      return false;
    }
    /** Whether the rule is for the node itself, not only for what is drawn before or after it. */
    function meets(node, selector) { try { return Element.prototype.matches.call(node, selector); } catch (e) { return false; } }
    function applies(media) { return !media || !window.matchMedia || window.matchMedia(media).matches; }
    /** `outer`: the selector of the rule that these stand in. */
    function some(rules, outer) {
      return Array.prototype.some.call(rules, function (rule) {
        if (rule.media) {
          if (/height|aspect-ratio|orientation/.test(rule.media.mediaText) && !/print/.test(rule.media.mediaText)) return true; // the frame's own shape
          if (!applies(rule.media.mediaText)) return false;
        }
        if (rule.type === 12 && window.CSS && !CSS.supports(rule.conditionText)) return false;
        var selector = rule.selectorText ? rule.selectorText.replace(/&/g, outer ? ":is(" + outer + ")" : ":root") : outer;
        if (rule.type === 7) return false; // the steps of a movement, which nothing may use: the net's
        if (rule.cssRules && some(rule.cssRules, selector)) return true;
        if (!rule.style || !selector) return false;
        var whole = selector.replace(/([^\s>+~,(]?)::?(before|after|first-line|first-letter|marker)\b/g, function (_, last) { return last || "*"; }), nodes = [];
        try { nodes = all(whole); } catch (e) { /* not a rule for this document */ }
        return Array.prototype.some.call(nodes, function (node) { return takes(rule.style, node, whole !== selector && !meets(node, selector)); });
      });
    }
    return Array.prototype.some.call(ofDocument("styleSheets"), function (sheet) {
      var rules = [];
      try { rules = sheet.cssRules; } catch (e) { /* one that may not be read */ }
      return !sheet.disabled && applies(sheet.media && sheet.media.mediaText) && some(rules);
    }) || Array.prototype.some.call(all("[style]"), function (node) { return takes(own(node, "style"), node); })
      || Array.prototype.some.call(all("svg[height]"), function (node) { return /[\d.]([dsl]?v|cq)(h|b|min|max)/.test(node.getAttribute("height")); });
  }
  /** What is in the document. root.scrollHeight is never lower than the frame, so a short document would keep a tall one. */
  function measure() {
    var body = ofDocument("body"), most = Math.max(root.getBoundingClientRect().height, body.scrollHeight);
    // What is placed over the page counts in no box around it.
    var nodes = body.getElementsByTagName("*");
    for (var i = 0; i < nodes.length && i < NODES; i++) {
      var over = getComputedStyle(nodes[i]).position === "absolute" ? own(nodes[i], "offsetParent") : false;
      if (over === false || (over && over !== body)) continue;
      var box = Element.prototype.getBoundingClientRect.call(nodes[i]);
      if (box.height > 1) most = Math.max(most, box.bottom + window.scrollY); // 1px: words for screen readers
    }
    return Math.ceil(most + Math.max(0, window.innerHeight - root.clientHeight)); // with the room of a scrollbar
  }
  function look() {
    if (fills) return;
    var tall = measure();
    if (tall === said) return;
    var now = performance.now();
    if (now - did > LONG) { // a movement without end comes again and again; one that is rare starts the count anew
      late = now - lastLate > QUIET ? 1 : late + 1;
      lastLate = now;
    }
    if (late > 2 || tall > MOST) return fill();
    said = tall;
    say(tall, false);
  }
  function fill() {
    fills = true;
    say(window.innerHeight, true);
  }
  /** Its content, or what a rule matches, has changed. */
  function ask() {
    if (fills) return;
    if (usesWindow()) fill();
    else look();
  }
  act();
  ask();
  if (!fills) {
    // The load of a picture never reaches the window: it is heard at the document.
    var loaded = function () { act(); look(); };
    window.addEventListener("load", loaded);
    EventTarget.prototype.addEventListener.call(document, "load", loaded, true);
    ["pointerdown", "keydown", "click", "input", "change", "toggle", "wheel", "focusin", "focusout"].forEach(function (type) { EventTarget.prototype.addEventListener.call(document, type, act, true); });
    // A pointer that moved onto something, or away. When only the page moved under it, nobody did anything.
    var place = "";
    ["pointerover", "pointerout"].forEach(function (type) {
      EventTarget.prototype.addEventListener.call(document, type, function (event) {
        var now = event.screenX + " " + event.screenY;
        if (now !== place) act();
        place = now;
      }, true);
    });
    if (typeof ResizeObserver === "function") {
      var sizes = new ResizeObserver(look);
      sizes.observe(root);
      sizes.observe(ofDocument("body"));
    }
    var soon = 0, later = function () { if (!soon) soon = setTimeout(function () { soon = 0; ask(); }, 50); };
    // Another width, other rules. One that it had just before comes from a scrollbar beside the frame.
    var width = window.innerWidth, before = width;
    window.addEventListener("resize", function () {
      var now = window.innerWidth;
      if (now !== width) {
        if (now !== before) act();
        before = width;
        width = now;
      }
      look();
      later();
    });
    new MutationObserver(function (changes) {
      if (changes.some(function (change) { return change.type !== "attributes"; })) act();
      later();
    }).observe(ofDocument("body"), { subtree: true, childList: true, attributes: true, characterData: true });
    ["change", "toggle", "transitionend"].forEach(function (type) { EventTarget.prototype.addEventListener.call(document, type, later, true); });
  }
  return function () { fills = true; };
}
