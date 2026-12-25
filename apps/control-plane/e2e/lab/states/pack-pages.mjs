// P31, the pages that packs bring: the ones of frame 0065.
import fs from "node:fs";
import path from "node:path";
import { damageSnapshot, MAIL, writeBills, writeFolders, writeLetters, writePackPages, writeSnapshot } from "../../fixtures/pack-pages.mjs";

const at = (page) => `/packs/${page}`;
const DOCUMENT = (words) => (page) => page.frameLocator(".dodd-document-frame iframe").getByText(words);
const LONG = `${"A page whose name goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`;

export const P31 = {
  url: at("fx-mail/today"),
  write: ({ ws }) => writePackPages(ws),
  states: {
    default: { expect: ["What arrived since yesterday, and what asks for an answer.", DOCUMENT("Three letters since yesterday")] },
    "no-snapshot": { change: ({ ws }) => writeSnapshot(ws, null), expect: "Mail has not written this page yet. It shows here as soon as the pack does." },
    "pack-off": { url: at("fx-away/list"), expect: "This pack is turned off. It keeps its settings, caches and history" },
    "source-missing": { url: at("fx-mail/half"), expect: ["Some of this page is missing. It may be in a pack that doesn't run.", "Two books are due"] },
    "unknown-page": { url: at("fx-mail/never"), expect: "There is no page “never” in a pack “fx-mail”." },
    sources: { url: at("fx-mail/letters"), expect: ["Letters", "Two books are due", "Parcels"] },
    "one-page": { url: at("fx-one/board"), expect: "One page has not written this page yet.", never: "Mail today" },
    "long-document": { change: ({ ws }) => writeSnapshot(ws, `<h2>A long digest</h2>${"<p>A line of the digest, with a few words in it.</p>".repeat(80)}`), expect: DOCUMENT("A long digest") },
    loading: "not on this page: the page is made from two files of this PC before the answer goes out",
    empty: { url: at("fx-mail/none"), expect: ["Nothing to show. What belongs on this page may be in a pack that doesn't run.", "Look in Versions and updates"] },
    "no-match": { url: at("fx-mail/half?q=nothing-like-it"), expect: ["No records match these filters", "Clear filters"] },
    "source-unreadable": { url: at("fx-mail/letters?tab=fx-torn"), expect: "Parcels can't be read, so its records are missing here. Retry, or wait until it is fetched again.", never: ["Two books are due", "match these filters"] },
    "source-never-read": { change: ({ ws }) => fs.rmSync(path.join(ws, ".dodd/cache/fx-torn.json")), url: at("fx-mail/letters?tab=fx-torn"), expect: "Parcels was not fetched yet, so its records are missing here. Retry, or wait until it is fetched.", never: ["Two books are due", "Parcels · 0", "match these filters"] },
    "source-old": { change: ({ ws }) => { const file = path.join(ws, ".dodd/cache/fx-letters.json"); fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), fetchedAt: new Date(Date.now() - 12 * 86_400_000).toISOString() })); }, url: at("fx-mail/letters?tab=fx-letters"), expect: ["Two books are due", "fetched 12 days ago"] },
    "source-fetch-failed": { change: ({ put }) => put(".dodd/cache/fx-letters.status.json", JSON.stringify({ state: "failed", at: new Date().toISOString(), reason: "the mailbox did not answer" })), url: at("fx-mail/letters?tab=fx-letters"), expect: ["Two books are due", "last fetch failed", "the mailbox did not answer"] },
    "source-in-part": { change: ({ ws }) => writeBills(ws, { error: "Only the first page could be read.", detail: "page 2: timed out" }), url: "/system", expect: ["Bills can only be read in part, so records may be missing here.", "The bill for water"] },
    "under-jobs": { url: "/system?row=fx-bills:bill-1", expect: ["The bill for water", "A made-up letter."] },
    open: { url: at("fx-mail/letters?row=fx-letters:letter-1"), expect: ["Two books are due", "A made-up letter."] },
    filtered: { url: at("fx-mail/letters?tab=fx-letters&filter=answer"), expect: "The invoice for December", never: "Two books are due" },
    unreadable: { change: ({ ws }) => damageSnapshot(ws), expect: ["Mail today can't be read", "Retry"], never: "has not written this page yet" },
    "old-data": {
      once: true,
      act: async ({ page, ws }) => { damageSnapshot(ws); await page.getByRole("button", { name: "Reload", exact: true }).press("Enter"); },
      expect: ["Mail today can't be read now. This is from before.", DOCUMENT("Three letters since yesterday")],
    },
    "unknown-record": { url: at("never/today"), expect: "There is no page “today” in a pack “never”." },
    long: { change: ({ put, ws }) => put(MAIL, fs.readFileSync(path.join(ws, MAIL), "utf8").replace("label: Mail today", `label: ${LONG}`)), expect: /^A page whose name goes on/ },
    one: { change: ({ ws }) => writeLetters(ws, 1), url: at("fx-mail/half"), expect: "The invoice for December", never: "Two books are due" },
    many: { change: ({ ws }) => writeFolders(ws), url: at("fx-mail/letters"), expect: ["all projects", "Project 0", "branch-1", "Show 50 more"], never: "branch-700" },
    "many-no-match": { change: ({ ws }) => writeFolders(ws), url: at("fx-mail/letters?q=nothing-like-it"), expect: ["No records match these filters", "Clear filters"], never: "all projects" },
    "many-open": { change: ({ ws }) => writeFolders(ws), url: at("fx-mail/letters?row=fx-letters:folder-14"), expect: ["branch-15", "C:/made-up/a-folder-with-a-long-name/project-0/branch-15", "Pull request", "#15"] },
    "change-fails": "not on this page: nothing on it changes anything",
    offline: "not on this page: nothing on it changes anything, and a page that is open already is read again only by Reload",
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
