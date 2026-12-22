// A made-up workspace with the projects of frame 0046, for e2e/specs/29-projects-list.spec.mjs.
import fs from "node:fs";
import path from "node:path";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
/** Key, name, what it is for, open tasks, overdue, due today, questions, hours since the last change, status. */
const PROJECTS = [
  ["ATLAS", "Payments platform", "Payouts, refunds and bank connectors", 9, 1, 2, 2, 0.2], ["NOVA", "Invoice tax engine", "Tax rules and invoice rendering", 7, 1, 1, 1, 1],
  ["ORBIT", "Webhook delivery", "Outbound events and retries", 8, 1, 1, 0, 3], ["HELIX", "Identity service", "Sign-in, sessions and tokens", 5, 0, 1, 0, 5],
  ["PULSE", "Metrics pipeline", "Event intake and dashboards", 4, 0, 0, 0, 19], ["VERGE", "Mobile checkout", "Checkout flow for the phone apps", 3, 0, 0, 0, 20],
  ["KITE", "Partner portal", "Self-service for partners", 2, 0, 0, 0, 73], ["ZEPHYR", "Docs site", "Public docs and guides", 1, 0, 0, 0, 121],
  ["LUMEN", "Search index", "Search across invoices and payouts", 1, 0, 0, 0, 145], ["CORAL", "Billing exports", "Exports for finance teams", 0, 0, 0, 0, 337],
  ["LEDGER", "Ledger archive", "Old statements, read only", 2, 1, 0, 0, 800, "paused"], ["MOSS", "First prototype", "Replaced by the payments platform", 0, 0, 0, 0, 3000, "archived"],
];
export const manifest = (ws, key) => path.join(ws, "content", "projects", key.toLowerCase(), "project.yaml");
export const yaml = (key) => {
  const [, name, purpose, , , , , , status = "active"] = PROJECTS.find((p) => p[0] === key);
  return `version: 1\nkey: ${key}\nname: ${name}\npurpose: ${purpose}\nstatus: ${status}\n`;
};

export function writeProjects(ws) {
  const put = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const now = Date.now();
  const day = (at) => new Date(at).toLocaleDateString("sv");
  let last = 0;
  const task = (project, changed, { due, scheduled, status = "todo" } = {}) => {
    const id = `T-${String(++last).padStart(4, "0")}`;
    const at = new Date(changed).toISOString();
    put(path.join(ws, "content", "tasks", `${id}-task.md`), `---\nid: ${id}\ntitle: Task ${last}${project ? ` of ${project}` : ""}\nstatus: ${status}\nowner: me\n${project ? `project: ${project}\n` : ""}${due ? `due: "${due}"\n` : ""}${scheduled ? `scheduled: "${scheduled}"\n` : ""}created: "${at}"\nupdated: "${at}"\n---\n`);
    return id;
  };
  put(path.join(ws, "dodd.config.yaml"), "moduleRoots: []\n");
  for (const [key, , , open, overdue, dueToday, questions, hours] of PROJECTS) {
    put(manifest(ws, key), yaml(key));
    const changed = now - hours * HOUR;
    task(key, changed, { status: "done" });
    const ids = Array.from({ length: open }, (_, i) => task(key, changed - i * HOUR, { due: i < overdue ? day(now - 3 * DAY) : i < overdue + dueToday ? day(now) : undefined }));
    for (let i = 0; i < questions; i++) {
      const id = `Q-${key.toLowerCase()}00${i}`;
      put(path.join(ws, ".dodd", "decisions", `${id}.json`), JSON.stringify({ id, question: `Which way for ${key}, part ${i + 1}?`, options: ["This one", "That one"], allow_other: true, asked_by: { kind: "task", ref: ids[i] }, task_id: ids[i], created: new Date(now - HOUR).toISOString() }));
    }
  }
  // One is planned for later: it counts, and the list behind the count has to show it.
  for (let i = 0; i < 6; i++) task(undefined, now - i * DAY, { scheduled: i === 5 ? day(now + 9 * DAY) : undefined });
}

/** Tasks under names that are not a project; returns the function that takes them away. */
export function writeLabels(ws, labels) {
  const files = labels.map((label, i) => {
    const id = `T-9${String(i).padStart(3, "0")}`;
    const file = path.join(ws, "content", "tasks", `${id}-label.md`);
    fs.writeFileSync(file, `---\nid: ${id}\ntitle: Task under ${label}\nstatus: todo\nowner: me\nproject: ${label}\n---\n`);
    return file;
  });
  return () => files.forEach((file) => fs.rmSync(file));
}
