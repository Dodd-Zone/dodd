// What the device around a page does, for the browser tests: its Back button, its text size and its contrast theme.
import { cssVariables } from "../../../../packages/ui/src/tokens/tokens.ts";

/** From now on an Escape is the browser's own close request, as Back is on Android: no code of the page sees the key. `page.goBack` is not that. */
export const escapeIsBack = (page) => page.evaluate(() => addEventListener("keydown", (e) => { if (e.key === "Escape") e.stopImmediatePropagation(); }, true));

/** The type of the page at twice its size, as with a browser's text-only zoom: for `page.addStyleTag`. */
export const LARGE = `:root { ${Object.entries(cssVariables).filter(([name]) => /^--dodd-type-.*-(size|line)$/.test(name)).map(([name, value]) => `${name}: ${parseFloat(value) * 2}px;`).join(" ")} }`;

/** Under forced colours: the system's colours as the page computes them, and how the first element of `locator` is drawn. */
export const systemColours = (page) => page.evaluate(() => Object.fromEntries(["Canvas", "CanvasText", "Highlight", "HighlightText"].map((name) => {
  const probe = document.body.appendChild(document.createElement("i"));
  probe.style.cssText = `forced-color-adjust: none; color: ${name}`;
  const { color } = getComputedStyle(probe);
  probe.remove();
  return [name, color];
})));
export const drawn = (locator) => locator.first().evaluate((e) => { const { color, backgroundColor, borderBottomColor, outlineStyle } = getComputedStyle(e); return { color, backgroundColor, borderBottomColor, outlineStyle }; });
