// A made-up workspace with the notes of frame 0041, for e2e/specs/32-inbox-list.spec.mjs: 18 that wait, 3 processed ones, 2 archived ones.
import fs from "node:fs";
import path from "node:path";

const HOUR = 3600_000;
const AGENT = "session 41 in atlas-studio";
/** Name of the file, title, hours ago, source, and the text where it is more than the title. */
const WAITING = [
  ["reverse-charge", "Ask the NOVA accountant about reverse charge for services", 2, "capture", "Ask the NOVA accountant about reverse charge for services sold to business customers abroad. Does the invoice need the customer's VAT number printed? What wording do they want on the line?"],
  ["payout-retries", "Payout retries: check what Bank B does on weekends", 3, "capture bar"], ["weekly-digest", "Idea: weekly digest of failed webhooks for ORBIT", 5], ["token-refresh", "HELIX token refresh fails after 30 days", 8, AGENT],
  ["metrics-store", "Move PULSE dashboards to the new metrics store", 26, "capture"], ["checkout-review", "Talking points for the VERGE checkout review", 28, "widget"], ["csv-exports", "KITE partner wants CSV exports by region", 31], ["slow-search", "Slow search on LUMEN for long queries", 50, AGENT],
  ["signing-key", "Renew the CORAL export signing key before March", 55, "capture"], ["rate-limits", "ZEPHYR docs: add a page on rate limits", 74], ["reopened-twice", "Check why ATLAS-139 reopened twice", 79, AGENT], ["roadmap-review", "Book a review of the 2027 roadmaps", 98, "capture"],
  ["rounding-rule", "NOVA rounding rule for small invoices", 122, "capture"], ["replay-tool", "ORBIT replay tool for dead letters", 146], ["batch-times", "Compare ATLAS settlement batch times across EU banks", 151, AGENT], ["alert-noise", "PULSE alert noise on staging deploy windows", 180, "capture"],
  ["timeout-copy", "Check HELIX session timeout copy on mobile", 200], ["old-experiments", "Archive old VERGE checkout experiments from Q3", 350, "capture"],
];
const LEFT = [
  ["test-certificate", "Renew the HELIX test certificate", 190, "capture", { became: ["T-0001"] }], ["bank-holidays", "Bank holidays shift the ATLAS payout window", 210, AGENT, { became: ["T-0002", "T-0003"] }], ["old-logo", "Replace the old logo in the partner mail", 230, "capture", { became: ["T-0099"] }],
  ["coffee", "Coffee order for the office", 240, "capture", { triage_reason: "Archived from the Inbox without creating a task" }], ["duplicate", "Payout retries on weekends", 260, AGENT, { triage_reason: "The same as the note on Bank B" }],
];
const TASKS = [["T-0001", "Renew the HELIX test certificate", "done"], ["T-0002", "Move the payout window on bank holidays", "todo"], ["T-0003", "Tell partners about shifted payouts", "doing"]];

const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
export const fileOf = (ws, name) => path.join(ws, "content", "inbox", `${name}.md`);
/** Writes one note, as a capture or an agent would. */
export const writeNote = (ws, name, title, { hours = 0, source, text = "", to = fileOf(ws, name), ...more } = {}) =>
  put(to, `---\n${Object.entries({ title, type: "inbox", captured: new Date(Date.now() - hours * HOUR).toISOString(), ...(source ? { source } : {}), ...more }).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n\n${text}\n`);

export function writeNotes(ws) {
  put(path.join(ws, "dodd.config.yaml"), "moduleRoots: []\nidentity:\n  name: Avery Lane\n");
  for (const [name, title, hours, source, text] of WAITING) writeNote(ws, name, title, { hours, source, text });
  for (const [name, title, hours, source, more] of LEFT) {
    const triaged = new Date(Date.now() - (hours - 20) * HOUR).toISOString();
    writeNote(ws, name, title, { hours, source, triaged, triaged_from: `inbox/${name}.md`, ...more, to: path.join(ws, "content", "inbox", "triaged", triaged.slice(0, 7), `${name}.md`) });
  }
  for (const [id, title, status] of TASKS) put(path.join(ws, "content", "tasks", `${id}-task.md`), `---\nid: ${id}\ntitle: ${title}\nstatus: ${status}\nowner: me\n---\n`);
}

/** Two notes that can't be read, a waiting one and an archived one; returns the function that takes them away. */
export function writeBroken(ws) {
  const files = [fileOf(ws, "quick-idea"), path.join(ws, "content", "inbox", "triaged", "2026-01", "untitled-3.md")];
  put(files[0], "---\ntitle: Idea: with a colon\n---\n\nText.\n");
  put(files[1], "---\ntitle: [\n---\n");
  return () => files.forEach((file) => fs.rmSync(file, { force: true }));
}
