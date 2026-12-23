// The test workspace (e2e/lab) still opens: every page with states shows its usual one, the same state gives the same picture twice, and one
// that the page doesn't show gives no picture. All its states and sizes are the work of e2e/lab.mjs, not of this run: they take minutes.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import playwright from "playwright-core";
import { launchBrowser } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { openState, shows } from "../lab/open.mjs";
import { LAB } from "../lab/rows.mjs";

let browser;
before(async () => {
  const ws = process.env.E2E_BROWSER_WS;
  browser = ws ? await playwright.chromium.connect(ws) : await launchBrowser(playwright, process.env.E2E_BROWSER);
});
after(() => browser?.close());

const pages = LAB.filter((r) => r.page);
const using = async (row, name, spec, body) => {
  const state = await openState(row, name, spec, browser);
  try { return await body(state); } finally { await state.close(); }
};

test("lab.pages: each page shows its usual state, and that is none of its others", { timeout: 120_000 }, async (t) => {
  for (const row of pages) await t.test(row.row, () => using(row, "default", row.states.default.spec, async (state) => {
    const page = await state.open(390);
    const same = [];
    for (const [name, { spec }] of Object.entries(row.states)) if (name !== "default" && spec && (await shows(page, spec, true))) same.push(name);
    assert.deepEqual(same, [], "the texts these states expect are on the usual page too, so they prove nothing");
  }));
});

test("lab.same: the same state is the same picture, and only of that state", { timeout: 120_000 }, async () => {
  const row = pages.find((r) => r.row === "P16");
  const { spec } = row.states["source-unreadable"];
  const [one, two] = [await using(row, "one", spec, (s) => s.picture(1920)), await using(row, "two", spec, (s) => s.picture(1920))];
  assert.ok(one.equals(two), "two runs, one picture");
  await using(row, "healthy", { expect: spec.expect }, (s) => assert.rejects(s.picture(1920), /P16 healthy at 1920px: the page does not show "Some of this page can't be read: Decisions"/));
});
