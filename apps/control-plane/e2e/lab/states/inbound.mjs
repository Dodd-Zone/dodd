// P15, Inbound and its open record: three made-up sources as in frame 0045, one of them read only in part.
import { installSiblingPack } from "../../../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";
import { panel, settled } from "../../lib/record.mjs";

const PACK = "fx-inbound";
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
const SOURCES = [["mail", "Support mail"], ["github", "GitHub issues"], ["forms", "Partner forms"]];

// A source of repository records, with the columns that such a source's table has; the first is the open record of frame 0045.
const ISSUE = "ORBIT webhook retries exceed the rate limit";
const GITHUB = [
  row("acme/orbit-hooks#318", ISSUE, 48, { type: "issue" }),
  row("acme/atlas-web#142", "HELIX login loop on expired sessions", 72, { type: "pr-review", decision: { kind: "review-request", label: "Review requested" } }),
  row("acme/atlas-web#139", "Docs typo in the rate-limit page", 96, { type: "pr-mine" }),
];
const githubTable = (rows) => ({
  version: 1,
  order: "source",
  columns: [{ header: "#", mono: true }, { header: "Title", fill: true }, { header: "Kind" }, { header: "CI" }, { header: "Review" },
    { header: "State", dim: true, optional: true, hideWhenConstant: true }, { header: "Updated", numeric: true, dim: true, optional: true }],
  filters: [{ id: "", label: "All" }, { id: "review", label: "Awaiting my review" }],
  empty: "Nothing from GitHub.",
  items: Object.fromEntries(rows.map((r) => {
    const pr = r.type !== "issue";
    const kind = r.type === "pr-review" ? "review" : r.type === "pr-mine" ? "mine" : "issue";
    return [r.key, {
      group: r.key.split("#")[0], sort: r.age_iso, filters: kind === "review" ? ["", "review"] : [""],
      cells: [
        [{ text: `#${r.key.split("#")[1]}` }], [{ text: r.title, kind: "link", href: r.url }], [{ text: kind, kind: "chip" }],
        pr ? [{ text: "passing", kind: "chip", tone: "ok" }] : [], pr ? [{ text: "4 comments" }] : [],
        [{ text: "open" }], [{ text: r.age_iso, kind: "age" }],
      ],
      detail: pr ? undefined : {
        title: r.title,
        facts: [{ label: "Opened by", cells: [{ text: "partner-bot" }] }, { label: "Labels", cells: [{ text: "bug, rate-limit" }] }],
        blocks: [{ heading: "Message", text: "During traffic bursts, outbound webhook retries ignore the 429 Retry-After header and keep firing at full concurrency." }],
      },
    }];
  })),
});

// The mail source says more about each record, as frame 0045 shows one: its columns, a fact and the words of the message.
const tableOf = (rows) => ({
  version: 1,
  order: "source",
  columns: [{ header: "Subject", fill: true }, { header: "From" }, { header: "Mailbox", mono: true }],
  filters: [{ id: "", label: "All" }],
  empty: "Nothing waiting.",
  items: Object.fromEntries(rows.map((r) => [r.key, {
    group: "Open", sort: r.age_iso, filters: [""],
    cells: [[{ text: r.title }], [{ text: "A shop owner" }], [{ text: "support" }]],
    detail: {
      title: r.title.slice(0, 200), // the limit of a detail's title; the long state's row is longer
      facts: [{ label: "Shop", cells: [{ text: "Ashfield Books" }] }],
      blocks: [{ heading: "Message", text: "Two payouts of the same amount came in this morning, one minute apart.\n\nThe shop asks which of them is right before it books them." }],
    },
  }])),
});
/** The entry that hid a record: when it was archived, and the activity it had then. */
const archived = (at, activity) => ({ put }) => put(".dodd/inbound/archive.json", JSON.stringify({ "mail:m-2": { archivedAt: before(at), activityAt: before(activity) } }));

// A source that a provider reads comes with a pack: only there can one answer some rows and say that it could not read the rest.
const write = ({ ws, put }, rows = {}, sources = SOURCES) => {
  installSiblingPack(ws, PACK, "1.0.0");
  const pack = `packs/${PACK}`;
  put(`${pack}/dodd.pack.yaml`, `schema: dodd.pack/1\nid: ${PACK}\nversion: 1.0.0\npackApi: 1\nhost:\n  core: ">=0.41.0 <1.0.0"\ncontributions:\n  - { id: feed, type: provider, entry: provider.cjs }\n`);
  put(`${pack}/package.json`, JSON.stringify({ name: PACK }));
  put(`${pack}/provider.cjs`, PROVIDER);
  put(`${pack}/modules/${PACK}/dodd.module.yaml`, JSON.stringify({
    name: PACK,
    description: "Made-up sources for the states of Inbound.",
    dashboardProvider: { version: 1, entry: "../../provider.cjs" },
    contributes: { inbound: sources.map(([id, label]) => ({ id, label, reader: "provider", renderer: "provider" })) },
  }));
  const said = { mail: { rows: MAIL }, github: { rows: GITHUB }, forms: { rows: FORMS, error: "Only the first page of forms could be read.", detail: "page 2: timed out" }, ...rows };
  // Every row of a source with a table needs its item.
  said.mail = { ...said.mail, table: tableOf(said.mail.rows) };
  said.github = { ...said.github, table: githubTable(said.github.rows) };
  put(`${pack}/rows.json`, JSON.stringify(said));
  put("dodd.config.yaml", `moduleRoots: [${pack}/modules]\n`);
};
const WITH_ALERTS = [...SOURCES, ["alerts", "Release alerts"]];

