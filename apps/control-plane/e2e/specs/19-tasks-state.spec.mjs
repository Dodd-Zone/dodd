// Case 19, tasks.state: Tasks keeps its state and its empty states are true. V60-81: a typed search survives a view
// switch and an opened task, and a list of finished tasks survives a reload. V60-78: a workspace without tasks says so,
// and an empty Overview says once that nothing is due.
import assert from "node:assert/strict";
import { expectCount, links, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

flow("tasks.state", { kinds: ["desktop", "phone"], timeout: 180_000 }, async ({ page, phone, go }) => {
  const search = page.getByRole("searchbox", { name: "Search tasks" });
  const asked = (name) => new URL(page.url()).searchParams.get(name);

  // V60-81: the search typed but not yet committed (no Enter, no blur) goes with the view switch.
  if (!phone) {
    const view = (name) => page.getByRole("navigation", { name: "View" }).getByRole("link", { name, exact: true }).click();
    await go("/tasks");
    await search.fill("Orbit");
    await view("Board");
    await page.locator(".dodd-board").waitFor();
    assert.deepEqual([asked("view"), asked("q"), await search.inputValue()], ["board", "Orbit", "Orbit"], "the typed search was dropped by the view switch");
    await view("List");
    await rows(page).first().waitFor();
    assert.deepEqual([asked("view"), asked("q"), await search.inputValue()], [null, "Orbit", "Orbit"], "the search was cleared on the second switch");
  }

  // V60-81: opening a task with the search typed (no Enter, no blur first) keeps it in the address, the box and the list.
  {
    await go("/tasks");
    await search.fill("Orbit");
    await eventually(() => assert.equal(asked("q"), "Orbit"));
    const shown = await expectCount(page);
    assert.ok(shown[0] > 0 && shown[0] < shown[1]);
    await rows(page).first().click();
    await eventually(() => assert.ok(asked("task")));
    assert.equal(asked("q"), "Orbit", "opening a task dropped the typed search from the address");
    if (phone) await page.goBack(); // it covers the list
    assert.deepEqual([await search.inputValue(), await expectCount(page)], ["Orbit", shown], "the list changed when the task opened");
  }

  // V60-81: the old address of the finished tasks, with one of them open, still leads to them; Clear filters brings the open ones back.
  {
    await go("/tasks?status=closed");
    const finished = await links(page).allTextContents();
    assert.ok(finished.length > 0);
    for (const row of await rows(page).allInnerTexts()) assert.match(row, /Done|Dropped/);
    await rows(page).first().click();
    await eventually(() => assert.ok(asked("task")));
    await go(`/tasks?view=list&show=done&task=${asked("task")}`);
    await eventually(async () => assert.deepEqual([await links(page).allTextContents(), asked("status")], [finished, "closed"], "an old link to the finished list opened something else"));
    if (!phone) { // on a phone the open task covers the filters
      await page.getByRole("button", { name: /^Filters/ }).click(); // beside an open task the filters are folded
      await page.getByRole("button", { name: "Clear", exact: true }).click();
      await eventually(() => assert.equal(asked("status"), null, "Clear kept the finished list"));
      assert.ok(asked("task"), "the open task stays open");
    }
  }
});

flow("tasks.state.empty", { server: "empty", kinds: ["desktop", "phone"] }, async ({ page, go }) => {
  await go("/tasks");
  const text = await page.locator("main").innerText();
  // No tasks at all and no filter: "No tasks yet", not a sentence about filters (design review N8).
  assert.match(text, /No tasks yet/);
  assert.doesNotMatch(text, /match these filters/);
  await go("/");
  const overview = await page.locator("main").innerText();
  for (const words of ["No project needs attention", "Nothing is due in the next 7 days"]) assert.equal(overview.split(words).length, 2, `Overview says "${words}" once`);
});
