// The test workspace (e2e/lab) still opens: every page with states shows its usual one, the same state gives the same picture twice, and one
// that the page doesn't show gives no picture. All its states and sizes are the work of e2e/lab.mjs, not of this run: they take minutes.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before } from "node:test";
import playwright from "playwright-core";
import { launchBrowser } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { CACHES, openState, shows, STEADY } from "../lab/open.mjs";
import { LAB } from "../lab/rows.mjs";
import { test } from "../lib/pieces.mjs";
import { resolveNav } from "../../lib/nav.ts";

let browser;
before(async () => {
  const ws = process.env.E2E_BROWSER_WS;
  browser = ws ? await playwright.chromium.connect(ws) : await launchBrowser(playwright, process.env.E2E_BROWSER);
});
after(() => browser?.close());

const pages = LAB.filter((r) => r.page);
const using = async (row, name, spec, body, own = browser) => {
  const state = await openState(row, name, spec, own);
  try { return await body(state); } finally { await state.close(); }
};

/** One record of each kind: a state of the row whose files have it, opened without its `act`. Where the usual state is a record, it is none of these. */
const RECORDS = { P04: "question", P06: "page", P10: "mission", P14: "processed", P22: "unread-report", P23: "waiting", P24: "group-1", P25: "open", P27: "failed", P28: "pack", P30: "waiting-for-approval" };
/** Pages of the menu without states of their own yet, with words that only the page itself has. */
const OTHERS = {};
const others = resolveNav().pages.map((p) => p.href).filter((href) => !pages.some((r) => (r.states.default.spec.url ?? r.page.url) === href));

for (const row of pages) {
  test(`lab.pages ${row.row}: the page shows its usual state, and that is none of its others`, { timeout: 90_000 }, () => using(row, "default", row.states.default.spec, async (state) => {
    const page = await state.open(390);
    const same = [];
    for (const [name, { spec }] of Object.entries(row.states)) if (name !== "default" && spec && (await shows(page, spec))) same.push(name);
    assert.deepEqual(same, [], "the texts these states expect are on the usual page too, so they prove nothing");
    // Opening only reads, also what comes a moment later.
    const reads = async (at, address) => { await at.waitForTimeout(500); assert.deepEqual(state.written(), [], `opening ${address} writes nothing`); };
    await reads(page, row.page.url);
    const more = [RECORDS[row.row], ...(row.row === "P01" ? others : [])].filter(Boolean);
    for (const name of more) {
      const spec = { ...(row.states[name]?.spec ?? { url: name, expect: OTHERS[name] }), act: undefined };
      assert.ok(spec.url && spec.expect && !spec.change && !spec.write, `${name} is an address on the usual files, and says what it shows`);
      await reads(await state.open(390, spec), spec.url);
    }
  }));
}

test("lab.caches: what a page may write while it opens can be deleted, and the page is the same", { timeout: 120_000 }, async () => {
  const seen = { ".dodd/cache/sessions-index/": ["P25", "words-found"], ".dodd/lessons/index.json": ["P23", "default"] };
  assert.deepEqual(Object.keys(CACHES).filter((cache) => cache !== ".dodd/cache/kept/"), Object.keys(seen), "each cache is looked at here");
  for (const [cache, [id, name]] of Object.entries(seen)) {
    const row = pages.find((r) => r.row === id);
    await using(row, name, row.states[name].spec, async (state) => {
      const file = path.join(state.kit.ws, cache);
      const says = async () => { const page = await state.open(1920); const text = await page.locator("main").innerText(); await page.context().close(); return text; };
      fs.rmSync(file, { recursive: true, force: true });
      const without = await says();
      assert.ok(fs.existsSync(file), `${cache} is written by this page`);
      assert.equal(await says(), without, `${cache}: the same page with it`);
      fs.rmSync(file, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      assert.equal(await says(), without, `${cache}: the same page once it is deleted`);
    });
  }
});

const projects = pages.find((r) => r.row === "P16");

test("lab.same: the same state is the same picture, also while the page loads", { timeout: 120_000 }, async () => {
  // The browser of the other specs draws round corners a little differently each time.
  const own = await launchBrowser(playwright, process.env.E2E_BROWSER, { args: STEADY });
  try {
    for (const name of ["loading", "source-unreadable"]) {
      const { spec } = projects.states[name];
      const [one, two] = [await using(projects, name, spec, (s) => s.picture(1920), own), await using(projects, name, spec, (s) => s.picture(1920), own)];
      assert.ok(one.equals(two), `${name}: two runs, one picture`);
    }
  } finally { await own.close(); }
});

test("lab.refuses: there is no picture of a page that does not show the state", { timeout: 60_000 }, async () => {
  const { expect } = projects.states["source-unreadable"].spec;
  await using(projects, "healthy", { expect }, (s) => assert.rejects(s.picture(1920), /P16 healthy at 1920px: the page does not show "Some of this page can't be read: Decisions"/));
  // Nor when a step of it can't be done: then the message says what the page showed instead.
  const act = ({ page }) => page.getByRole("button", { name: "Retry" }).press("Enter", { timeout: 500 });
  await using(projects, "no-retry", { expect: "Payments platform", act }, (s) => assert.rejects(s.picture(1920), /P16 no-retry at 1920px: .*Timeout 500ms exceeded.* It says: .*Payments platform/));
});
