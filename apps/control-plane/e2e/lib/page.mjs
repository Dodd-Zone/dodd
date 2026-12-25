// Page helpers shared by the specs and the assertions.

/** True once React has attached to the page (server-rendered buttons do nothing before that) and the page body is laid out (a wrapper stays display: none for a moment). */
const HYDRATED = () => {
  if (!document.querySelector("script[src*='/_next/']")) return document.readyState === "complete"; // not a Next page: nothing to wait for
  if (document.querySelector("[hidden][id^='S:']")) return false; // Next.js streaming chunk still pending
  const main = document.querySelector("main");
  if (main && main.getBoundingClientRect().width === 0) return false;
  const el = document.querySelector("main button, main a[href], main input") || document.querySelector("button, a[href]");
  return document.readyState === "complete" && !!el && Object.keys(el).some((k) => k.startsWith("__reactFiber"));
};

/**
 * Wait for the page to load, hydrate and stop growing: many pages fetch their data in the browser and
 * show a skeleton first, so layout is read only once the page height has been the same three times.
 * (A page with no control at all just times out quietly.)
 * A page may still navigate after "load" (a server redirect() thrown once the response is streaming
 * becomes a client-side redirect); that destroys the evaluate's context, so wait for the new page.
 */
export async function settle(page) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await settleOnce(page);
    } catch (err) {
      // Only Playwright's own "the page navigated under us" errors; anything else (a TypeError that
      // happens to mention `navigator`, say) is a real failure and is rethrown at once.
      if (attempt >= 3 || !/Execution context was destroyed|Cannot find context with specified id/.test(String(err?.message))) throw err;
    }
  }
}

/**
 * A wait that has no time limit of its own, such as a script in the page or a request that a test expects: after `ms` it fails and
 * says which step it was. Without this the whole test runs out of time and names none.
 */
export function inTime(step, waited, ms) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no end after ${ms / 1000} s: ${step}`)), ms); });
  return Promise.race([waited, late]).finally(() => clearTimeout(timer));
}

async function settleOnce(page) {
  await page.waitForLoadState("load");
  await page.waitForFunction(HYDRATED, null, { timeout: 20_000 }).catch(() => {});
  // The script waits 2 s at most for the height; the rest of the limit is for the fonts on a slow machine, as long as a page may take to load.
  await inTime(`settle: the fonts and a steady height of ${page.url()}`, page.evaluate(async () => {
    await document.fonts?.ready;
    const height = () => document.documentElement.scrollHeight + (document.querySelector("main")?.getBoundingClientRect().height ?? 0);
    let last = height();
    let same = 0;
    for (let i = 0; i < 80 && same < 2; i++) {
      await new Promise((r) => setTimeout(r, 25));
      const h = height();
      same = h === last ? same + 1 : 0;
      last = h;
    }
  }), 45_000);
}

/** Navigate and settle. */
export async function visit(page, url) {
  const res = await page.goto(url, { waitUntil: "load" });
  await settle(page);
  return res;
}

/** Run an assertion until it passes (the page updates a moment after the click); rethrow the last failure. */
export async function eventually(fn, { timeout = 10_000, every = 50 } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    try {
      return await fn();
    } catch (e) {
      if (Date.now() > end) throw e;
      await new Promise((r) => setTimeout(r, every));
    }
  }
}

/** Enter on "Keep mine", once the bar takes it: right after the conflict has come, a key may still be meant for Save. */
export const keepMine = (bar) => eventually(async () => {
  const button = bar.getByRole("button", { name: "Keep mine" });
  if (await button.count()) await button.press("Enter");
  if (await button.count()) throw new Error("the bar still asks");
}, { every: 100 });

/**
 * Run `action` (a click that saves) and wait for the server's answer to the write it makes: the first
 * response to a non-GET request on `base`. Returns that response, so a caller can check its status.
 */
export async function afterWrite(page, base, action, { timeout = 15_000 } = {}) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.request().method() !== "GET" && r.url().startsWith(base), { timeout }),
    action(),
  ]);
  return response;
}
