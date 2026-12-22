// What the device around a page does, for the browser tests of @dodd/ui: its Back button and its text size.
import { cssVariables } from "../../../../packages/ui/src/tokens/tokens.ts";

/** From now on an Escape is the browser's own close request, as Back is on Android: no code of the page sees the key. `page.goBack` is not that. */
export const escapeIsBack = (page) => page.evaluate(() => addEventListener("keydown", (e) => { if (e.key === "Escape") e.stopImmediatePropagation(); }, true));

/** The type of the page at twice its size, as with a browser's text-only zoom: for `page.addStyleTag`. */
export const LARGE = `:root { ${Object.entries(cssVariables).filter(([name]) => /^--dodd-type-.*-(size|line)$/.test(name)).map(([name, value]) => `${name}: ${parseFloat(value) * 2}px;`).join(" ")} }`;
