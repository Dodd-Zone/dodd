// A made-up workspace for the page of a project: ATLAS with something in every part of its Overview, a quiet project, and two with long
// names. For e2e/specs/38-project-page.spec.mjs and e2e/lab/states/project.mjs.
import fs from "node:fs";
import path from "node:path";
import { writeProjects, yaml } from "./projects.mjs";

const repos = (...ids) => `repos:\n${ids.map((id) => `  - {id: ${id}, remote: example/${id}}\n`).join("")}`;
const LONG = "The payments platform and all of its connectors for banks, cards and wallets, EU";
/** As long as a name may be (80), half of it in one word. */
const LONGER = `${"A".repeat(52)} with a word without an end`;
const nine = Array.from({ length: 9 }, (_, i) => `Report number ${i + 1}`);
/** A pack that says whose a worktree is. What it says stands in scan.json. */
const TREES = `
const fs = require("node:fs"), path = require("node:path");
exports.version = 1;
exports.createDashboardProvider = ({ workspace }) => {
  const result = () => JSON.parse(fs.readFileSync(path.join(workspace, "scan.json"), "utf8"));
  return { readSource: async () => result(), cachedSource: () => result() };
};
`;
export const hoursAgo = (n) => new Date(Date.now() - n * 3600_000).toISOString();
export const tree = (branch, more) => ({ key: branch, type: "worktree", worktree: { repo: "core", project: "ATLAS", branch, path: `/made-up/wt/${branch}`, changed: 0, unpushed: 0, merged: false, removable: false, missing: false, task: null, session: null, changedAt: hoursAgo(20), ...more } });
/** The project's file, with these values of its own on the Overview: `id: source`. */
export const atlas = (widgets = { lag: "{file: lag.json}" }) => `${yaml("ATLAS")}${repos("core", "tools")}ui:\n  widgets:\n${Object.entries(widgets).map(([id, source]) => `    - {id: ${id}, label: ${id[0].toUpperCase()}${id.slice(1)}, source: ${source}}\n`).join("")}  nav:\n    - {id: weekly, label: Weekly report, path: reports/weekly.html}\n    - {id: gone, label: Gone report, path: reports/gone.html}\n`;

/** Writes the workspace into `root`/ws, and beside it the one folder of a repository that is there. Returns the task that an agent works on. */
export function writeProjectPage(root) {
  const ws = path.join(root, "ws");
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws, rel), text);
  };
  const mission = (slug, project, title) => put(`content/missions/${slug}/README.md`, `---\nstatus: active\nproject: ${project}\nupdated: "${new Date().toLocaleDateString("sv")}"\n---\n\n# ${title}\n`);
  writeProjects(ws);
  put("dodd.config.yaml", "moduleRoots:\n  - ./pack/modules\n");
  put("pack/package.json", JSON.stringify({ name: "made-up-pack", version: "1.0.0" }));
  put("pack/provider.cjs", TREES);
  put("pack/modules/trees/dodd.module.yaml", "name: trees\ndescription: A made-up register.\ndashboardProvider: { version: 1, entry: ../../provider.cjs }\ncontributes:\n  inbound:\n    - { id: worktrees, label: Made-up scan, reader: provider, renderer: provider }\n  pages:\n    - { id: trees, label: Register, sources: [worktrees] }\n");
  put("scan.json", JSON.stringify({ cached: true, fetchedAt: hoursAgo(1), stale: false, worktreeFacts: { unread: [] }, rows: [tree("fix/payout-retry", { changed: 2, session: "agent-0001", changedAt: hoursAgo(0.2) }), tree("feat/refund-screen", {}), tree("chore/bump-deps", { merged: true, removable: true, changedAt: hoursAgo(80) }), tree("feat/elsewhere", { project: "ORBIT", repo: "hooks" })] }));
  const file = fs.readdirSync(path.join(ws, "content", "tasks")).sort().find((name) => fs.readFileSync(path.join(ws, "content", "tasks", name), "utf8").includes("status: todo\nowner: me\nproject: ATLAS"));
  const worked = file.slice(0, 6);
  put(".dodd/presence/agent-0001.json", JSON.stringify({ session: "agent-0001", harness: "claude-code", lastSeen: new Date().toISOString(), lastEvent: "tool", branch: "fix/payout-retry", task: worked, startedAt: hoursAgo(0.2) }));
  put(`.dodd/activity/${new Date().toISOString().slice(0, 7)}.jsonl`, `${JSON.stringify({ at: new Date().toISOString(), actor: "codex", via: "mcp", kind: "task.created", ref: worked, title: `${worked} Task of ATLAS` })}\n`);
  put("content/roadmaps/payments-2027/roadmap.json", JSON.stringify({ title: "Payments 2027", project: "ATLAS", status: "active", phases: [{ id: "1", title: "One", items: ["done", "done", "doing", "todo"].map((status, i) => ({ id: `s${i}`, title: `Step ${i}`, status })) }] }));
  put("content/projects/atlas/_local/widgets/lag.json", JSON.stringify({ value: 1.8, unit: "days", label: "Settlement lag", updatedAt: hoursAgo(1) }));
  const here = path.join(root, "repos", "core");
  fs.mkdirSync(here, { recursive: true });
  put("content/projects/atlas/project.yaml", atlas());
  put("content/projects/atlas/reports/weekly.html", "<p>All is well this week.</p>");
  put("content/projects/many/project.yaml", `version: 1\nkey: MANY\nname: ${JSON.stringify(LONG)}\n${repos(...Array.from({ length: 12 }, (_, i) => `repository-${i + 1}`))}ui:\n  nav:\n${nine.map((label, i) => `    - {id: report-${i + 1}, label: ${label}, path: r${i + 1}.html}\n`).join("")}`);
  nine.forEach((label, i) => put(`content/projects/many/r${i + 1}.html`, `<p>${label}</p>`));
  for (const name of ["guide", "rules"]) put(`content/projects/atlas/${name}.md`, `# The ${name}\n\nWhat stands there.\n`);
  put("project-context.yaml", JSON.stringify({ version: 1, sources: ["guide", "rules"].map((name) => ({ id: name, path: `projects/atlas/${name}.md`, owner: "ATLAS" })) }));
  put("content/projects/quiet/project.yaml", "version: 1\nkey: STILL\nname: Nothing yet\n");
  put("content/tasks/settings.yaml", `projects:\n  - {key: WORDY, name: ${JSON.stringify(LONGER)}}\n`);
  put(".dodd/machine.yaml", `version: 1\nprojects:\n  ATLAS:\n    repos:\n      core: {base: ${JSON.stringify(here)}}\n      tools: {base: ${JSON.stringify(path.join(root, "repos", "gone"))}}\n`);
  mission("2026-12-01-payout-rounding", "ATLAS", "Payout rounding");
  mission("2026-12-02-webhook-order", "ORBIT", "Webhook order");
  return worked;
}
