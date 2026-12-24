// The shared assertions: the layout and interaction rules every page must keep. Each takes a
// Playwright page, throws one Error that lists every violation it found, and is proven by
// e2e/specs/00-assertions-selftest.spec.mjs against fixture pages that each break exactly one rule.
//
//   expectNotClipped    no visible text or control extends past the viewport or the edge of an
//                       ancestor that hides overflow (a scroller that really scrolls sideways is fine)
//   expectReachable     after scrolling every scroller to its end, no control near the bottom of the screen
//                       is covered by a fixed or sticky bar, a sheet or the tab bar
//   expectTargets       every control is at least `min` px in both directions (phone: 44)
//   expectDetailPattern a detail opens as an inspector or sheet, has a URL, and closes on Escape and Back
//   expectSingleFrame   a dialog is drawn once: no second bordered box filling it
//   expectPersisted     a write survives a reload

import { eventually, settle } from "./page.mjs";

const fail = (what, items) => {
  if (items.length) throw new Error(`${what}: ${items.slice(0, 8).join("; ")}${items.length > 8 ? ` (+${items.length - 8} more)` : ""}`);
};

// ---- in-page helpers (serialised by page.evaluate: no closures over this module) ----------------------
const IN_PAGE = `
const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && parseFloat(cs.opacity) > 0.05; };
const sel = (el) => { const p = []; let e = el; for (let i = 0; e && e.nodeType === 1 && i < 3; i++, e = e.parentElement) p.unshift(e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (e.classList.length ? "." + [...e.classList].slice(0, 2).join(".") : "")); return p.join(" > "); };
const label = (e) => (e.getAttribute("aria-label") || e.textContent || e.getAttribute("placeholder") || e.tagName).trim().replace(/\\s+/g, " ").slice(0, 40);
const CONTROLS = "a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=tab],[role=link],[role=checkbox],[role=switch]";
`;
/** Layout reads can catch the page mid-render (fonts, a data fetch): look again for a second before failing. */
const settled = (read, isBad = (r) => r.length) => eventually(async () => { const r = await read(); if (isBad(r)) throw Object.assign(new Error("layout"), { found: r }); return r; }, { timeout: 1500, every: 250 }).catch((e) => { if (e.found) return e.found; throw e; });
const run = (page, fnBody, arg) => page.evaluate(`(async (arg) => { ${IN_PAGE}\n${fnBody} })(${JSON.stringify(arg ?? null)})`);

// Regions that scroll sideways on purpose although they are tall: the Tasks board (a kanban), and code.
const INTENDED_SCROLLERS = ".dodd-board [data-part='columns'], .dodd-code pre, .dodd-document pre";

/** No clipped text or controls. `scope`: a CSS selector (default the whole page). */
export async function expectNotClipped(page, { scope = "body", ignore = "" } = {}) {
  const found = await settled(() => run(page, `
    const root = document.querySelector(arg.scope) || document.body;
    const W = innerWidth;
    const out = [];
    const things = [...root.querySelectorAll("a,button,input,select,textarea,dd,code,pre,p,span,h1,h2,h3,h4,li,td")].filter((e) => vis(e) && e.getBoundingClientRect().width > 4 && !e.closest(".sr-only,[aria-hidden=true],[hidden],[inert]") && !(arg.ignore && e.closest(arg.ignore)));
    for (const e of things) {
      const r = e.getBoundingClientRect();
      let a = e.parentElement, edge = null, clipper = null;
      while (a && a !== document.documentElement) {
        const cs = getComputedStyle(a);
        const scrollsX = cs.overflowX === "auto" || cs.overflowX === "scroll";
        // A deliberate sideways scroller is a short strip (tabs, chips) or a table's wrapper. A tall one is
        // a page region that overflows by accident: its edge clips like overflow: hidden does.
        if (scrollsX && a.scrollWidth > a.clientWidth + 2) {
          if (a.clientHeight <= 120 || a.matches(arg.intended) || (a.children.length === 1 && a.firstElementChild.tagName === "TABLE")) { edge = null; clipper = "scroller"; break; }
          edge = a.getBoundingClientRect().right; clipper = sel(a); break;
        }
        if (scrollsX && !(cs.overflowY === "auto" || cs.overflowY === "scroll")) { edge = null; clipper = "strip"; break; }
        // A box that cuts its own line with an ellipsis (the top bar's context line) shows that it is cut.
        if ((cs.overflowX === "hidden" || cs.overflowX === "clip") && cs.textOverflow === "ellipsis") { edge = null; clipper = "ellipsis"; break; }
        if (cs.overflowX === "hidden" || cs.overflowX === "clip") { edge = a.getBoundingClientRect().right; clipper = sel(a); break; }
        a = a.parentElement;
      }
      if (clipper === "scroller" || clipper === "strip" || clipper === "ellipsis") continue;
      const limit = edge ?? W;
      const own = getComputedStyle(e);
      const ellipsis = own.textOverflow === "ellipsis";
      if (r.right > limit + 2 && !ellipsis) out.push({ name: label(e), at: sel(e), over: Math.round(r.right - limit), by: clipper ?? "the viewport" });
      else if (!e.matches("input,textarea,select") && (own.overflowX === "hidden" || own.overflowX === "clip") && e.scrollWidth > e.clientWidth + 2 && !ellipsis && e.clientWidth > 4) out.push({ name: label(e), at: sel(e), over: e.scrollWidth - e.clientWidth, by: "its own box" });
    }
    return out.filter((c, i) => out.findIndex((d) => d.name === c.name) === i);
  `, { scope, ignore, intended: INTENDED_SCROLLERS }));
  fail("clipped", found.map((c) => `"${c.name}" (${c.at}) runs ${c.over}px past ${c.by}`));
}

