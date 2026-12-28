// A workspace with packs that bring pages (/packs/<pack>/<page>, row P31): a page that the pack writes itself, pages of its sources, one
// pack with a single page, and one that is off. Made-up names only.
import fs from "node:fs";
import path from "node:path";

const put = (ws, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
export const MAIL = "packs/fx-mail/modules/fx-mail/dodd.module.yaml";
const SNAPSHOT = ".dodd/cache/pack-pages/fx-mail/today.json";

function pack(ws, id, { label, pages, module, more = "" }) {
  put(ws, `packs/${id}/dodd.pack.yaml`, `schema: dodd.pack/1\nid: ${id}\nlabel: ${label}\nversion: 1.2.0\npackApi: 1\nhost:\n  core: ">=0.41.0 <1.0.0"\ncontributions:\n${pages.map((page) => `  - { id: ${page}, type: page, entry: modules/${id}/dodd.module.yaml }\n`).join("")}${more ? `  - { id: feed, type: provider, entry: modules/${id}/provider.cjs }\n` : ""}`);
  put(ws, `packs/${id}/modules/${id}/dodd.module.yaml`, `name: ${id}\n${more}${module}`);
}
const PROVIDER = `exports.version = 1;
const bills = () => JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "bills.json"), "utf8"));
const present = (id, source) => {
    const rows = source.rows || [];
    const items = Object.fromEntries(rows.map((r) => [r.key, { group: r.meta.project || "Open", sort: r.age_iso, filters: ["", ...(r.meta.answer ? ["answer"] : [])], cells: [[{ text: r.title, kind: "text" }], r.meta.states ? r.meta.states.map((text, i) => ({ text, kind: "chip", ...(i ? { tone: "warn" } : {}) })) : [{ text: r.meta.from, kind: "text", title: r.meta.folder }], [{ text: r.age, kind: "age" }], r.meta.check ? [{ text: r.meta.check, kind: "chip", tone: r.meta.tone }, { text: r.meta.words || "#" + r.meta.pull, kind: "link", href: "https://example.invalid/pull/" + r.meta.pull }] : []], detail: { title: r.title, meta: r.meta.from, facts: [], blocks: [{ heading: "Text", text: "A made-up letter." }] } }]));
    return { rows, cached: true, pastCount: 0, table: { version: 1, columns: [{ header: "Subject", fill: true }, { header: "From", mono: true }, { header: "Age" }, { header: "Pull request", hideWhenConstant: true }], filters: [{ id: "", label: "All" }, { id: "answer", label: "Needs an answer" }], empty: "Nothing waiting.", items } };
};
exports.createDashboardProvider = () => ({
  readSource: async (id) => { const read = bills(); return { ...present(id, read), ...read }; },
  cachedSource: () => null,
  presentRows: present,
});
`;

/** What the pack wrote last; null: nothing yet. `minutes`: how long ago. */
export function writeSnapshot(ws, html, minutes = 5) {
  if (html === null) return fs.rmSync(path.join(ws, SNAPSHOT), { recursive: true, force: true });
  put(ws, SNAPSHOT, JSON.stringify({ html }));
  const at = new Date(Date.now() - minutes * 60_000);
  fs.utimesSync(path.join(ws, SNAPSHOT), at, at);
}
export const damageSnapshot = (ws) => put(ws, SNAPSHOT, "{");
export const DIGEST = `<style>h2{margin:0 0 8px}td,th{padding:4px 16px 4px 0;text-align:left}</style><h2>Three letters since yesterday</h2><p>Two of them ask for an answer. <a href="/packs/fx-mail/letters">All letters</a></p><table><tr><th>From</th><th>Subject</th></tr><tr><td>Billing</td><td>The invoice for December</td></tr><tr><td>Library</td><td>Two books are due</td></tr><tr><td>Club</td><td>The new year's table</td></tr></table>`;

export function writeLetters(ws, count = 3) {
  put(ws, ".dodd/cache/fx-torn.json", "{");
  const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString();
  put(ws, ".dodd/cache/fx-letters.json", JSON.stringify({ fetchedAt: new Date().toISOString(), rows: Array.from({ length: count }, (_, i) => ({ key: `letter-${i}`, type: "item", title: ["The invoice for December", "Two books are due", "The new year's table"][i] ?? `Letter number ${i + 1}`, age_iso: day(i), age: `${i}d`, meta: { from: ["billing", "library", "club"][i % 3], answer: i % 2 === 0 } })) }));
}

/** The bills under System > Jobs. `error`: they were read only in part. */
export function writeBills(ws, more = {}) {
  const bill = (n, title) => ({ key: `bill-${n}`, type: "item", title, age_iso: new Date(Date.now() - n * 86_400_000).toISOString(), age: `${n}d`, meta: { from: "bank", answer: n === 1 } });
  put(ws, "packs/fx-mail/modules/fx-mail/bills.json", JSON.stringify({ cached: false, fetchedAt: new Date().toISOString(), rows: [bill(1, "The bill for water"), bill(2, "The bill for light")], ...more }));
}

/** All that one folder can say at once: more than one line of its column holds. */
export const STATES = ["Managed", "Uncommitted 1", "Unpushed 1", "Proof stale (full, 1 min ago)"];
/** Folders of several projects, as a pack for git worktrees sends them: long paths, checks and links to pull requests. */
export function writeFolders(ws, count = 700) {
  put(ws, ".dodd/cache/fx-torn.json", JSON.stringify({ fetchedAt: new Date().toISOString(), rows: [] }));
  const checks = [["Running", "running"], ["Checked", "ok"], ["Failed", "danger"], ["Waiting", "warn"]];
  put(ws, ".dodd/cache/fx-letters.json", JSON.stringify({ fetchedAt: new Date().toISOString(), rows: Array.from({ length: count }, (_, i) => {
    const name = i === 7 ? `${"a-branch-without-a-place-to-break-".repeat(4)}end` : `branch-${i + 1}`;
    const [check, tone] = checks[i % checks.length];
    return { key: `folder-${i}`, type: "worktree", title: name, age_iso: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(), age: `${i + 1}h`, meta: { from: `…/${name}`, folder: `C:/made-up/a-folder-with-a-long-name/project-${i % 7}/${name}`, project: `Project ${i % 7}`, answer: i % 10 === 0, check, tone, pull: i + 1, ...(i === 21 ? { states: STATES } : i === 28 ? { states: [STATES[0], STATES[3]] } : {}), ...(i === 7 ? { words: "The pull request whose name takes more than one line in the record on a phone" } : {}) } };
  }) }));
}

export function writePackPages(ws) {
  pack(ws, "fx-mail", {
    label: "Mail",
    pages: ["today", "letters", "half", "none"],
    more: "dashboardProvider: { version: 1, entry: provider.cjs }\n",
    module: `contributes:
  inbound:
    - { id: fx-letters, label: Letters, reader: rows-file, renderer: provider, cache: fx-letters.json }
    - { id: fx-torn, label: Parcels, reader: rows-file, renderer: provider, cache: fx-torn.json }
    - { id: fx-bills, label: Bills, reader: provider, renderer: provider, page: pulse }
  overview:
    - { id: fx-card, title: Letters today, tile: upcoming, source: fx-letters }
  pages:
    - { id: today, label: Mail today, description: "What arrived since yesterday, and what asks for an answer.", snapshot: true, order: 1 }
    - { id: letters, label: All letters, sources: [fx-letters, fx-torn], order: 2 }
    - { id: half, label: Letters and calls, sources: [fx-letters, fx-calls], order: 3 }
    - { id: none, label: Calls, sources: [fx-calls], order: 4 }
`,
  });
  put(ws, "packs/fx-mail/modules/fx-mail/provider.cjs", PROVIDER);
  put(ws, "packs/fx-mail/package.json", JSON.stringify({ name: "fx-mail" }));
  pack(ws, "fx-one", { label: "One page", pages: ["board"], module: "contributes:\n  pages:\n    - { id: board, label: Board, snapshot: true }\n" });
  pack(ws, "fx-away", { label: "Away", pages: ["list"], module: "contributes:\n  pages:\n    - { id: list, label: List, snapshot: true }\n" });
  put(ws, "dodd.config.yaml", `moduleRoots:\n${["fx-mail", "fx-one", "fx-away"].map((id) => `  - packs/${id}/modules\n`).join("")}`);
  put(ws, ".dodd/machine.yaml", "version: 1\npackOverrides:\n  fx-away: { enabled: false }\n");
  put(ws, "content/README.md", "# Made-up workspace\n");
  writeLetters(ws);
  writeBills(ws);
  writeSnapshot(ws, DIGEST);
}
