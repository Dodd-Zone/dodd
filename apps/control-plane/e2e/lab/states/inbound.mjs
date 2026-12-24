// P15, Inbound and its open record: two made-up sources as in frame 0045, one of them read only in part.
import { panel, settled } from "../../lib/record.mjs";

const NOW = "2026-12-22T14:00:00.000Z";
const before = (hours) => new Date(Date.parse(NOW) - hours * 3600_000).toISOString();
const PAYOUT = "A payout arrived twice for a new shop";
const FORM = "Partner form: a second contact for the Ashfield account";
const open = "/inbound?record=mail%3Am-1";
const button = (page, name) => panel(page).getByRole("button", { name, exact: true });
const archive = async (page) => {
  await settled(page); // the panel refuses a press right after it appeared
  await button(page, "Archive in Dodd").press("Enter");
};

// One module reads every source from one file, so a state says what each source answers.
const PROVIDER = `exports.version = 1;
const read = (id) => {
  const all = JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "rows.json"), "utf8"));
  return { cached: true, fetchedAt: ${JSON.stringify(before(0.07))}, ...all[id] };
};
exports.createDashboardProvider = () => ({ readSource: async (id) => read(id), cachedSource: read });
`;
const row = (key, title, hours, more) => ({ key, type: "item", title, age_iso: before(hours), url: `https://example.invalid/item/${key}`, ...more });
const MAIL = [
  row("m-1", PAYOUT, 1, { decision: { kind: "owner-question", label: "Answer the shop" }, meta: { project: "NOVA" } }),
  row("m-2", "Question about the payout day in the week of the holidays", 5),
  row("m-3", "The invoice of November shows the old address", 26),
];
const FORMS = [row("f-1", FORM, 3), row("f-2", "Partner form: a new shop asks for a test account", 49)];
const SOURCES = [["mail", "Support mail"], ["forms", "Partner forms"]];

const write = ({ put }, rows = {}, sources = SOURCES) => {
  put("dodd.config.yaml", "moduleRoots: [modules]\n");
  put("modules/inbox-sources/provider.cjs", PROVIDER);
  put("modules/inbox-sources/dodd.module.yaml", JSON.stringify({
    name: "inbox-sources",
    description: "Made-up sources for the states of Inbound.",
    dashboardProvider: { version: 1, entry: "provider.cjs" },
    contributes: { inbound: sources.map(([id, label]) => ({ id, label, reader: "provider", renderer: "provider" })) },
  }));
  put("modules/inbox-sources/rows.json", JSON.stringify({
    mail: { rows: MAIL },
    forms: { rows: FORMS, error: "Only the first page of forms could be read.", detail: "page 2: timed out" },
    ...rows,
  }));
};
const WITH_ALERTS = [...SOURCES, ["alerts", "Release alerts"]];

export const P15 = {
  url: "/inbound",
  write: (kit) => write(kit),
  states: {
    default: { expect: ["Support mail", "Partner forms", PAYOUT, FORM, "Owner decision"] },
    "source-partly": { expect: ["Partner forms: read in part", "read in part", FORM] },
    "source-failed": { write: (kit) => write(kit, { alerts: { rows: [], cached: false, error: "The token was refused." } }, WITH_ALERTS), expect: [/can't be read: .*Release alerts/, PAYOUT] },
    promoted: "waits for the second pull request of RD-57: the record has no button for a task yet",
    record: { url: open, expect: ["Archive in Dodd", "Hides it here and in Review until it shows new activity. Nothing changes at the source.", "Open at Support mail"] },
    loading: { hold: PAYOUT, expect: "Loading records", never: PAYOUT },
    empty: { write: (kit) => write(kit, { mail: { rows: [] }, forms: { rows: [] } }), expect: "Nothing arrived" },
    "no-match": { url: "/inbound?q=nothing-like-it", expect: ["No records match these filters", "Clear filters"] },
    "source-unreadable": { change: ({ put }) => put(".dodd/inbound/archive.json", "{ half"), expect: [/can't be read: Inbound archive/, PAYOUT] },
    unreadable: "not on this page: no one file holds it, and a source that can't be read is named beside the others (source-failed)",
    "old-data": "not on this page: it is read again only after a change or Retry, and a source that then fails is named (source-partly)",
    "unknown-record": { url: "/inbound?record=mail%3Anever-there", expect: "No source sends this record any more. It may have been closed or deleted there." },
    long: { write: (kit) => write(kit, { mail: { rows: [row("m-1", `${"A subject line that somebody wrote without ever taking a breath ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`, 1)] } }), url: open, expect: "A subject line that somebody wrote" },
    one: { write: (kit) => write(kit, { mail: { rows: MAIL.slice(0, 1) }, forms: { rows: [] } }), expect: PAYOUT },
    many: { write: (kit) => write(kit, { mail: { rows: Array.from({ length: 150 }, (_, i) => row(`n-${i}`, `Mail ${i + 1} of many`, i + 1)) } }), expect: "Show 50 more" },
    "change-fails": {
      url: open,
      act: async ({ page }) => {
        await page.route("**/api/inbound/archive", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } }));
        await archive(page);
      },
      expect: "Not archived: The file is locked",
    },
    offline: { url: open, act: async ({ page, ctx }) => { await settled(page); await ctx.setOffline(true); await button(page, "Archive in Dodd").press("Enter"); }, expect: "The dashboard did not answer." },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