/**
 * After scrolling every scroller to its end, no control near the bottom of the screen is covered by a
 * fixed or sticky element (the tab bar, a sticky footer, a sheet) that does not contain it. Overlays that
 * belong to the control (a stretched link over its card) are not covers. `zone`: how far from the
 * bottom edge to look (px).
 */
export async function expectReachable(page, { scope = "body", zone = 160 } = {}) {
  // Scroll again on every look: a page that is still filling in grows under the first scroll.
  const found = await settled(async () => { await scrollEnd(page); return run(page, `
    const root = document.querySelector(arg.scope) || document.body;
    const W = innerWidth, H = innerHeight;
    const pinned = (el) => { for (let a = el; a && a !== document.documentElement; a = a.parentElement) { const p = getComputedStyle(a).position; if (p === "fixed" || p === "sticky") return a; } return null; };
    const out = [];
    for (const e of [...root.querySelectorAll(CONTROLS)].filter(vis)) {
      const r = e.getBoundingClientRect();
      if (r.bottom <= H - arg.zone || r.top >= H || r.right <= 0 || r.left >= W) continue;
      const x = Math.min(W - 1, Math.max(0, r.left + r.width / 2)), y = Math.min(H - 1, Math.max(0, r.top + r.height / 2));
      const hit = document.elementFromPoint(x, y);
      if (!hit || e.contains(hit) || hit.contains(e) || hit.closest("label")?.contains(e)) continue;
      const bar = pinned(hit);
      if (bar && !bar.contains(e)) out.push({ name: label(e), by: sel(bar) });
    }
    return out;
  `, { scope, zone }); });
  fail("covered", found.map((c) => `"${c.name}" is under ${c.by}`));
}

/** Scroll the window and every vertical scroller to its end. */
export async function scrollEnd(page) {
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    for (const e of document.querySelectorAll("*")) {
      const cs = getComputedStyle(e);
      if ((cs.overflowY === "auto" || cs.overflowY === "scroll") && e.scrollHeight > e.clientHeight + 1) e.scrollTop = e.scrollHeight;
    }
  });
  await nextFrames(page);
}

/** Two animation frames: layout and scroll positions have settled. */
const nextFrames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** Wait until the opening animation of whatever `selector` matches is over (a spinner that never ends does not count). */
const settleAnimations = (page, selector) => page.waitForFunction((sel) => [...document.querySelectorAll(sel)].every((d) => d.getAnimations({ subtree: true }).every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity)), selector, { timeout: 3000 }).catch(() => {});

/** Every control at least `min` px each way. Inline links in running text are exempt, as is `allow`. */
export async function expectTargets(page, { min = 44, scope = "body", allow = "" } = {}) {
  const found = await run(page, `
    const root = document.querySelector(arg.scope) || document.body;
    // A checkbox or radio inside a label is tapped through the label: that is its target.
    const target = (e) => (e.matches("input[type=checkbox],input[type=radio]") && e.closest("label")) || e;
    return [...root.querySelectorAll(CONTROLS)].filter((e) => vis(e) && !(arg.allow && e.closest(arg.allow))).map((e) => { const r = target(e).getBoundingClientRect(); return { name: label(target(e)), w: Math.round(r.width), h: Math.round(r.height), inline: e.tagName === "A" && getComputedStyle(e).display === "inline" }; })
      .filter((c) => !c.inline && (c.w < arg.min || c.h < arg.min));
  `, { scope, min, allow });
  fail(`targets under ${min}px`, found.map((c) => `"${c.name}" ${c.w}x${c.h}`));
}

/** A dialog is one frame: no descendant with its own border fills it (a card inside a modal). */
export async function expectSingleFrame(page, { scope = "[role=dialog],.c-inspector" } = {}) {
  await settleAnimations(page, scope); // the dialog finishes its opening animation
  const found = await run(page, `
    const all = [...document.querySelectorAll(arg.scope)].filter(vis);
    const d = all.filter((o) => !all.some((p) => p !== o && p.contains(o))).pop();
    if (!d) return ["no dialog open"];
    const dr = d.getBoundingClientRect();
    const framed = (e) => { const cs = getComputedStyle(e); return cs.borderTopStyle !== "none" && parseFloat(cs.borderTopWidth) > 0; };
    const inner = [...d.querySelectorAll("*")].filter((e) => { const r = e.getBoundingClientRect(); return framed(e) && r.width >= dr.width * 0.7 && r.height >= dr.height * 0.5; });
    return framed(d) ? inner.map(sel) : inner.slice(1).map(sel);
  `, { scope });
  fail("double frame", found.map((s) => `${s} is a second frame inside the dialog`));
}

