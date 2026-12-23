// Case 6, review: the decisions waiting for the owner. A knowledge update is applied only after its
// confirm box is ticked, an activation change is approved only after its confirm box is ticked, and a
// pending lesson, approved under Review, joins the Lessons list. Each write survives a reload; each viewport works on
// its own entities, because a decision is final.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { expectDetailPattern, expectPersisted, expectTargets } from "../lib/assertions.mjs";
import { links, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { openRow, panel, settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const KNOWLEDGE = { phone: "Record the cold start lesson", desktop: "Add the on-call check that the October review asked for" };
const ACTIVATION = { phone: "Skill claude/brand-new", desktop: "Skill claude/skill-1" };
const LESSON = { phone: "brand-new-lesson", desktop: "refresh-pr-description" };
const waiting = async (page, base) => (await (await page.request.get(`${base}/api/review/queue`)).json()).items;
/** The list is there, and the row isn't. */
const gone = (page, words) => eventually(async () => {
  assert.ok(await rows(page).count() > 0, "the list has no rows");
  assert.equal(await rows(page).filter({ hasText: words }).count(), 0, `“${words}” is still waiting for review`);
});

flow("review.knowledge", { server: "rw", parallel: true }, async ({ page, base, kind, phone, go, write }) => {
  // The page of the update, which the history leads to: what it says before the box is ticked.
  const [, project, proposalId] = /^update:([^/]+)\/(.+)$/.exec((await waiting(page, base)).find((i) => i.title.includes(KNOWLEDGE[kind])).id);
  await go(`/review/updates?${new URLSearchParams({ project, proposalId })}`);
  const old = page.getByRole("button", { name: /Apply reviewed update/ });
  await old.waitFor();
  assert.ok(await old.isDisabled(), "Apply is enabled before the box is ticked");
  // B19 for the review page (fixed in R8): every control on the page is a 44px target. B19 stays listed for the knowledge pages.
  if (phone) await expectTargets(page, { scope: "main" });
  if (phone) {
    // A long nested path and a long file name stay on one row: the folder gives way first, then the name; nothing
    // runs past the screen, Copy stays in view and the counts are not overlapped (D26).
    const fit = await page.evaluate(() => {
      const dir = document.querySelector(".rv-path-dir"), name = document.querySelector(".rv-path-name");
      if (!dir || !name) return { missing: true };
      dir.textContent = "projects/orbit/" + "a-deeply-nested-folder-name/".repeat(8);
      name.textContent = "an-extremely-long-file-name-that-will-not-fit-on-a-phone-screen-at-all.md";
      const row = dir.closest("li"), copy = row.querySelector(".rv-path-copy"), counts = row.querySelector(".rv-counts");
      const c = copy.getBoundingClientRect(), n = counts.getBoundingClientRect(), p = row.querySelector(".rv-path-text").getBoundingClientRect();
      return { over: document.documentElement.scrollWidth - innerWidth, copyRight: c.right, vw: innerWidth, overlap: p.right > n.left + 1 && p.top < n.bottom && p.bottom > n.top };
    });
    assert.ok(!fit.missing, "the file row has its path");
    assert.ok(fit.over <= 0, `a long path overflows the page by ${fit.over}px`);
    assert.ok(fit.copyRight <= fit.vw, `Copy ends at ${fit.copyRight}, past the ${fit.vw}px screen`);
    assert.ok(!fit.overlap, "the path runs over the counts");
  }
  // It is decided from the queue.
  await go("/review");
  await openRow(page, KNOWLEDGE[kind]);
  const apply = panel(page).getByRole("group", { name: "Decision" }).getByRole("button", { name: "Apply", exact: true });
  await apply.waitFor(); // the bar comes after the heading, and refuses a press in its first half second
  await settled(page);
  assert.equal(await apply.getAttribute("aria-disabled"), "true", "Apply is open before the box is ticked");
  await panel(page).getByRole("checkbox", { name: "I reviewed this revision" }).check();
  await write(() => apply.click());
  await expectPersisted(page, async () => {}, async () => {
    await go("/review");
    await gone(page, KNOWLEDGE[kind]);
  });
});

flow("review.activation", { server: "rw", parallel: true }, async ({ page, kind, phone, go, write }) => {
  const name = ACTIVATION[kind];
  // The register names the group in its own column (frame 0166): the row's link is the group's name alone.
  const group = name.replace(/^Skill /, "");
  const open = () => page.locator("main").getByRole("link", { name: group, exact: true }).first().click();
  const reset = () => go("/review/activation");
  // Register + inspector v2 (R4): beside the list the first group is shown until one is chosen; the detail is a group
  // opened on purpose (not that default), or the sheet or page dialog.
  const detail = ".rg-split:not([data-implicit]) > .rg-inspector,[role=dialog]";
  await reset();
  // The detail pattern: the inspector has a URL, takes focus on the phone, closes on Escape and Back,
  // and on desktop stays inside the viewport so its Approve button can be reached (B10).
  await expectDetailPattern(page, { open, reset, param: "group", phone, detail, checks: ["focus", "url", "escape", "back"] });
  await reset();
  await expectDetailPattern(page, { open, reset, param: "group", phone, detail, checks: ["viewport"] });

  await reset();
  await open();
  // The chosen group's inspector (on a desktop the first group's may still be on screen for a moment).
  const inspector = page.locator(".rg-inspector").filter({ has: page.getByRole("heading", { name: group, exact: true }) });
  const approve = inspector.getByRole("button", { name: /^approve/i });
  await approve.waitFor();
  assert.ok(await approve.isDisabled(), "Approve is enabled before the box is ticked");
  if (phone) await expectTargets(page, { scope: "[role=dialog]" });
  await inspector.getByRole("checkbox").check();
  assert.ok(!(await approve.isDisabled()), "Approve stays disabled after the box is ticked");
  await write(() => approve.click());
  await expectPersisted(page, async () => {}, async () => {
    await go("/review");
    await gone(page, `${name}?`);
  });
});

// A group can wait twice: its working files changed after a restore of it was requested. Each of the two rows
// has its own address (?group=<key>|<state>), the queue has an item for each, and an older link
// (?group=<key>&state=<state>) opens the row it names. Desktop only: one group, set up once.
flow("review.activation-twice", { server: "rw" }, async ({ page, phone, go, write }) => {
  if (phone) return;
  const ws = process.env.E2E_RW_WS;
  assert.ok(ws, "E2E_RW_WS names the write workspace");
  const group = "skill:claude/skill-5";
  const file = path.join(ws, ".claude", "skills", "skill-5", "SKILL.md");
  const row = (state) => `/review/activation?${new URLSearchParams({ group: `${group}|${state}` })}`;
  // Revision 2, approved by the owner's click, so revision 1 is a kept earlier revision.
  fs.appendFileSync(file, "\nRevision two of this skill.\n");
  await go(row("change"));
  const inspector = page.locator(".rg-inspector").filter({ has: page.getByRole("heading", { name: "claude/skill-5", exact: true }) });
  await inspector.getByRole("checkbox").check();
  await write(() => inspector.getByRole("button", { name: /^approve revision/i }).click());
  await page.waitForURL(/approved=/);
  // The restore request (what `activation.mjs request-restore` writes; no page makes one), then another edit.
  const { requestRestore } = await import("@dodd/activation");
  requestRestore(ws, { group, toRevision: 1 });
  fs.appendFileSync(file, "\nRevision three, not approved.\n");

  await go("/review?kind=activation");
  await eventually(async () => {
    const ids = await links(page).evaluateAll((as) => as.map((a) => new URL(a.href).searchParams.get("item")));
    assert.ok(ids.includes(`activation:${group}`) && ids.includes(`activation:${group}|restore`), `the queue has both: ${ids.join(" ")}`);
  });
  // While a page streams in, its hidden copy is in the document too: in the end one row is selected.
  const selected = (state, what) => eventually(async () => {
    const states = await page.locator(".ac-row[data-selected]").evaluateAll((els) => els.map((el) => el.dataset.state));
    assert.deepEqual(states, [state], what);
  });
  for (const [state, button] of [["change", /^approve revision/i], ["restore", /^approve restore/i]]) {
    await go(row(state));
    await page.locator(".rg-inspector").getByRole("button", { name: button }).first().waitFor();
    await selected(state, `the row of ${state}`);
    // The older form of the link opens the same row.
    await go(`/review/activation?${new URLSearchParams({ group, state })}`);
    await page.waitForURL((u) => u.searchParams.get("group") === `${group}|${state}`);
    await selected(state, `the older link for ${state}`);
  }
});

flow("review.lessons", { server: "rw" }, async ({ page, kind, phone, go, write }) => {
  const id = LESSON[kind];
  // Lesson approval moved from the Library to Review (Q84): the old Pending address still leads there.
  await go("/library/lessons?tab=pending");
  assert.equal(new URL(page.url()).pathname, "/review/lessons", `the old Pending address went to ${page.url()}`);
  // An older link names the lesson in its fragment (lessons.mjs printed it): it lands on that change.
  await go(`/library/lessons?tab=pending#${id}`);
  await page.waitForURL((u) => u.pathname === "/review/lessons" && u.searchParams.get("lesson") === id);
  await go(`/review/lessons?lesson=${id}`);
  const card = page.locator("section.ll-pending", { has: page.getByText(`Title of ${id}`) });
  const pending = () => page.locator(".rl-row").count();
  const before = await pending();
  const approve = card.getByRole("button", { name: /Approve change/ });
  assert.ok(await approve.isDisabled(), "Approve is enabled before the box is ticked");
  if (phone) await expectTargets(page, { scope: "main" });
  await card.getByRole("checkbox").check();
  await write(() => approve.click());
  await expectPersisted(page, async () => {}, async () => {
    const after = await pending();
    assert.equal(after, before - 1, `${after} lesson changes wait, expected ${before - 1}`);
  });
  if (id === "brand-new-lesson") {
    await go("/library/lessons?tab=lessons");
    assert.ok(await page.getByText(`Title of ${id}`).first().isVisible(), "a new lesson did not join the Lessons list");
  }
});
