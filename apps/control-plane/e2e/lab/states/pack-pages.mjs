// P31, the pages that packs bring: the ones of frame 0065.
import fs from "node:fs";
import path from "node:path";
import { damageSnapshot, MAIL, writeLetters, writePackPages, writeSnapshot } from "../../fixtures/pack-pages.mjs";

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
    "no-match": "waits for the rows of a source, which Inbound builds (RD-57)",
    "source-unreadable": { url: at("fx-mail/letters"), expect: "Parcels" },
    unreadable: { change: ({ ws }) => damageSnapshot(ws), expect: ["Mail today can't be read", "Retry"], never: "has not written this page yet" },
    "old-data": {
      once: true,
      act: async ({ page, ws }) => { damageSnapshot(ws); await page.getByRole("button", { name: "Reload", exact: true }).press("Enter"); },
      expect: ["Mail today can't be read now. This is from before.", DOCUMENT("Three letters since yesterday")],
    },
    "unknown-record": { url: at("never/today"), expect: "There is no page “today” in a pack “never”." },
    long: { change: ({ put, ws }) => put(MAIL, fs.readFileSync(path.join(ws, MAIL), "utf8").replace("label: Mail today", `label: ${LONG}`)), expect: /^A page whose name goes on/ },
    one: { change: ({ ws }) => writeLetters(ws, 1), url: at("fx-mail/half"), expect: "The invoice for December", never: "Two books are due" },
    many: { change: ({ ws }) => writeLetters(ws, 300), url: at("fx-mail/half"), expect: "Letter number 40" },
    "change-fails": "not on this page: nothing on it changes anything",
    offline: "not on this page: nothing on it changes anything, and a page that is open already is read again only by Reload",
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
