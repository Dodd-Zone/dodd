// S03, the command palette of frame 0066, opened over the jobs: a page whose own words are none of those the states expect.
import { writeTasks } from "../../fixtures/tasks.mjs";

const box = (page) => page.getByRole("dialog", { name: "Search and commands" });
const option = (words) => (page) => page.locator("#palette [role=option]", { hasText: words });

/** Opened by the keys, or from More on a phone, with these words in the field. */
const typed = (words) => async ({ page, eventually }) => {
  if (page.viewportSize().width <= 760) {
    await page.locator('.dodd-phone-tabs [data-action="more"]').click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /search/i }).click();
    await box(page).waitFor();
  // The keys are heard a moment after the page is drawn, so they are pressed until the box is there.
  } else await eventually(async () => {
    await page.keyboard.press("Control+k");
    await box(page).waitFor({ timeout: 1000 });
  });
  await page.locator("#palette-input").fill(words);
};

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
    commands: { act: typed(">"), expect: option("Turn single-key shortcuts") },
  },
};
