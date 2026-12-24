// What every spec file shares: the browser, a page per viewport, known failures and failure screenshots.
//
//   import { flow } from "../lib/spec.mjs";
//   flow("system.jobs", { server: "rw" }, async ({ page, phone, go, bug }) => {
//     await go("/system");
//     await bug("B01", "a job opens as an inspector", async () => { ... }, { on: ["phone"], reason: /no \?job=/ });
//   });
//
// `flow` registers one test per viewport (phone 390x844 with touch, desktop 1440x900). A step that is
// a known failure goes in `bug(id, title, fn)`: while `id` is in e2e/known-bugs.json the step must
// fail (and the suite stays green); when it starts to pass, the suite fails until the fix PR removes
// the id. Everything outside `bug` is required.
import { after, describe, test } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import playwright from "playwright-core";
import { launchBrowser } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { afterWrite, visit } from "./page.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const KNOWN = JSON.parse(fs.readFileSync(path.join(HERE, "..", "known-bugs.json"), "utf8"));

export const VIEWPORTS = {
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" },
  desktop: { viewport: { width: 1440, height: 900 } },
  tablet: { viewport: { width: 768, height: 1024 }, hasTouch: true },
  laptop: { viewport: { width: 1024, height: 768 } },
  low: { viewport: { width: 1280, height: 720 } },
};

const SERVERS = { ro: "E2E_RO", rw: "E2E_RW", empty: "E2E_EMPTY" };
const RW_PRIMARY = /^(review\.|system\.jobs|settings)/;
const hashName = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0);
const baseOf = (server, flowName = "", kind = "") => {
  if (server === "ro" && process.env.E2E_RO_POOL) {
    const pool = JSON.parse(process.env.E2E_RO_POOL);
    if (pool.length) return pool[hashName(`${flowName}:${kind}`) % pool.length];
  }
  if (server === "rw" && process.env.E2E_RW_ALT && !RW_PRIMARY.test(flowName)) {
    return process.env.E2E_RW_ALT;
  }
  const base = process.env[SERVERS[server]];
  if (!base) throw new Error(`no ${server} server: run the suite with e2e/run.mjs (pnpm --filter @dodd/control-plane e2e)`);
  return base;
};

let browserPromise = null;
const browserEndpoint = () => {
  if (process.env.E2E_BROWSER_WS_POOL) {
    const pool = JSON.parse(process.env.E2E_BROWSER_WS_POOL);
    if (pool.length) return pool[process.pid % pool.length];
  }
  return process.env.E2E_BROWSER_WS || "";
};
const getBrowser = () => (browserPromise ??= browserEndpoint()
  ? playwright.chromium.connect(browserEndpoint())
  : launchBrowser(playwright, process.env.E2E_BROWSER));
after(async () => { if (browserPromise) await (await browserPromise).close().catch(() => {}); });

const slug = (s) => s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

/**
 * One test per viewport. The body gets { page, kind, phone, base, go, shot, bug, t }.
 * Options: server "ro" (shared, read only; default), "rw" (writes: use entities of your own) or
 * "empty"; kinds (default phone and desktop; "tablet" is 768x1024, "laptop" 1024x768, "low" 1280x720); parallel (run
 * the viewports at the same time, for a long sweep).
 */
export function flow(name, opts, body) {
  const { server = "ro", kinds = ["phone", "desktop"], timeout = 120_000, parallel = false } = opts;
  describe(name, { concurrency: parallel ? kinds.length : 1 }, () => {
    for (const kind of kinds) {
      test(`${name} @${kind}`, { timeout }, async (t) => {
        const base = baseOf(server, name, kind);
        const browser = await getBrowser();
        const ctx = await browser.newContext({ ...VIEWPORTS[kind], colorScheme: "dark", baseURL: base });
        const page = await ctx.newPage();
        page.setDefaultTimeout(15_000);
        page.setDefaultNavigationTimeout(45_000); // a slow machine may need longer to load a page
        const problems = [];
        page.on("pageerror", (e) => problems.push(`pageerror: ${String(e.message).slice(0, 300)} (on ${page.url().replace(/^https?:\/\/[^/]+/, "")}; ${String(e.stack ?? "").split("\n").slice(1, 4).map((l) => l.trim().replace(/https?:\/\/[^/]+/, "")).join(" < ")})`));
        page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text().slice(0, 200)}`); });
        const shot = async (label) => {
          const dir = process.env.E2E_OUT;
          if (!dir) return;
          fs.mkdirSync(dir, { recursive: true });
          await page.screenshot({ path: path.join(dir, `${slug(name)}-${kind}-${slug(label)}.png`) }).catch(() => {});
        };
        const go = (url) => visit(page, url);
        /**
         * A step that is a known failure while its bug id is listed in known-bugs.json. `on`: the
         * viewports where the bug exists today (default all); at the others the step is required.
         * `reason` (required): what the failure says while the bug exists. A failure with another
         * message (a selector that rotted, a changed copy) fails the run instead of hiding in the list.
         */
        const bug = async (id, title, fn, { on = ["phone", "tablet", "laptop", "desktop"], reason } = {}) => {
          if (!(reason instanceof RegExp)) throw new TypeError(`bug(${id}): say what the failure looks like, { reason: /…/ }`);
          await t.test(`${id}: ${title}`, async (st) => {
            if (!(id in KNOWN) || !on.includes(kind)) {
              try { await fn(); } catch (e) { await shot(`${id}-failed`); throw e; }
              return;
            }
            let failure = null;
            try { await fn(); } catch (e) { failure = e; }
            if (!failure) throw new Error(`${id} passes now (${KNOWN[id]}): remove "${id}" from e2e/known-bugs.json`);
            if (!reason.test(String(failure.message))) {
              await shot(`${id}-other-reason`);
              throw new Error(`${id} fails for another reason than ${reason}: ${String(failure.message).split("\n").slice(0, 3).join(" | ").slice(0, 400)}`);
            }
            st.diagnostic(`known failure ${id}: ${String(failure.message).split("\n")[0].slice(0, 200)}`);
          });
        };
        /** Run a write and wait for the server's answer to it (a non-GET response), so nothing navigates away mid-request. */
        const write = (action) => afterWrite(page, base, action);
        try {
          await body({ page, ctx, kind, phone: kind === "phone" || kind === "tablet", base, go, shot, bug, write, t, problems });
          // THROWAWAY: a page that threw makes its flow red. The line in the log keeps the list complete.
          const thrown = [...new Set(problems.filter((p) => p.startsWith("pageerror:")))];
          if (thrown.length) throw new Error(`the page threw: ${thrown.join(" | ")}`);
        } catch (e) {
          for (const p of new Set(problems.filter((x) => x.startsWith("pageerror:")))) console.log(`PAGETHREW [${name} @${kind}] ${p}`);
          await shot("failed");
          if (problems.length) e.message += `\n  browser: ${problems.slice(0, 4).join(" | ")}`;
          throw e;
        } finally {
          await ctx.close().catch(() => {});
        }
      });
    }
  });
}
