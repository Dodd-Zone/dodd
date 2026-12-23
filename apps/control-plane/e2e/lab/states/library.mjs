// P22, the Library and its open document: the documents of frame 0058.
import { idOf, writeDocument, writeLibrary, writeNote } from "../../fixtures/library.mjs";

const at = (id) => `/library?item=${encodeURIComponent(id)}`;
const NEWEST = "Content health 14";
const panel = (page) => page.locator(".c-inspector");
const learning = (kit, name, title, text) => writeDocument(kit.ws, `vault/learnings/${name}/README.md`, { title, date: "2026-12-20" }, `# ${title}\n\n${text}`, 3600_000);
const opened = (name) => at(`vault/learnings/${name}/README.md`);

export const P22 = {
  url: "/library",
  write: ({ ws }) => writeLibrary(ws),
  states: {
    default: { expect: [NEWEST, "Audit the ATLAS payout rounding"] },
    // Opening a report marks it read.
    "unread-report": { once: true, url: at(idOf.report(14)), expect: "The quarterly zanzibar check found nothing." },
    "item-gone": { url: at("vault/never/README.md"), expect: "This document no longer exists. It was moved, renamed or deleted." },
    image: "waits for the new panel (RD-61): today a picture that lies beside its document is not found",
    code: { change: (kit) => learning(kit, "some-code", "Replay a dead letter", `\`\`\`js\nexport async function replay(event) {\n  const answer = await send(event, { retries: 3, waitMs: 250 });\n  if (!answer.ok) throw new Error("the partner did not answer");\n}\n\`\`\`\n\nRun it with \`node replay.mjs\`.`), url: opened("some-code"), expect: "the partner did not answer" },
    "large-file": { change: (kit) => learning(kit, "a-large-one", "Every payout of the year", Array.from({ length: 4000 }, (_, i) => `- Payout ${i + 1} went out on time.`).join("\n")), url: opened("a-large-one"), expect: "Payout 1 went out on time." },
    "broken-link": { url: at(idOf.mission("2026-12-01-payout-audit")), expect: "never-written" },
    "newer-file": {
      once: true,
      url: at(idOf.note("2026-12-20-reverse-charge")),
      act: async ({ page, ws, atNow }) => {
        await panel(page).getByRole("button", { name: "Edit", exact: true }).click();
        await page.locator("textarea.ie-body").fill("Does the invoice need the number printed? The accountant says yes.");
        atNow(() => writeNote(ws, "2026-12-20-reverse-charge", "Ask about reverse charge", "Changed by an agent."));
        await page.locator(".ie").getByRole("button", { name: "Save", exact: true }).click();
      },
      expect: "Not saved: the note changed on the disk meanwhile.",
    },
    "search-fails": { url: "/library?q=zanzibar", before: (page) => page.route("**/api/search?*", (route) => route.fulfill({ status: 500, body: "{}" })), expect: "The text of documents can't be searched now." },
    loading: { hold: NEWEST, expect: "Loading documents", never: NEWEST },
    empty: "not on this page: the instructions of Dodd's own jobs always stand here",
    "no-match": { url: "/library?q=nothing-like-it&type=report", expect: ["No documents match these filters", "Clear filters"] },
    "source-unreadable": { change: ({ block }) => block("content/vault"), expect: ["Some of this page can't be read: content/vault", NEWEST] },
    unreadable: { cut: NEWEST, expect: ["Documents can't be read", "Retry"], never: NEWEST },
    "old-data": {
      change: ({ block }) => block("content/vault"),
      act: async ({ page, loseRefresh }) => { await loseRefresh(NEWEST); await page.getByRole("button", { name: "Retry" }).first().press("Enter"); },
      expect: ["Documents can't be read now. These are the ones from before.", NEWEST],
    },
    "unknown-record": "the same as item-gone",
    long: { change: (kit) => learning(kit, "a-long-one", `${"A document whose title goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`, "Text."), url: opened("a-long-one"), expect: "A document whose title goes on" },
    one: "not on this page: the instructions of Dodd's own jobs always stand here",
    many: { change: (kit) => { for (let i = 1; i <= 400; i++) learning(kit, `more-${i}`, `Learning ${i} of many`, "Text."); }, expect: "Show 50 more" },
    "change-fails": "the same as newer-file",
    offline: {
      url: at(idOf.note("2026-12-20-reverse-charge")),
      act: async ({ page, ctx }) => {
        await panel(page).getByRole("button", { name: "Edit", exact: true }).click();
        await page.locator("textarea.ie-body").fill("The accountant says yes.");
        await ctx.setOffline(true);
        await page.locator(".ie").getByRole("button", { name: "Save", exact: true }).click();
      },
      expect: /Not saved/,
    },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
