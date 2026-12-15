// Case 19, tasks.state: the Tasks list keeps its state and its empty states are true. V60-81: a typed search
// survives a view switch, and a Finished list survives a reload. V60-78: the empty Tasks page points to the add
// field only where there is one, and an empty Today says nothing is open once.
import assert from "node:assert/strict";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

flow("tasks.state", { kinds: ["desktop", "phone"], timeout: 180_000 }, async ({ page, phone, go }) => {
  const search = page.getByLabel("Search tasks");
  const openFilters = async () => {
    if (phone) await page.getByRole("button", { name: /^Add & filter/ }).click();
    else await page.getByRole("button", { name: /^Filters/ }).click();
  };

  // V60-81: the search typed but not yet committed (no Enter, no blur) goes with the view switch.
  {
    await go("/tasks");
    if (phone) await openFilters();
    await search.fill("Orbit");
    await page.getByRole("link", { name: "Board", exact: true }).click();
    await eventually(() => assert.match(page.url(), /view=board/));
    assert.match(page.url(), /q=Orbit/, "the typed search was dropped by the view switch");
    assert.equal(await search.inputValue(), "Orbit");
    await page.getByRole("link", { name: "List", exact: true }).click();
    await eventually(() => assert.match(page.url(), /view=list/));
    assert.equal(await search.inputValue(), "Orbit", "the search was cleared on the second switch");
  }

  // V60-81: a Finished list survives a reload, with a task chosen from it.
  {
    await go("/tasks?view=list");
    await openFilters();
    await page.getByRole("button", { name: /^Which tasks/ }).click();
    await page.getByRole("option", { name: "Finished" }).click();
    await eventually(() => assert.match(page.url(), /show=done/));
    const rows = () => page.evaluate(() => [...document.querySelectorAll("tr.rg-row")].map((r) => r.getAttribute("data-cat")));
    const before = await rows();
    assert.ok(before.length > 0 && before.every((c) => c === "closed"), `the Finished list shows ${before.join(",")}`);
    const id = await page.locator("tr.rg-row[data-register-row]").first().getAttribute("data-register-row");
    await go(`/tasks?view=list&show=done&task=${id}`);
    assert.deepEqual(await rows(), before, "a reload put the finished list back to open tasks");
  }
});

flow("tasks.state.empty", { server: "empty", kinds: ["desktop", "phone"] }, async ({ page, phone, go }) => {
  await go("/tasks");
  const text = await page.locator(".tk-empty-big").innerText();
  assert.match(text, /No open tasks here/);
  if (phone) {
    assert.doesNotMatch(text, /above/, "the phone empty state points to a field that is not there");
    assert.match(text, /Add & filter/);
  } else {
    assert.match(text, /Add one above/);
  }
  await go("/");
  const today = await page.locator("main").innerText();
  assert.match(today, /Nothing is late, started or waiting/);
  assert.doesNotMatch(today, /No open tasks\./, "Today says nothing is open twice");
});
