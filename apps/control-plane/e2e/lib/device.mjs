// What the device around a page does, for the browser tests: its Back button, its text size, its contrast theme and a very low window.
import { cssVariables } from "../../../../packages/ui/src/tokens/tokens.ts";

/** From now on an Escape is the browser's own close request, as Back is on Android: no code of the page sees the key. `page.goBack` is not that. */
export const escapeIsBack = (page) => page.evaluate(() => addEventListener("keydown", (e) => { if (e.key === "Escape") e.stopImmediatePropagation(); }, true));

/** The type of the page at twice its size, as with a browser's text-only zoom: for `page.addStyleTag`. */
export const LARGE = `:root { ${Object.entries(cssVariables).filter(([name]) => /^--dodd-type-.*-(size|line)$/.test(name)).map(([name, value]) => `${name}: ${parseFloat(value) * 2}px;`).join(" ")} }`;

/** A wide window at 400 % and at 300 % (WCAG 1.4.10 asks for the first). */
export const LOW = [[320, 200], [320, 256], [427, 267]].map(([width, height]) => ({ width, height }));

/** How well the edge of a control is seen (WCAG 1.4.11): its contrast with what is behind the control and with what fills it, the lower of the two. */
export const edgeContrast = (locator) => locator.evaluate((e) => {
  const luminance = (colour) => { const [r, g, b] = colour.match(/[\d.]+/g).map((n) => { const c = n / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const clear = (colour) => /^rgba\(.*, 0\)$/.test(colour);
  const ground = (at) => { while (at && clear(getComputedStyle(at).backgroundColor)) at = at.parentElement; return at ? getComputedStyle(at).backgroundColor : "rgb(0, 0, 0)"; };
  const edge = getComputedStyle(e).borderTopColor;
  if (clear(edge)) return 1;
  return Math.min(...[ground(e.parentElement), ground(e)].map((under) => { const [a, b] = [luminance(edge), luminance(under)]; return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }));
});

/** How much of what has the focus can be seen: 1 is all of it. Read down its left side, a point per pixel. */
export const focusSeen = (page) => page.evaluate(() => {
  const at = document.activeElement, box = at.getBoundingClientRect();
  const rows = Array.from({ length: Math.floor(box.height) }, (_, i) => document.elementFromPoint(box.left + Math.min(20, box.width / 2), box.top + i + 0.5));
  return { share: rows.filter((e) => e && at.contains(e)).length / rows.length, name: at.getAttribute("aria-label") ?? at.innerText ?? at.tagName };
});

/** From now on Tab leaves the scrolling to the page, as Firefox does for a control that is partly in view: the focus moves, and nothing else. */
export const tabScrollsNothing = (page) => page.evaluate(() => addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  e.preventDefault();
  const all = [...document.querySelectorAll("main :is(a[href], button, input, textarea, select, summary, [tabindex='0'])")].filter((at) => at.tabIndex >= 0 && !at.disabled && at.checkVisibility());
  all[all.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1)]?.focus({ preventScroll: true });
}));

/** How far the page is scrolled, by the box around `locator`; with `by`, after it has been scrolled so that the lower edge of `locator` stands that far under the upper edge of `bar`. */
export const scrolled = (locator, bar, by) => locator.evaluate((e, [bar, by]) => {
  let box = e.parentElement;
  while (!/auto|scroll/.test(getComputedStyle(box).overflowY) || box.scrollHeight <= box.clientHeight) box = box.parentElement;
  if (by !== undefined) box.scrollTop += e.getBoundingClientRect().bottom - by - document.querySelector(bar).getBoundingClientRect().top;
  return box.scrollTop;
}, [bar, by]);

/** Under forced colours: the system's colours as the page computes them, and how the first element of `locator` is drawn. */
export const systemColours = (page) => page.evaluate(() => Object.fromEntries(["Canvas", "CanvasText", "Highlight", "HighlightText"].map((name) => {
  const probe = document.body.appendChild(document.createElement("i"));
  probe.style.cssText = `forced-color-adjust: none; color: ${name}`;
  const { color } = getComputedStyle(probe);
  probe.remove();
  return [name, color];
})));
export const drawn = (locator) => locator.first().evaluate((e) => { const { color, backgroundColor, borderBottomColor, outlineStyle } = getComputedStyle(e); return { color, backgroundColor, borderBottomColor, outlineStyle }; });
