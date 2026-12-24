// Printing and "Save as PDF" (app/styles/dodd-print.css), over a long Library document in a workspace of its own: it comes out whole, on
// as many pages as it takes, without the menu and the list behind it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { idOf, writeLibrary, writeNote } from "../fixtures/library.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-print-")));
const ws = path.join(root, "ws");
const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LAST = "The last line of the long note.";
let dashboard;
before(async () => {
  writeLibrary(ws);
  writeNote(ws, "long-note", "A long note", `${Array.from({ length: 120 }, (_, i) => `Line ${i + 1} of the long note, which goes on for a while.`).join("\n\n")}\n\n${LAST}`);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app, env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

flow("print.document", { server: "empty", kinds: ["desktop"] }, async ({ page, go }) => {
  await go(`${dashboard.base}/library?item=${encodeURIComponent(idOf.note("long-note"))}`);
  const last = page.locator(".dodd-document").getByText(LAST);
  await last.waitFor();
  // The pages of the PDF as a browser makes it, on A4 with a margin: the text alone takes more than three.
  const pdf = (await page.pdf({ format: "A4", margin: { top: "1cm", bottom: "1cm", left: "1cm", right: "1cm" } })).toString("latin1");
  assert.ok(pdf.match(/\/Type\s*\/Page\b/g).length >= 4, "the whole text, over as many pages as it takes");
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator(".dodd-rail").isVisible(), false, "no menu");
  assert.equal(await page.locator(".dodd-page > [data-part='list']").isVisible(), false, "the open document, not the list behind it");
  // Nothing around the last line cuts it off or scrolls: it is part of what the pages are made of.
  const cut = await last.evaluate((line) => {
    for (let at = line.parentElement; at; at = at.parentElement) if (getComputedStyle(at).overflowY !== "visible" && at.scrollHeight > at.clientHeight + 1) return at.className || at.tagName;
    return null;
  });
  assert.equal(cut, null, "cut off by this");
  const colours = await last.evaluate((line) => [getComputedStyle(line).color, getComputedStyle(document.body).backgroundColor]);
  assert.deepEqual(colours, ["rgb(0, 0, 0)", "rgb(255, 255, 255)"], "dark on white");
  // A list with many columns, at the width of the paper: a row keeps its narrow form, with a title that can be read.
  const paper = 718; // A4 less a margin of 1cm on each side, in CSS pixels
  await page.setViewportSize({ width: paper, height: 1000 });
  await go(`${dashboard.base}/system`);
  const title = page.locator(".dodd-row [data-part='title']").first();
  await title.waitFor();
  const { width } = await title.boundingBox();
  assert.ok(width >= paper / 2, `the title of a job is ${Math.round(width)}px wide`);
});
