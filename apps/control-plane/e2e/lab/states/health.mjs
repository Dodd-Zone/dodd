// P24, Health of the Knowledge: something wrong for every check, as in frame 0060.
import path from "node:path";
import { ATLAS, WRONG, writeHealth, writeSound } from "../../fixtures/health.mjs";

const at = (check) => `/library/health?problem=${check}`;
const [UNREAD, LINKS, STATUS] = ["Unread reports older than 7 days", "Broken wiki-links", "Missions without a valid status"];
/** A check beside the list. Its title alone stands in the list, too. */
const panel = (words) => (page) => page.locator(".dodd-panel").getByText(words);
const sound = ({ ws }) => writeSound(ws);
const mission = (title, text, status = "active") => ({ put }) => put(ATLAS, `---\ntitle: ${title}\nstatus: ${status}\n---\n${text}\n`);
const LONG = `${"A mission whose name goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`;

export const P24 = {
  url: "/library/health",
  write: ({ ws, root }) => writeHealth(ws, path.join(root, "outside")),
  states: {
    default: { expect: ["Needs you", "Agents can fix", "For information", ...WRONG.map(([, title]) => title)], never: "Could not run" },
    "all-healthy": { write: sound, expect: "Nothing is wrong", never: UNREAD },
    "group-1": { url: at("reports-unread"), expect: [panel("You read them or mark them read in the Library."), panel("Weekly review of ATLAS"), "All unread reports"] },
    "group-2": { url: at("wiki-links"), expect: [panel("Who fixes it"), panel("ATLAS payments")] },
    "group-3": { url: at("known-issues"), expect: [panel("The monthly maintenance asks whether to close them."), panel("The ORBIT build is slow")] },
    // The fourth, the checks that find nothing, is not in the list on purpose. A link to one of them stays good.
    "group-4": { write: sound, url: at("wiki-links"), expect: [panel("Nothing is wrong here."), panel("Clean")] },
    "group-closed": { act: ({ page }) => page.locator(".dodd-disclosure > summary").filter({ hasText: "Agents can fix" }).press("Enter"), expect: ["Agents can fix", UNREAD], never: LINKS },
    "check-failed": { change: ({ block }) => block("content/missions"), expect: ["Some of this page can't be read: missions", "4 could not run", "Could not run", UNREAD] },
    "check-failed-open": { url: at("wiki-links"), change: ({ block }) => block("content/missions"), expect: panel("This check could not run, so what is affected is not known.") },
    "read-in-part": { change: mission("[", "See [[orbit-plan]]."), expect: ["May be incomplete", /^at least \d/] },
    loading: { hold: UNREAD, expect: "Loading checks", never: UNREAD },
    empty: "the same as all-healthy",
    "no-match": "not on this page: nothing is searched or filtered here",
    "source-unreadable": "the same as check-failed",
    unreadable: { cut: UNREAD, expect: ["Checks can't be read", "Retry"], never: UNREAD },
    "old-data": {
      change: ({ block }) => block("content/missions"),
      act: async ({ page, loseRefresh }) => { await loseRefresh(UNREAD); await page.getByRole("button", { name: "Retry" }).first().press("Enter"); },
      expect: ["Checks can't be read now. These are the ones from before.", UNREAD],
    },
    "unknown-record": { url: at("no-such-check"), expect: /^No check called “no-such-check”/ },
    long: { url: at("wiki-links"), change: mission(LONG, `See [[${"a-name-without-a-place-to-break-".repeat(6)}]].`), expect: panel("A mission whose name goes on") },
    one: { write: (kit) => { sound(kit); mission("ATLAS payments", "Text.", "nonsense")(kit); }, expect: STATUS, never: LINKS },
    many: { url: at("wiki-links"), change: mission("ATLAS payments", Array.from({ length: 207 }, (_, i) => `[[gone-${i + 1}]]`).join("\n")), expect: panel("The first 200 are shown, 7 more are not.") },
    "change-fails": "not on this page: nothing is changed here",
    offline: { act: async ({ page, ctx }) => { await ctx.setOffline(true); await page.getByRole("link", { name: UNREAD }).press("Enter"); }, expect: "Dodd isn't answering. If it doesn't come back in a minute, start Dodd again.", never: "This check can't be read" },
    "read-only": "not on this page: nothing is changed here",
  },
};
