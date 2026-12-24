// P12, the Roadmaps list: the fourteen roadmaps of frame 0061.
import { slugOf, writeRoadmaps } from "../../fixtures/roadmaps.mjs";

const config = ({ put }) => put("dodd.config.yaml", "moduleRoots: []\n");
const own = (title) => `content/roadmaps/${slugOf(title)}/roadmap.yaml`;
const roadmap = ({ put }, slug, title, steps = 3) => {
  put(`content/roadmaps/${slug}/README.md`, `---\ntype: roadmap\ntitle: ${title}\n---\n`);
  put(`content/roadmaps/${slug}/streams/s1.yaml`, `stream: s1\ntitle: Stream 1\nphases:\n  - id: "1"\n    title: Work\n    items:\n${Array.from({ length: steps }, (_, i) => `      - { step: "1.${i + 1}", title: Step ${i + 1}, status: ${i ? "todo" : "doing"} }\n`).join("")}`);
};

export const P12 = {
  url: "/roadmaps",
  write: ({ ws }) => writeRoadmaps(ws),
  states: {
    default: { expect: ["Payments 2027", "Drifting: 3 steps", "Exports v2"] },
    drifting: { url: "/roadmaps?q=payments", expect: ["Payments 2027", "Drifting: 3 steps"], never: "Exports v2" },
    "no-project": "waits for the project of a roadmap (RD-76)",
    "closed-by-hand": { change: ({ put }) => put(own("Metrics store"), "title: Metrics store\nstatus: complete\nclosed: 2026-12-19\n"), url: "/roadmaps?status=complete", expect: ["Metrics store", "Ledger archive"], never: "Payments 2027" },
    "broken-file": { change: ({ put }) => put(own("Exports v2"), "title: [\n"), expect: ["1 roadmap can't be read: exports-v2", "Payments 2027"] },
    loading: { hold: "Payments 2027", expect: "Loading roadmaps", never: "Payments 2027" },
    empty: { write: config, expect: "No roadmaps yet" },
    "no-match": { url: "/roadmaps?q=nothing-like-it", expect: ["No roadmaps match these filters", "Clear filters"] },
    "source-unreadable": "waits for a word in the list where a stream or the tasks can't be read (RD-56)",
    unreadable: { cut: "Payments 2027", expect: ["Roadmaps can't be read", "Retry"], never: "Payments 2027" },
    "old-data": {
      change: ({ put }) => put(own("Exports v2"), "title: [\n"),
      act: async ({ page, loseRefresh }) => { await loseRefresh("Payments 2027"); await page.getByRole("button", { name: "Retry" }).press("Enter"); },
      expect: ["Roadmaps can't be read now. These are the ones from before.", "Payments 2027"],
    },
    "unknown-record": { url: "/roadmaps/no-such-plan", expect: ["No roadmap called “no-such-plan”", "All roadmaps"], never: "Payments 2027" },
    long: { change: (kit) => roadmap(kit, "a-long-one", `${"A roadmap whose title goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`, 340), url: "/roadmaps?status=all", expect: ["A roadmap whose title goes on", "Ledger archive"] },
    one: { write: (kit) => { config(kit); roadmap(kit, "the-only-one", "The only roadmap"); }, expect: "The only roadmap" },
    many: { change: (kit) => { for (let i = 1; i <= 120; i++) roadmap(kit, `more-${i}`, `Roadmap ${i} of many`); }, expect: "Show 50 more" },
    "change-fails": "not on this page: nothing is changed here",
    offline: "waits for a word on a lost connection in the page kit (RD-27)",
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
