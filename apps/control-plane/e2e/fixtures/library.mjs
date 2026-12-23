// A made-up workspace with the documents of frame 0058, for e2e/specs/37-library-list.spec.mjs: 14 reports (12 unread), 4 missions
// (2 active) with a session each, a few decisions, learnings and notes, and enough other documents for a second page of rows.
import fs from "node:fs";
import path from "node:path";

const HOUR = 3600_000;
const DAY = 24 * HOUR;

export const idOf = {
  note: (name) => `inbox/${name}.md`,
  report: (day) => `ops-runs/content-health/2026-12/2026-12-${String(day).padStart(2, "0")}-content-health.md`,
  mission: (name) => `missions/${name}/README.md`,
};
export const fileOf = (ws, id) => path.join(ws, "content", ...id.split("/"));

/** Writes a document as an agent would, last changed `ago` ms before now. */
export function writeDocument(ws, id, fields, body = "", ago = 0) {
  const file = fileOf(ws, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n\n${body}\n`);
  const at = new Date(Date.now() - ago);
  fs.utimesSync(file, at, at);
}
export const writeNote = (ws, name, title, body = "", ago = 0) => writeDocument(ws, idOf.note(name), { title, type: "inbox", captured: new Date(Date.now() - ago).toISOString() }, body, ago);

export const REPORTS = 14;
export const UNREAD = 12;
const MISSIONS = [["2026-12-01-payout-audit", "Audit the ATLAS payout rounding", "active", "ATLAS"], ["2026-12-02-webhook-replay", "Replay failed ORBIT webhooks", "active", "ORBIT"], ["2026-11-20-token-refresh", "HELIX token refresh", "complete", "HELIX"], ["2026-11-24-csv-exports", "CSV exports for KITE partners", "draft", "KITE"]];
const VAULT = [
  ["vault/decisions/ledger-rounding/README.md", "Round payouts at the invoice, not at the line", ["ledger"]],
  ["vault/decisions/replay-window/README.md", "Keep failed webhooks for 14 days", ["webhooks"]],
  ["vault/learnings/export-checksums/README.md", "Export checksums are computed twice", ["exports"]],
  ["vault/learnings/token-clock/README.md", "The token clock runs in UTC", ["auth"]],
];
/** So many that the list has a second page. */
const OTHERS = 30;
export const IN_VAULT = VAULT.length + OTHERS;
/** Every one of them: the reports, four missions with a session each, the vault, the old learnings and two notes. */
export const DOCUMENTS = REPORTS + 2 * MISSIONS.length + IN_VAULT + 2;

export function writeLibrary(ws) {
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "moduleRoots: []\nidentity:\n  name: Avery Lane\n");
  for (let i = 1; i <= REPORTS; i++) {
    writeDocument(ws, idOf.report(i), { title: `Content health ${i}`, date: `2026-12-${String(i).padStart(2, "0")}`, reviewed: i <= REPORTS - UNREAD, ...(i % 2 ? { project: "ATLAS" } : {}), tags: ["health"] }, `# Content health ${i}\n\nThe ${i === 14 ? "quarterly zanzibar" : "daily"} check found nothing.`, (REPORTS - i) * 5 * HOUR + 2 * HOUR);
  }
  MISSIONS.forEach(([slug, title, status, project], i) => {
    writeDocument(ws, idOf.mission(slug), { type: "mission", title, status, project, created: "2026-12-01" }, `# ${title}\n\nSee [[ledger-rounding]] and [[never-written]].`, (i + 2) * DAY);
    writeDocument(ws, `missions/${slug}/sessions/2026-12-03-first/summary.md`, { title: `First session on ${title}`, date: "2026-12-03" }, "What was done.", (i + 3) * DAY);
  });
  VAULT.forEach(([id, title, tags], i) => writeDocument(ws, id, { title, date: "2026-10-01", tags }, `# ${title}\n\nWhy it is so.`, (40 + i) * DAY));
  for (let i = 1; i <= OTHERS; i++) writeDocument(ws, `vault/learnings/old-${i}/README.md`, { title: `An older learning ${i}`, date: "2026-06-01" }, "Text.", (120 + i) * DAY);
  writeNote(ws, "2026-12-20-reverse-charge", "Ask about reverse charge", "Does the invoice need the number printed?", 26 * HOUR);
  writeNote(ws, "2026-12-21-payout-retries", "Check payout retries on weekends", "Bank B does not answer.", 25 * HOUR);
}
