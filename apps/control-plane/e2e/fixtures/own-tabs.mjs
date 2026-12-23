// The tabs that ATLAS brings itself: a report, one whose file is missing, and an app that asks for things (lab P21, spec 42).
import { approveCurrentGroups, approveGroup, pendingGroups } from "@dodd/activation";
import { yaml } from "./projects.mjs";

const DIR = "content/projects/atlas";
export const REPORT = `${DIR}/reports/payments-audit.html`, APP = `${DIR}/app`, MANIFEST = `${DIR}/project.yaml`;

export const manifestWith = (first = "") => `${yaml("ATLAS")}ui:\n${first ? `  defaultTab: ${first}\n` : ""}  nav:\n    - {id: audit, label: Payments audit, path: reports/payments-audit.html}\n    - {id: gone, label: Bank contracts, path: reports/bank-contracts.html}\n`;
export const report = (title, more = "") => `<dodd-header title="${title}" status="ok" status-label="Complete">Every payout of the month against the statements of three banks.</dodd-header>
<dodd-table label="Payouts"><table><thead><tr><th>Bank</th><th>Payouts</th><th>Failed</th><th>Settled on the same day</th></tr></thead>
<tbody><tr><td>Bank A</td><td>812</td><td>4</td><td>98%</td></tr><tr><td>Bank B</td><td>472</td><td>10</td><td>91%</td></tr></tbody></table></dodd-table>
<p><a href="https://example.com/statements">The statements online</a></p>${more}
`;
export const VIEW = `schema: dodd.view/1
label: Payout desk
entry: index.html
scripts: [app.js]
actions: [task.get, project.trigger]
triggers: { replay: { schema: { type: object, properties: {}, additionalProperties: false } } }
`;
export const app = (title) => `<h1>${title}</h1>
<p><button id="read">Read a task</button> <button id="send">Replay failed payouts</button> <button id="leave">Open the bank's page</button></p>
<p id="said">Nothing asked yet</p>
`;
/** `said` holds the answer of the page to the last thing it was asked. */
const SCRIPT = `
function ask(id, action, input) {
  document.getElementById(id).addEventListener("click", function () {
    window.dodd.action(action, input).then(function () { return "done"; }, function (e) { return e.code; }).then(function (word) { document.getElementById("said").textContent = "Answer: " + word; });
  });
}
ask("read", "task.get", { id: "T-0001" });
ask("send", "project.trigger", { name: "replay", input: {} });
document.getElementById("leave").addEventListener("click", function () { location.href = "/api/health"; });
`;

export function writeOwnTabs({ put }, { withApp = true } = {}) {
  put(MANIFEST, manifestWith());
  put(REPORT, report("Payments audit, December"));
  if (!withApp) return;
  put(`${APP}/view.yaml`, VIEW);
  put(`${APP}/index.html`, app("Payout desk"));
  put(`${APP}/app.js`, SCRIPT);
}

/** The first approval of all, which leaves apps out: from now on this one waits for its own. */
export const startApprovals = (ws) => approveCurrentGroups(ws, { expected: {} });
/** Approves the app as it is now, as a press in Review does. */
export function approveApp(ws) {
  if (pendingGroups(ws).status === "none") startApprovals(ws);
  const { group, current, approved } = pendingGroups(ws).groups.find((g) => g.group === "view:ATLAS/app");
  approveGroup(ws, { group, expectedCurrentDigest: current.digest, expectedApprovedDigest: approved?.effectiveDigest ?? null });
}
/** The copies of what was approved. */
export const APPROVED = ".dodd/activation/objects";

/** The app's request that leaves this PC, as the dashboard answers it before anybody pressed Send. */
export const QUESTION = {
  ok: false, code: "confirm-required", digest: "a".repeat(64),
  prompt: { action: "project.trigger", destination: "POST https://payouts.example.com/hooks/replay", effect: "Sends the 14 failed payouts of December to the bank again" },
};
