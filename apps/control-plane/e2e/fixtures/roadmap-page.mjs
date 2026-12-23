// A made-up workspace for e2e/specs/39-roadmap-page.spec.mjs: "Payments 2027" with an open, a finished and a half-done stream, a roadmap
// with one stream that can't be read, one of a single stream, and one of 30 streams and 400 steps.
import fs from "node:fs";
import path from "node:path";

const DAY = 86_400_000;
export const SLUG = "payments-2027";
export const QUESTION = "Three retries or five?";
export const PR = "https://github.com/acme/atlas/pull/412";
export const LONG = "Reconcile".padEnd(200, "x");

const day = (offset) => {
  const d = new Date(Date.now() + offset * DAY);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const put = (ws, rel, text) => {
  const file = path.join(ws, ...rel.split("/"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
export const streamFile = (ws, slug, stream) => path.join(ws, "content", "roadmaps", slug, "streams", `${stream}.yaml`);

const readme = (ws, slug, title, more = "") => put(ws, `content/roadmaps/${slug}/README.md`, `---\ntype: roadmap\ntitle: ${title}\n${more}---\n\n# ${title}\n`);
const stream = (ws, slug, id, title, phases, more = "") => put(ws, `content/roadmaps/${slug}/streams/${id}.yaml`,
  `stream: ${id}\ntitle: ${title}\n${more}phases:\n${phases.map(([pid, name, steps]) => `  - id: "${pid}"\n    title: ${name}\n    items:\n${steps.map((s) => `      - ${JSON.stringify(s)}`).join("\n")}\n`).join("")}`);
const task = (ws, n, status, title, more = "") => put(ws, `content/tasks/T-000${n}-step.md`, `---\nid: T-000${n}\nkey: ATLAS-${n}\nproject: ATLAS\ntitle: ${title}\nstatus: ${status}\nowner: me\n${more}---\n`);
const step = (id, title, status, more = {}) => ({ step: id, title, status, ...more });

export function writeRoadmapPage(ws) {
  put(ws, "dodd.config.yaml", "moduleRoots: []\n");
  put(ws, "content/tasks/settings.yaml", "projects:\n  - { key: ATLAS, name: Atlas }\n");
  put(ws, "content/missions/2026-12-01-payouts/README.md", "---\ntype: mission\ntitle: Payouts reliability\nstatus: active\n---\n");
  task(ws, 1, "doing", "Retry failed payouts");
  task(ws, 2, "todo", "Alert on stuck payouts", `due: ${day(-3)}\n`);
  task(ws, 3, "waiting", "Choose the retry limit");
  task(ws, 4, "done", "Daily report");
  put(ws, "content/tasks/T-0005-step.md", "---\nid: T-0005\ntitle: [\n---\n");
  task(ws, 6, "todo", "Send the refund notice");
  task(ws, 7, "todo", "Write the refund rules");
  put(ws, ".dodd/decisions/Q-limit0.json", JSON.stringify({ id: "Q-limit0", question: QUESTION, options: ["Three", "Five"], allow_other: true, asked_by: { kind: "task", ref: "T-0003" }, task_id: "T-0003", created: new Date(Date.now() - 3600_000).toISOString() }));
  put(ws, ".dodd/cache/roadmap-prs.json", JSON.stringify({ [PR]: { state: "open", draft: false, checkedAt: new Date(Date.now() - 3 * DAY).toISOString() } }));

  readme(ws, SLUG, "Payments 2027", `project: ATLAS\nupdated: ${new Date(Date.now() - 3_600_000).toISOString()}\n`);
  stream(ws, SLUG, "payouts", "Payouts", [
    ["1", "Retries", [
      step("1.1", "Retry failed payouts", "doing", { task: "T-0001", links: [PR] }),
      step("1.2", "Alert on stuck payouts", "todo", { task: "T-0002", links: ["https://example.com/runbook"] }),
      step("1.3", "Choose the retry limit", "waiting", { task: "T-0003" }),
      step("1.4", "Old dashboard", "dropped"),
    ]],
    ["2", "Reports", [
      step("2.1", "Daily report", "done", { task: "T-0004", note: "Proof: the report shows 3 of 3" }),
      step("2.2", "Export for the bank", "todo", { task: "T-0005" }),
    ]],
  ], "mission: content/missions/2026-12-01-payouts/README.md\nsummary: Money that leaves once.\nnext: [Ship the retries]\n");
  stream(ws, SLUG, "ledger", "Ledger", [["1", "Close", [
    step("1.1", "Balance the books", "done", { note: "Proof: the totals were checked" }),
    step("1.2", "Archive the old ledger", "done", { note: "Proof: opened the archive" }),
  ]]]);
  stream(ws, SLUG, "refunds", "Refunds", [
    ["1", "Rules", [step("1.1", "Write the refund rules", "todo", { task: "T-0007" }),step("1.2", "Agree the time limit", "todo")]],
    ["2", "Rollout", [
      step("2.1", "Announce refunds", "done", { note: "Proof: the page shows the text" }),
      step("2.2", "Send the refund notice", "done", { task: "T-0006", note: "Proof: the mail was checked" }),
    ]],
  ]);

  readme(ws, "damaged-2027", "Damaged 2027");
  stream(ws, "damaged-2027", "good", "Good stream", [["1", "Work", [step("1.1", "Still here", "todo")]]]);
  put(ws, "content/roadmaps/damaged-2027/streams/bad.yaml", "stream: [\n");

  readme(ws, "single-2027", "Single 2027");
  stream(ws, "single-2027", "only", "Only stream", [["1", "Work", [step("1.1", "The one step", "todo")]]]);

  // 30 streams, 400 steps, all open; the first title is 200 letters.
  readme(ws, "big-2027", "Big 2027");
  let n = 0;
  for (let s = 1; s <= 30; s++) {
    const count = s <= 10 ? 14 : 13;
    stream(ws, "big-2027", `s${String(s).padStart(2, "0")}`, `Stream ${s}`, [["1", "Work", Array.from({ length: count }, (_, i) => step(`1.${i + 1}`, n++ === 0 ? LONG : `Step ${n} of the big plan`, "todo"))]]);
  }
}