/**
 * A detail opens as an inspector (desktop: a panel inside the viewport) or sheet (phone: a dialog that
 * fills it and takes focus), has a URL (`?<param>=`), and closes on Escape and on Back, leaving the page.
 * `open` clicks the thing and `reset` navigates to the page again (both run more than once); `detail` selects the detail (default: any inspector or dialog; add the
 * page's own container to also catch a page that renders its own). `checks` limits what is asserted:
 * viewport, focus (phone only), url, escape (closes it), escape-url (and drops ?param=), back.
 */
export async function expectDetailPattern(page, { open, reset, param, detail = ".c-inspector,[role=dialog]", phone, checks = ["viewport", "focus", "url", "escape", "escape-url", "back"] }) {
  const problems = [];
  const has = (c) => checks.includes(c);
  // A page that is navigating away has no context to read: that counts as no detail (the caller then checks where the page went).
  const info = () => run(page, `
    // The outermost match: a page's own container may sit inside the inspector, and the inspector is the detail.
    const all = [...document.querySelectorAll(arg.detail)].filter(vis);
    const d = all.filter((o) => !all.some((p) => p !== o && p.contains(o))).pop();
    if (!d) return null;
    const r = d.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), role: d.getAttribute("role"), modal: d.getAttribute("aria-modal"), focusIn: d.contains(document.activeElement), vw: innerWidth, vh: innerHeight, path: location.pathname, search: location.search };
  `, { detail }).catch(() => null);
  const closed = async (ms = 2000) => { for (let i = 0; i < ms / 100; i++) { if (!(await info())) return true; await page.waitForTimeout(100); } return false; };
  const startPath = new URL(page.url()).pathname;
  await open();
  await eventually(async () => { if (!(await info())) throw new Error("detail: nothing opened"); }, { timeout: 5000 });
  // The URL and focus follow the first paint by a moment: wait for them (a page that never does fails below).
  let d = await eventually(async () => {
    const x = await info();
    if (!x) throw new Error("detail: nothing opened");
    if (has("url") && param && !new URLSearchParams(x.search).has(param)) throw new Error("no param yet");
    if (has("focus") && phone && !x.focusIn) throw new Error("no focus yet");
    return x;
  }, { timeout: 2500 }).catch(() => info());
  if (!d) throw new Error("detail: nothing opened");
  await settleAnimations(page, detail);
  d = await info() ?? d;
  if (has("viewport")) {
    if (phone) {
      if (d.role !== "dialog" && d.modal !== "true") problems.push("phone: the detail is not a dialog");
      if (d.top > 1 || d.bottom < d.vh - 1 || d.left > 1 || d.right < d.vw - 1) problems.push(`phone: the detail does not fill the screen (${d.left},${d.top} to ${d.right},${d.bottom} of ${d.vw}x${d.vh})`);
    } else if (d.top < -1 || d.bottom > d.vh + 1 || d.left < -1 || d.right > d.vw + 1) {
      problems.push(`desktop: the detail runs outside the viewport (${d.left},${d.top} to ${d.right},${d.bottom} of ${d.vw}x${d.vh})`);
    }
  }
  if (has("focus") && phone && !d.focusIn) problems.push("phone: focus stayed outside the detail");
  if (has("url") && !(param && new URLSearchParams(d.search).has(param))) problems.push(`the URL has no ?${param}= (${d.path}${d.search})`);
  if (has("escape")) {
    // Closing goes through the router (history.back and a server fetch) and the key handler attaches a
    // moment after the detail paints: on a busy machine give each press a few seconds, and press twice.
    let gone = false;
    for (let i = 0; i < 2 && !gone; i++) {
      await page.keyboard.press("Escape");
      gone = await closed(3000);
    }
    if (!gone) problems.push("Escape did not close the detail");
    else if (has("escape-url") && param && new URLSearchParams(new URL(page.url()).search).has(param)) problems.push(`the URL still has ?${param}= after Escape`);
  }
  if (has("back")) {
    // A fresh history: the entry before the detail is blank, so a Back that leaves the page shows.
    // (A detail that closes with history.back() on a page that replaced its URL may still be leaving: retry until the blank page loads.)
    await eventually(() => page.goto("about:blank"), { timeout: 5000 });
    await reset();
    await open();
    await eventually(async () => { if (!(await info())) throw new Error("detail: nothing opened"); }, { timeout: 5000 });
    await page.goBack();
    const gone = await closed(6000);
    const here = new URL(page.url());
    if (here.pathname !== startPath) problems.push(`Back left the page (now ${here.protocol === "about:" ? "about:blank" : here.pathname}, was ${startPath})`);
    else if (!gone) problems.push("Back did not close the detail");
  }
  fail("detail pattern", problems);
}

/** Do the write, reload, and read it back (the read retries for a few seconds while the page loads). */
export async function expectPersisted(page, write, readBack, { timeout = 10_000 } = {}) {
  await write();
  await page.reload({ waitUntil: "load" });
  await settle(page);
  await eventually(readBack, { timeout });
}
