// S03, the command palette of frame 0066, opened over the jobs: a page whose own words are none of those the states expect.
import { writeTask, writeTasks } from "../../fixtures/tasks.mjs";

const box = (page) => page.getByRole("dialog", { name: "Search and commands" });
const option = (words) => (page) => page.locator("#palette [role=option]", { hasText: words });

/** Opened by the keys, or from More on a phone, with these words in the field. `first` runs when it is open and nothing is typed yet. */
const typed = (words, first) => async ({ page, ctx, eventually }) => {
  if (page.viewportSize().width <= 760) {
    await page.locator('.dodd-phone-tabs [data-action="more"]').click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /search/i }).click();
    await box(page).waitFor();
  // The keys are heard a moment after the page is drawn, so they are pressed until the box is there.
  } else await eventually(async () => {
    await page.keyboard.press("Control+k");
    await box(page).waitFor({ timeout: 1000 });
  });
  await first?.({ page, ctx });
  await page.locator("#palette-input").fill(words);
};

const names = (answer) => ({ page }) => page.route("**/api/names**", answer);
const LONG = `Payouts ${"that go on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(4)}`;
const mission = (slug, title) => [`content/missions/${slug}/README.md`, `---\ntitle: ${title}\nstatus: active\nproject: ATLAS\n---\n\n# ${title}\n`];

function write({ ws, put }) {
  writeTasks(ws);
  put("content/projects/atlas/project.yaml", "version: 1\nkey: ATLAS\nname: Atlas payments\nstatus: active\n");
  put("content/missions/payouts-reliability/README.md", "---\ntitle: Payouts reliability\nstatus: active\nproject: ATLAS\n---\n\n# Payouts reliability\n");
  put("content/roadmaps/payments-2027/README.md", "---\ntype: roadmap\ntitle: Payments 2027\n---\n");
}

export const S03 = {
  url: "/system?tab=jobs",
  write,
  states: {
    default: { act: typed("pay"), expect: option("Payouts reliability") },
    "empty-query": { act: typed(""), expect: (page) => page.locator('#palette [role=group][aria-label="Go to"]') },
    // The second sentence is for a workspace in which a part can't be searched: the made-up one has a damaged job.
    "nothing-found": { act: typed("nothing-like-it"), expect: (page) => page.locator("#palette").getByText(/No matches\. Try fewer words|Nothing found in what can be searched/) },
    "source-unreadable": {
      change: ({ put }) => put("content/projects/broken/project.yaml", "key: ["),
      act: typed("pay"),
      expect: "Some of this can't be searched: Projects",
    },
    tags: { act: typed("#gateway"), expect: option("Rotate staging gateway signing secret") },
    slow: { act: typed("pay", names(() => {})), expect: (page) => page.locator("#palette [role=status]", { hasText: "Searching…" }), never: "Payouts reliability" },
    failed: {
      act: typed("pay", names((route) => route.fulfill({ status: 500, json: { error: "The search isn't available; see the dashboard log." } }))),
      expect: ["The search can't be asked: The search isn't available; see the dashboard log.", (page) => box(page).getByRole("button", { name: "Retry" })], never: "No matches",
    },
    offline: { act: typed("pay", ({ ctx }) => ctx.setOffline(true)), expect: ["The search can't be asked: The dashboard did not answer.", (page) => box(page).getByRole("button", { name: "Retry" })], never: "No matches" },
    long: {
      change: ({ ws, put }) => { writeTask(ws, 900, { key: "ATLAS-900", title: LONG, project: "ATLAS" }); put(...mission("payouts-long", LONG)); },
      act: typed("payouts that"), expect: [option("ATLAS-900"), (page) => page.locator('#palette [role=group][aria-label="Missions"]')],
    },
    many: {
      change: ({ ws, put }) => { for (let i = 1; i <= 40; i++) { writeTask(ws, 900 + i, { key: `ATLAS-${900 + i}`, title: `Check payout ${i} of many`, project: "ATLAS" }); put(...mission(`payout-part-${i}`, `Payout part ${i}`)); put(`content/roadmaps/payout-${i}/README.md`, `---\ntype: roadmap\ntitle: Payout plan ${i}\n---\n`); } },
      act: typed("payout"), expect: [/^Tasks · 6 of \d+$/, /^Missions · 6 of 4\d$/, /^Roadmaps · 6 of 40$/],
    },
    commands: { act: typed(">"), expect: option("Turn single-key shortcuts") },
  },
};
