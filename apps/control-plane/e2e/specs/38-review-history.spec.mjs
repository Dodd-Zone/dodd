// Review's History tab (what every list and record does is specs 27 and 31; how things are decided is spec 38-review-list), over a made-up
// workspace in which everything is decided already.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { addIdea, addQuestion, ago, editQueue, fileOf, put } from "../fixtures/review.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { count, expectAccessible, links, openList, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { heading, openRow, panel, query, settled, watchWrites } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-review-history-e2e-")));
const ws = path.join(root, "ws"), desktop = { server: "empty", kinds: ["desktop"] }, both = { server: "empty" };
let dashboard, applied;
before(async () => {
  const made = spawnSync(process.execPath, ["--import", "tsx", path.join(APP, "e2e", "fixtures", "review.mjs"), ws, "decided"], { cwd: APP, encoding: "utf8", windowsHide: true });
  assert.equal(made.status, 0, made.stderr);
  applied = `update:ORBIT/${made.stdout.trim().split("\n").at(-1)}`;
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: APP, env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (more = "") => `${dashboard.base}/review?tab=history${more}`;
const at = (id, more = "") => url(`&item=${encodeURIComponent(id)}${more}`);
const row = (page, words) => rows(page).filter({ hasText: words });
const text = (page, words) => panel(page).getByText(words).first();
const compare = (page) => panel(page).getByRole("tab", { name: /Compare files/ });

flow("review.history", both, async ({ page, phone, go, shot }) => {
  const writes = watchWrites(page);
  await openList(page, go, url());
  const all = (await (await fetch(`${dashboard.base}/api/review/history`)).json()).all;
  assert.equal(await count(page), `${all} of ${all}`);
  assert.equal(await rows(page).count(), 50);
  assert.match(await links(page).first().textContent(), /retry policy|another port/, "newest first");
  const whole = (await row(page, "Ship the ORBIT rate table").innerText()).replace(/\s+/g, " ");
  for (const words of [/^Answered Question/, /3h ago ORBIT$/]) assert.match(whole, words);
  for (const [title, outcome] of [["rerun the full suite", "Rejected"], ["Pause the ATLAS sync", "Withdrawn"], ["flaky date parser", "Sent as an issue"], ["Board columns", "Kept"], ["retry policy", "Applied"], ["another port", "Declined"], ["Quote the path twice", "Merged"]]) assert.ok((await row(page, title).innerText()).includes(outcome), `${title}: ${outcome}`);
  assert.match(await row(page, "rerun the full suite").innerText(), /\bMe\b/);
  assert.match(await row(page, "flaky date parser").innerText(), /Posted publicly/);
  assert.doesNotMatch(await row(page, "rerun the full suite").innerText(), /publicly/);
  assert.doesNotMatch(await row(page, "Pause the ATLAS sync").innerText(), /\bMe\b/, "nobody is named where the store doesn't say");
  await expectAccessible(page);
  await expectNotClipped(page);
  await settled(page);
  await shot("history");
  await page.getByRole("button", { name: /^Show \d+ more/ }).click();
  await eventually(async () => assert.equal(await rows(page).count(), all));

  // The filters look at everything, and stand in the address beside the tab.
  await go(url("&q=older+question+60"));
  await eventually(async () => assert.equal(await count(page), `1 of ${all}`));
  await go(url("&q=End+of+the+reason")); // further on than the row holds
  await eventually(async () => assert.equal(await count(page), `1 of ${all}`));
  await go(url("&kind=feedback,candidate"));
  await eventually(async () => assert.equal(await count(page), `3 of ${all}`));
  await go(url("&project=ORBIT&kind=question"));
  await eventually(async () => assert.equal(await count(page), `1 of ${all}`));
  await go(url("&q=zzz"));
  await page.getByText("No decided items match these filters").waitFor();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await eventually(async () => assert.deepEqual([await count(page), query(page).get("tab")], [`${all} of ${all}`, "history"]));
  assert.deepEqual(writes(), [], "reading writes nothing");
  if (phone) await expectTargets(page, { scope: "main", allow: ".dodd-row a" });
});

flow("review.history-item", both, async ({ page, phone, go, shot }) => {
  const writes = watchWrites(page);
  await go(url("&q=rate+table"));
  await openRow(page, "Ship the ORBIT rate table");
  for (const words of ["Friday", "Only once the preview is green.", "After", "Asked by"]) await text(page, words).waitFor();
  assert.equal(await panel(page).getByRole("group", { name: "Decision" }).count(), 0, "nothing can be decided here");
  await settled(page);
  await shot("history-question");
  await expectNotClipped(page);
  await expectAccessible(page);
  await (phone ? panel(page).getByRole("link", { name: "Back" }).or(page.getByRole("link", { name: "Back" })).first().click() : page.keyboard.press("Escape"));
  await panel(page).waitFor({ state: "detached" });
  assert.equal(query(page).get("q"), "rate table");

  // From a link, also where the row isn't drawn yet; the reason and the report whole.
  await go(at("question:Q-old059"));
  await heading(page).filter({ hasText: "Older question 59?" }).waitFor();
  await go(at("candidate:c-rerun"));
  await text(page, "End of the reason.").waitFor();
  const report = (await (await fetch(`${dashboard.base}/api/review/history?kind=feedback`)).json()).rows[0].id;
  await go(at(report));
  await settled(page); // the panel refuses a press in its first half second
  await panel(page).getByText("Technical details").click();
  for (const words of ["The last one can't be reached.", "All of them can be reached.", "width: 640"]) await text(page, words).waitFor();
  assert.equal(await panel(page).getByRole("link", { name: "/tasks?view=board" }).getAttribute("href"), "/tasks?view=board");
  await settled(page);
  await shot("history-feedback");
  await go(at("activation:activation-paused"));
  await text(page, "No single change is kept for this approval.").waitFor();
  await go(at(applied));
  await text(page, "Revision details").waitFor();
  assert.deepEqual(writes(), []);

  // Never decided; and a store that can't be read isn't "nothing".
  await go(at("question:Q-neverasked"));
  await text(page, "Nothing that was decided has this address.").waitFor();
  await heading(page).filter({ hasText: "Not found" }).waitFor();
  await page.waitForFunction(() => document.title.startsWith("Decision not found"));
  if (phone) return; // the workspace is one for both
  const file = fileOf(ws, ".dodd/proposals/queue.json"), kept = fs.readFileSync(file);
  put(ws, ".dodd/proposals/queue.json", "{");
  try {
    await go(at("proposal:p-split"));
    await panel(page).getByText(/can't be read/).first().waitFor();
    assert.equal(await panel(page).getByText("Nothing that was decided has this address.").count(), 0);
    await page.locator(".dodd-page > [data-part='list'] .dodd-alert").filter({ hasText: "Some of this page can't be read: Ideas" }).waitFor();
    await row(page, "Ship the ORBIT rate table").waitFor();
    assert.match(await count(page), /^(\d+) of at least \1$/, "as it is said");
    assert.match(await page.locator(".dodd-toolbar [data-part='count']").innerText(), /^(\d+) of \1\+$/, "as it is seen");
  } finally {
    fs.writeFileSync(file, kept);
  }
});

flow("review.history-restore", desktop, async ({ page, go, shot }) => {
  const writes = watchWrites(page), guide = fileOf(ws, "content/projects/orbit/guide.md"), now = fs.readFileSync(guide, "utf8");
  await go(at(applied));
  await compare(page).waitFor();
  await settled(page);
  await compare(page).click();
  await panel(page).getByText("Deliveries retry up to 6 times.").first().waitFor();
  await panel(page).getByText("Rule 4 of the guide.").first().waitFor();
  await settled(page);
  await shot("history-files");
  await expectAccessible(page);
  const press = panel(page).getByRole("button", { name: "Propose restore", exact: true }), reason = panel(page).getByRole("textbox", { name: "Why should they be put back?" });
  await press.click();
  assert.equal(await press.getAttribute("aria-disabled"), "true", "it needs a reason");
  assert.ok(await reason.evaluate((field) => field === document.activeElement), "the reason can be typed at once");
  await settled(page);
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
  assert.ok(await press.evaluate((button) => button === document.activeElement), "Cancel gives the focus back to the button that asked");
  await settled(page);
  await press.click();
  await reason.fill("Too many retries.");
  await settled(page);
  await shot("history-restore");
  assert.deepEqual(writes(), []);
  // The file changed since: nothing is proposed, the reason stays, and the next press is about what is there now.
  fs.writeFileSync(guide, `${now}\nOne more.\n`);
  await press.dblclick();
  await panel(page).locator(".dodd-alert").waitFor();
  assert.equal(writes().length, 1);
  assert.equal(await reason.inputValue(), "Too many retries.");
  await eventually(async () => assert.notEqual(await press.getAttribute("aria-disabled"), "true"));
  await settled(page);
  await press.click();
  await panel(page).getByText("The restore is under Waiting.").waitFor();
  assert.equal(fs.readFileSync(guide, "utf8"), `${now}\nOne more.\n`, "no file is put back by asking");
  await panel(page).getByRole("link", { name: "Open it" }).click();
  await page.waitForURL(/\/review\?item=update/);
  await panel(page).getByRole("button", { name: "Apply", exact: true }).waitFor();
  assert.equal(writes().length, 2);
});

flow("review.history-done", desktop, async ({ page, go, shot }) => {
  const writes = watchWrites(page), all = (await (await fetch(`${dashboard.base}/api/review/history`)).json()).all;
  const stored = () => JSON.parse(fs.readFileSync(fileOf(ws, ".dodd/proposals/queue.json"), "utf8")).items.find((i) => i.cid === "p-names");
  // The ideas that became an issue or a task and aren't marked as built.
  await go(url("&outcome=issue,task"));
  await eventually(async () => assert.equal(await count(page), `2 of ${all}`));
  await openRow(page, "Name the ports in the runbook");
  const press = panel(page).getByRole("button", { name: "Mark as done", exact: true }), where = panel(page).getByRole("textbox", { name: "Where was it built?" });
  await press.waitFor();
  await text(page, "The runbook names them since #12.").waitFor(); // what the monthly review advises
  await settled(page);
  await press.click();
  assert.equal(await press.getAttribute("aria-disabled"), "true", "it needs the place");
  assert.ok(await where.evaluate((field) => field === document.activeElement), "the place can be typed at once");
  await where.fill("Release 0.66.0");
  await settled(page);
  await shot("history-done");
  await expectNotClipped(page);
  await expectAccessible(page);
  assert.deepEqual(writes(), []);
  // The list is damaged: a plain sentence without a path, the exact words in "Details", and what was typed stays.
  const file = fileOf(ws, ".dodd/proposals/queue.json"), kept = fs.readFileSync(file);
  fs.writeFileSync(file, "{");
  try {
    await press.click();
    const damaged = panel(page).locator(".rq-asking .dodd-alert").filter({ hasText: "Nothing was decided: the file with this list is damaged." });
    await damaged.waitFor();
    assert.doesNotMatch(await damaged.innerText(), /queue\.json/);
    await damaged.locator("summary").click();
    await damaged.getByText(/Invalid queue JSON: /).waitFor();
    assert.equal(await where.inputValue(), "Release 0.66.0");
  } finally {
    fs.writeFileSync(file, kept);
  }
  const retry = panel(page).getByRole("button", { name: "Retry" });
  await eventually(async () => {
    if (await retry.count()) await retry.press("Enter", { timeout: 1000 });
    assert.notEqual(await press.getAttribute("aria-disabled"), "true");
  });
  await settled(page);
  // The idea changed since: it stays as it is, and so does what was typed. The next press is about what is there now.
  editQueue(ws, "idea", (items) => { items.find((i) => i.cid === "p-names").draft.summary = "Name every port."; });
  await press.click();
  await panel(page).locator(".dodd-alert").filter({ hasText: "changed since it was shown" }).waitFor();
  assert.deepEqual([stored().status, await where.inputValue()], ["issue", "Release 0.66.0"]);
  await text(page, "Name every port.").waitFor();
  await eventually(async () => assert.notEqual(await press.getAttribute("aria-disabled"), "true"));
  await settled(page);
  await press.click();
  await press.waitFor({ state: "detached" });
  await text(page, "Where it was built").waitFor();
  assert.deepEqual([stored().status, stored().outcome], ["done", { ref: "https://github.com/acme/orbit/issues/9", note: "Release 0.66.0", was: "issue" }]);
  assert.equal(writes().length, 3);
  await eventually(async () => assert.equal(await count(page), `1 of ${all}`));
  assert.ok(await heading(page).evaluate((title) => title === document.activeElement), "the focus stays in the record");

  // The other one is closed elsewhere while its place is typed: that stands, and what was typed can still be read until it is thrown away.
  await openRow(page, "Report the flaky date parser");
  await press.waitFor();
  await settled(page);
  await press.click();
  await where.fill("Release 0.67.0");
  editQueue(ws, "idea", (items) => { const i = items.find((one) => one.cid === "p-flaky"); Object.assign(i, { status: "done", outcome: { ...i.outcome, note: "Release 0.65.0", was: "issue" } }); });
  await press.click();
  const left = panel(page).locator(".dodd-alert").filter({ hasText: "What you typed was not saved: “Release 0.67.0”" });
  await left.waitFor();
  assert.equal(await press.count(), 0);
  await text(page, "Release 0.65.0").waitFor();
  await expectAccessible(page);
  await left.getByRole("button", { name: "Discard it" }).click();
  await left.waitFor({ state: "detached" });
  // None is left, and the filter still says its outcomes in words.
  await go(url("&outcome=issue,task"));
  await eventually(async () => assert.equal(await count(page), `0 of ${all}`));
  assert.doesNotMatch(await page.locator(".dodd-page").innerText(), /Outcome has no/);

  // The same without a press, when the page reads again; and a place that was saved although its answer was lost is no text that waits.
  const late = addIdea(ws, "p-late", "Late idea", { status: "issue", decided: ago(1), decidedBy: "me", outcome: { ref: "https://github.com/acme/orbit/issues/11" } });
  await go(at(late));
  await press.waitFor();
  await settled(page);
  await press.click();
  await where.fill("Release 0.68.0");
  const close = (note) => editQueue(ws, "idea", (items) => { const i = items.find((one) => one.cid === "p-late"); Object.assign(i, { status: "done", outcome: { ref: i.outcome.ref, note, was: "issue" } }); });
  close("Elsewhere");
  await go(at(late));
  await panel(page).getByText("What you typed was not saved: “Release 0.68.0”").waitFor();
  close("Release 0.68.0");
  await go(at(late));
  await text(page, "Where it was built").waitFor();
  assert.equal(await panel(page).getByText("What you typed was not saved").count(), 0);
  editQueue(ws, "idea", (items) => { items.splice(items.findIndex((i) => i.cid === "p-late"), 1); });
});

flow("review.history-open", desktop, async ({ page, go }) => {
  // Decided elsewhere, from a link to what waits: the way leads to that one decision.
  const id = addQuestion(ws, "fern01", "Fern, now or later?", { hours: 9 });
  const file = `.dodd/decisions/${id.split(":")[1]}.json`;
  put(ws, file, { ...JSON.parse(fs.readFileSync(fileOf(ws, file), "utf8")), answer: { choice: "Yes", at: ago(1) } });
  await go(`${dashboard.base}/review?item=${encodeURIComponent(id)}`);
  await panel(page).getByRole("link", { name: "Open in History" }).waitFor();
  await settled(page);
  await panel(page).getByRole("link", { name: "Open in History" }).click();
  await page.waitForURL(/tab=history/);
  await heading(page).filter({ hasText: "Fern, now or later?" }).waitFor();
  assert.equal(query(page).get("item"), id);

  // The same idea decided a second time keeps its address, and an approval that came twice has two rows.
  editQueue(ws, "idea", (items) => Object.assign(items.find((i) => i.cid === "p-split"), { decided: ago(2), outcome: { note: "Still not." } }));
  await go(at("proposal:p-split"));
  await text(page, "Still not.").waitFor();
});
