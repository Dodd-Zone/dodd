// What agents are given of ATLAS in frame 0052: its own and shared sources, related projects, and updates that wait or were decided.
// For the test workspace (P19), e2e/specs/39-project-context.spec.mjs and scripts/project-context-tab.selftest.ts. After writeProjects().
// The updates need tsx, so the test workspace runs this file as a program: node --import tsx e2e/fixtures/project-context.mjs <workspace>
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const HOUR = 3600_000;
export const RETRY = `---
type: note
status: agreed
---

# Retry policy for payouts

## When to retry

- Retry transient \`5xx\` responses, socket timeouts, and gateway connection resets.
- Respect \`Retry-After\` headers on HTTP \`429\` responses before scheduling the next attempt.
- Do not retry \`4xx\` validation errors, revoked bank tokens, or duplicate idempotency rejections.

## Backoff

- Start with a \`30s\` base delay and multiply by \`4\` on each consecutive failure.
- Cap total backoff delay at \`15 minutes\` before routing the payout to dead-letter storage.

## Limits per bank

| Bank | Attempts | Window |
|---|---|---|
| Bank A | 5 | 1 hour |
| Bank B | 3 | 15 minutes |
`;
/** Id, title, whose it is, hours since it changed, and a line of its text. */
const SOURCES = [
  ["retry-policy", "Retry policy for payouts", "shared", 2, RETRY], ["incident-review", "Incident review 12 Dec", "shared", 9 * 24, "The retry storm began when Bank B answered late."],
  ["idempotency", "Idempotency key standard", "shared", 3 * 24, "Each payout carries one key for its whole life."], ["sepa-cutoffs", "SEPA settlement cutoffs", "shared", 5 * 24, "Files after 15:00 settle on the next bank day."],
  ["bank-b-timeouts", "Bank B timeout notes", "ATLAS", 26, "Bank B needs a longer wait before a retry."], ["worker-states", "Payout worker state machine", "ATLAS", 2 * 24, "Queued, sent, confirmed, failed."],
  ["refund-ledger", "Refund ledger schema", "ATLAS", 4 * 24, "One line per refund and currency."], ["webhook-signing", "Webhook signing rotation", "ATLAS", 6 * 24, "The key changes each quarter."],
  ["card-disputes", "Card dispute intake flow", "ATLAS", 7 * 24, "A dispute opens one task."], ["dead-letters", "Dead-letter replay runbook", "ATLAS", 11 * 24, "Replay by hand, one bank at a time."],
  ["fee-table", "Acquirer fee table", "ATLAS", 15 * 24, "Fees by country and card."], ["bank-contacts", "Who to ask at the banks", "ATLAS", 21 * 24, "Support lines and hours."],
];
export const fileOf = (id) => `projects/${SOURCES.find((s) => s[0] === id)[2] === "shared" ? "orbit" : "atlas"}/${id}.md`;
const sha = (text) => createHash("sha256").update(text).digest("hex");

/** `updates`: also the ones that wait and the decided ones. */
export async function writeContext(ws, { updates = true } = {}) {
  const at = (rel) => path.join(ws, rel);
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), text);
  };
  const textOf = ([, title, , , body]) => (body === RETRY ? body : `# ${title}\n\n${body}\n`);
  for (const source of SOURCES) put(`content/${fileOf(source[0])}`, textOf(source));
  put("project-context.yaml", JSON.stringify({
    version: 1, projects: { ATLAS: { primary: ["bank-b-timeouts"] } },
    sources: SOURCES.map(([id, title, owner]) => ({ id, title, path: fileOf(id), owner, ...(owner === "shared" ? { sharedWith: ["ATLAS", "NOVA"] } : {}) })),
    relationships: [{ from: "ORBIT", to: "ATLAS", type: "depends_on", note: "Sends the payout webhooks" }, { from: "ATLAS", to: "NOVA", type: "related_to", note: "Adds tax lines to payouts" }],
  }, null, 1));
  if (updates) {
    const service = (await import("@dodd/project-context")).createProjectContextService({ workspaceRoot: ws });
    const propose = (sourceId, line, reason) => {
      const text = fs.readFileSync(at(`content/${fileOf(sourceId)}`), "utf8");
      return service.proposeUpdate({ project: "ATLAS", sourceId, expectedDigest: sha(text), text: `${text}\n${line}\n`, reason });
    };
    for (const [id, line, reason] of [["worker-states", "A payout can also be held.", "Add the state for a held payout"], ["refund-ledger", "Partial refunds have a line of their own.", "Say how a partial refund is booked"]]) {
      const made = propose(id, line, reason);
      service.applyUpdate({ project: "ATLAS", proposalId: made.id, reviewedDigest: made.nextDigest, confirmed: true });
    }
    propose("dead-letters", "Ask the bank first.", "Name the bank before a replay");
  }
  const now = Date.now();
  for (const [id, , , hours] of SOURCES) fs.utimesSync(at(`content/${fileOf(id)}`), new Date(now - hours * HOUR), new Date(now - hours * HOUR));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void writeContext(process.argv[2]);
