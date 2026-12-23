// S03, the command palette of frame 0066, opened over the jobs: a page whose own words are none of those the states expect.
import { writeTasks } from "../../fixtures/tasks.mjs";

const box = (page) => page.getByRole("dialog", { name: "Search and commands" });
const option = (words) => (page) => page.locator("#palette [role=option]", { hasText: words });

/** Opened by the keys, or from More on a phone, with these words in the field. */
const typed = (words) => async ({ page }) => {
  if (page.viewportSize().width <= 760) {
    await page.locator('.dodd-phone-tabs [data-action="more"]').click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /search/i }).click();
  } else await page.keyboard.press("Control+k");
  await box(page).waitFor();
  await page.locator("#palette-input").fill(words);
};

function write({ ws, put }) {
  writeTasks(ws);
  put("content/projects/atlas/project.yaml", "key: ATLAS\nname: Atlas payments\n");
  put("content/missions/payouts-reliability/README.md", "---\ntitle: Payouts reliability\nstatus: active\nproject: ATLAS\n---\n\n# Payouts reliability\n");
  put("content/roadmaps/payments-2027/README.md", "---\ntype: roadmap\ntitle: Payments 2027\n---\n");
}

export const S03 = {
  url: "/system?tab=jobs",
  write,
  states: {
    default: { act: typed("pay"), expect: option("Payouts reliability") },
    "empty-query": { act: typed(""), expect: (page) => page.locator('#palette [role=group][aria-label="Go to"]') },
    "nothing-found": { act: typed("nothing-like-it"), expect: "No matches. Try fewer words, or # to search tasks." },
    "source-unreadable": {
      change: ({ put }) => put("content/projects/broken/project.yaml", "key: ["),
      act: typed("pay"),
      expect: "Some of this can't be searched: Projects",
    },
    tags: { act: typed("#gateway"), expect: option("Rotate staging gateway signing secret") },
    commands: { act: typed(">"), expect: option("Turn single-key shortcuts") },
  },
};
