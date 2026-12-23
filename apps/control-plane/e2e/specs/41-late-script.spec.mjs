// Case 41: a script that arrives just as React takes the page over must not make it draw the page again (React error #418).
//
// Next hands every page to <main> together with the module of app/error.tsx. While that small file is on its way, the page is a
// child that isn't there yet. React stops at it, and if the file comes before React goes on, it repeats the element it stopped at.
// An HTML element can't be repeated then: React has already moved on to its first child, and compares the element with that one.
// It happened once in about 120 openings, on any page. Here the file comes at exactly that moment: it is held back until React
// has read the first child of <main>.
import assert from "node:assert/strict";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const PAGES = ["/system?tab=versions", "/tasks", "/missions", "/"];

flow("shell.late-script", { kinds: ["desktop"] }, async ({ page, go, problems }) => {
  await page.route("**/_next/static/chunks/app/error-*.js", async (route) => {
    const file = await route.fetch();
    await route.fulfill({ response: file, body: `window.__late.run = () => { ${await file.text()}\n};` });
  });
  await page.addInitScript(() => {
    const late = (window.__late = { run: null, ran: false });
    // The bundler takes a script that has loaded and brought nothing for a failed one, so it doesn't hear of this one.
    document.addEventListener("load", (e) => { if (/\/app\/error-[^/]*\.js/.test(e.target.src ?? "")) e.stopImmediatePropagation(); }, true);
    const { get } = Object.getOwnPropertyDescriptor(Node.prototype, "firstChild");
    Object.defineProperty(Node.prototype, "firstChild", {
      configurable: true,
      get() {
        if (this.id === "main-content" && late.run && !late.ran) {
          late.ran = true;
          queueMicrotask(late.run);
        }
        return get.call(this);
      },
    });
  });
  for (const url of PAGES) {
    await go(url);
    await eventually(async () => assert.equal(await page.evaluate(() => window.__late.ran), true, `${url}: the file came while React was at <main>`));
    await page.locator(".topbar h1").waitFor();
    assert.deepEqual(problems, [], `${url}: no error while React takes the page over`);
  }
});