export const P15 = {
  url: "/inbound",
  write: (kit) => write(kit),
  states: {
    default: { expect: ["Support mail", "GitHub issues", "Partner forms", PAYOUT, ISSUE, "orbit-hooks", /can't be read: Partner forms/, "read in part", FORM, "Answer the shop", "Review requested"] },
    // The open record of the frame: a record of a repository.
    "repository-record": { url: "/inbound?record=github%3Aacme%2Forbit-hooks%23318", expect: ["Repository", "acme/orbit-hooks", "#318", "Issue", "Opened by", "Make a task", "Open at GitHub issues"] },
    "own-pull-request": { url: "/inbound?record=github%3Aacme%2Fatlas-web%23139", expect: ["acme/atlas-web", "#139", "Your pull request", "Make a task"] },
    "source-partly": "the same as default: the frame's usual page has one source that was read only in part",
    "source-failed": { write: (kit) => write(kit, { alerts: { rows: [], cached: false, error: "The token was refused." } }, WITH_ALERTS), expect: [/can't be read: .*Release alerts/, PAYOUT] },
    promoted: {
      url: "/inbound?record=mail%3Am-2",
      change: ({ put }) => put("content/tasks/T-0900-payout-day.md", "---\nid: T-0900\ntitle: Answer the question about the payout day\nstatus: todo\nsource: \"inbound:mail:m-2\"\ncreated: 2026-12-22T09:00:00.000Z\nupdated: 2026-12-22T09:00:00.000Z\n---\n"),
      expect: ["Answer the question about the payout day", "Open T-0900", "Archive in Dodd"],
      never: "Make a task",
    },
    record: { url: open, expect: ["Ashfield Books", "Make a task", "Archive in Dodd", "A task gets a copy of its text and a link back. Archiving hides it here and in Review until it shows new activity. Nothing changes at the source.", "Open at Support mail"] },
    returned: { url: "/inbound?record=mail%3Am-2", change: archived(48, 50), expect: ["Returned", "You archived it earlier. The source shows new activity, so it is back."] },
    archived: { url: "/inbound?status=archived&record=mail%3Am-2", change: archived(1, 5), expect: ["Archived", "Restore", "Restoring puts it back in the list."] },
    "no-sources": { write: ({ put }) => put("dodd.config.yaml", "moduleRoots: []\n"), expect: "No sources are connected yet", never: "Nothing arrived" },
    // The settings say where the packs are: without them no source is known, which is not the same as none.
    "settings-damaged": { change: ({ put }) => put("dodd.config.yaml", "moduleRoots: [\n"), expect: /can't be read: Inbound sources/, never: ["No sources are connected yet", "Nothing arrived"] },
    "record-unknown": { url: open, change: ({ put }) => put("dodd.config.yaml", "moduleRoots: [\n"), expect: "This record can't be read", never: "No source sends this record any more" },
    "task-fails": {
      url: open,
      act: async ({ page }) => {
        await page.route("**/api/inbound/promote", (route) => route.fulfill({ status: 409, json: { error: "locked", reason: "busy" } }));
        await settled(page);
        await button(page, "Make a task").press("Enter");
      },
      expect: "No task was made: something else is writing tasks.",
    },
    "tasks-unread": {
      url: open,
      // The damaged file names an item: it may be this record's task.
      change: ({ put }) => put("content/tasks/T-0901-damaged.md", "---\nid: T-0901\n<<<<<<< ours\nsource: \"inbound:mail:m-1\"\n=======\ntitle: b\n>>>>>>> theirs\n---\n"),
      expect: ["This record may have a task already: not all tasks can be read. Repair what Details names before you make another one.", "Make a task"],
    },
    loading: { hold: PAYOUT, expect: "Loading records", never: PAYOUT },
    empty: { write: (kit) => write(kit, { mail: { rows: [] }, github: { rows: [] }, forms: { rows: [] } }), expect: "Nothing arrived" },
    "no-match": { url: "/inbound?q=nothing-like-it", expect: ["No records match these filters", "Clear filters"] },
    "source-unreadable": { change: ({ put }) => put(".dodd/inbound/archive.json", "{ half"), expect: [/can't be read: .*Inbound archive/, PAYOUT] },
    unreadable: "not on this page: no one file holds it, and a source that can't be read is named beside the others (source-failed)",
    "old-data": "not on this page: it is read again only after a change or Retry, and a source that then fails is named (source-partly)",
    "unknown-record": { url: "/inbound?record=mail%3Anever-there", expect: "No source sends this record any more. It may have been closed or deleted there." },
    long: { write: (kit) => write(kit, { mail: { rows: [row("m-1", `${"A subject line that somebody wrote without ever taking a breath ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`, 1)] } }), url: open, expect: "A subject line that somebody wrote" },
    one: { write: (kit) => write(kit, { mail: { rows: MAIL.slice(0, 1) }, github: { rows: [] }, forms: { rows: [] } }), expect: PAYOUT, never: [FORM, ISSUE] },
    many: { write: (kit) => write(kit, { mail: { rows: Array.from({ length: 150 }, (_, i) => row(`n-${i}`, `Mail ${i + 1} of many`, i + 1)) } }), expect: ["Show 50 more", /can.t be read: Partner forms/] },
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
