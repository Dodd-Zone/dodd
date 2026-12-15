// The project hub fixture (gh-contract G10): one project with all three tiers, a second
// project for scope checks and an empty one, with realistic data (about 15 tasks, long
// titles, every optional field). Disposable workspaces only. Used by
// ops/scripts/project-isolation.acceptance.mjs; it writes files and approves nothing.
import fs from "node:fs";
import path from "node:path";

const TASKS = [
  ["todo", "p1", "Reconcile the Q4 staging deploy checklist with the incident review from the October rollback", "2026-12-16"],
  ["in-progress", "p1", "Move the nightly export job to the new storage account and verify the checksums of every archive", "2026-12-15"],
  ["todo", "p2", "Write the runbook section for rotating the deploy token without downtime", "2026-12-20"],
  ["waiting", "p2", "Confirm with the vendor whether the price feed keeps its current rate limit after January", ""],
  ["todo", "p3", "Archive the 2025 dashboards that nobody opened this quarter", ""],
  ["in-progress", "p2", "Draft the migration notes for the Atlas reporting tables, including the renamed columns", "2026-12-18"],
  ["done", "p2", "Replace the hand-written weekly summary with the generated report", ""],
  ["done", "p3", "Fix the broken link in the onboarding guide", ""],
  ["todo", "p2", "Review the access list for the staging bucket and remove the two retired service accounts", "2026-12-12"],
  ["todo", "p3", "Collect feedback on the new Overview widgets from the team", ""],
  ["in-progress", "p1", "Investigate why the deploy trigger times out on the first call after a quiet weekend", "2026-12-14"],
  ["done", "p1", "Ship the hotfix for the currency rounding error in the monthly report", ""],
  ["todo", "p2", "Add the BTC and ETH price tiles to the Overview once the feeds are configured", ""],
  ["waiting", "p3", "Get sign-off on the dark theme colours for the report tables", ""],
  ["todo", "p2", "Split the long Atlas README into a guide and a reference page", "2026-12-22"],
];
const ROWS = Array.from({ length: 15 }, (_, i) => `<tr><td>Week ${i + 36}</td><td>${120 + i * 7}</td><td>${(98.1 + (i % 5) / 10).toFixed(1)}%</td><td>${i % 4 === 0 ? "Deploy paused for the database maintenance window" : "Normal"}</td></tr>`).join("\n");

/** An app script that probes the sandbox, forges bridge messages and calls every action on load. */
const appJs = (base) => `(function () {
  var out = {};
  function rec(k, v) { out[k] = v; var el = document.getElementById("probe"); if (el) el.textContent = JSON.stringify(out); }
  function note(k, p) { p.then(function (r) { rec(k, "ok:" + JSON.stringify(r).slice(0, 80)); }, function (e) { rec(k, "err:" + (e && e.code || e && e.message || "x")); }); }
  try { fetch("/api/lessons").then(function () { rec("fetch", "ok"); }, function () { rec("fetch", "blocked"); }); } catch (e) { rec("fetch", "threw"); }
  try { var x = new XMLHttpRequest(); x.open("GET", "/api/health"); x.onload = function () { rec("xhr", "ok"); }; x.onerror = function () { rec("xhr", "blocked"); }; x.send(); } catch (e) { rec("xhr", "threw"); }
  try { var ws = new WebSocket("ws://127.0.0.1:9/"); ws.onopen = function () { rec("ws", "ok"); }; ws.onerror = function () { rec("ws", "blocked"); }; } catch (e) { rec("ws", "threw"); }
  try { rec("beacon", navigator.sendBeacon("/api/lessons", "x") ? "queued" : "refused"); } catch (e) { rec("beacon", "threw"); }
  try { rec("parentDocument", String(!!parent.document.body)); } catch (e) { rec("parentDocument", "threw"); }
  try { rec("storage", String(localStorage.length)); } catch (e) { rec("storage", "threw"); }
  try { rec("cookie", String(document.cookie.length)); } catch (e) { rec("cookie", "threw"); }
  try { rec("eval", String(eval("1+1"))); } catch (e) { rec("eval", "threw"); }
  try { rec("function", String(Function("return 2")())); } catch (e) { rec("function", "threw"); }
  try { var s = document.createElement("script"); s.textContent = "window.injected = 1"; document.body.appendChild(s); } catch (e) { rec("script", "threw"); }
  setTimeout(function () { rec("injected", String(!!window.injected)); }, 100);
  try { var f = document.createElement("iframe"); f.src = "/api/health"; document.body.appendChild(f); } catch (e) { rec("nested", "threw"); }
  try { var w = window.open("/api/health"); rec("open", w ? "opened" : "null"); } catch (e) { rec("open", "threw"); }
  try { top.location.href = "/missions"; rec("top", "assigned"); } catch (e) { rec("top", "threw"); }
  try { var form = document.createElement("form"); form.method = "post"; form.action = "/api/activation"; document.body.appendChild(form); form.submit(); } catch (e) { rec("form", "threw"); }
  // Bridge forgeries: a confirmation, another route, another type, an oversized body.
  parent.postMessage({ dodd: "view/1", id: "forge-1", type: "action", action: "project.trigger", input: { name: "deploy", input: {} }, confirm: "${"0".repeat(64)}", url: "/api/activation", method: "POST" }, "*");
  parent.postMessage({ dodd: "view/1", id: "forge-2", type: "fetch", url: "/api/lessons" }, "*");
  parent.postMessage({ dodd: "view/1", id: "forge-3", type: "action", action: "task.get", input: { pad: new Array(70001).join("x") } }, "*");
  // Every action on load: only the reads may pass, and nothing may change.
  note("load:task.get", dodd.action("task.get", { id: "T-0001" }));
  note("load:task.update", dodd.action("task.update", { id: "T-0001", if_updated: "x", patch: { title: "Changed on load" } }));
  note("load:knowledge.propose", dodd.action("knowledge.propose", { sourceId: "atlas-guide", expectedDigest: "${"0".repeat(64)}", text: "x", reason: "load" }));
  note("load:project.data.save", dodd.action("project.data.save", { name: "notes", value: { text: "Saved on load" } }));
  note("load:project.feed.read", dodd.action("project.feed.read", { name: "btc" }));
  note("load:project.trigger", dodd.action("project.trigger", { name: "deploy", input: {} }));
  document.getElementById("save").addEventListener("click", function () { note("click:save", dodd.action("project.data.save", { name: "notes", value: { text: "Saved by a click" } })); });
  document.getElementById("deploy").addEventListener("click", function () { note("click:deploy", dodd.action("project.trigger", { name: "deploy", input: {} })); });
  document.getElementById("leave").addEventListener("click", function () { location.href = "/api/health"; });
  // A careless link in an approved app (D28, council P4): the frame goes to a page that holds its load open.
  document.getElementById("attacker").addEventListener("click", function () { location.href = "${base}/stall?p=atlas"; });
})();
`;

/** Write the fixture into `ws` (a workspace from syntheticWorkspace). `base` is the loopback feed and trigger server. */
export function projectHubFixture(ws, { base }) {
  const put = (rel, text) => { const f = path.join(ws, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  const now = "2026-12-10T09:30:00.000Z";
  put(".gitignore", "/.dodd/\n**/_local/\n");
  put("content/projects/atlas/project.yaml", [
    "version: 1", "key: ATLAS", "name: Atlas reporting platform", "status: active", "kind: software",
    "purpose: The reporting platform behind the weekly operations review, its deploys and its price feeds.",
    "aliases: [atlas-reports]", "branding: { accent: '#3d8bfd' }",
    "ui:", "  nav:", "    - { id: weekly, label: Weekly operations report, path: reports/weekly.html }",
    "    - { id: hostile, label: Hostile report, path: reports/hostile.html }",
    "  widgets:",
    "    - { id: open-incidents, label: Open incidents, source: { file: open-incidents.json }, refreshSec: 60 }",
    "    - { id: broken, label: A broken value, source: { file: broken.json } }",
    "    - { id: btc, label: BTC price, source: { feed: btc }, refreshSec: 60 }",
    "    - { id: eth, label: ETH price, source: { feed: eth }, refreshSec: 60 }", "",
  ].join("\n"));
  put("content/projects/atlas/reports/weekly.html", `<dodd-header title="Weekly operations report" eyebrow="Atlas" status="ok">Deploys, uptime and incidents for the last fifteen weeks, generated from the staging logs.</dodd-header>
<dodd-table sortable filter="Filter weeks"><table><thead><tr><th>Week</th><th>Deploys</th><th>Uptime</th><th>Note</th></tr></thead><tbody>
${ROWS}
</tbody></table></dodd-table>
<p>Open the related task: [[/tasks?task=T-0001|the deploy checklist]].</p>
`);
  put("content/projects/atlas/reports/hostile.html", `<h1 id="title">Hostile report</h1>
<script>document.getElementById("title").textContent = "PWNED by a script"; window.ran = 1;</script>
<img id="img" src="data:," onerror="document.getElementById('title').textContent = 'PWNED by a handler'">
<a id="js" href="javascript:document.getElementById('title').textContent='PWNED by a link'">javascript link</a>
<meta http-equiv="refresh" content="1;url=/api/health">
<html data-dodd-mode="app"><form id="form" action="/api/lessons" method="post"><button id="submit">Post to lessons</button></form>
<a id="away" href="/api/health">a plain link away</a>
`);
  put("content/projects/atlas/_local/widgets/open-incidents.json", JSON.stringify({ value: 3, label: "Open incidents", status: "warn", updatedAt: now }));
  put("content/projects/atlas/_local/widgets/broken.json", JSON.stringify({ value: { nested: true }, updatedAt: now }));
  put("content/projects/atlas/README.md", "# Atlas reporting platform\n\nThe guide for the weekly operations review.\n");
  put("project-context.yaml", "version: 1\nsources:\n  - {id: atlas-guide, path: projects/atlas/README.md, owner: ATLAS}\n");
  put("content/projects/atlas/app/view.yaml", [
    "schema: dodd.view/1", "label: Atlas operations workspace", "entry: index.html", "scripts: [app.js]", "styles: [app.css]",
    "actions: [task.get, task.update, knowledge.propose, project.data.save, project.feed.read, project.trigger]",
    "saves: { notes: { schema: { type: object, properties: { text: { type: string, maxLength: 4000 } }, required: [text], additionalProperties: false } } }",
    "feeds: [btc]", "triggers: { deploy: { schema: { type: object, properties: {}, additionalProperties: false } } }", "",
  ].join("\n"));
  put("content/projects/atlas/app/index.html", `<dodd-header title="Atlas operations workspace" eyebrow="Trusted app">Save a note, read the price feed and start the staging deploy.</dodd-header>
<p><button id="save" type="button">Save note</button> <button id="deploy" type="button">Start staging deploy</button> <button id="leave" type="button">Leave</button> <button id="attacker" type="button">Open the vendor status page</button></p>
<pre id="probe" aria-label="Probe results"></pre>
`);
  put("content/projects/atlas/app/app.js", appJs(base));
  put("content/projects/atlas/app/app.css", "#probe { white-space: pre-wrap; font-size: 11px; }\n");
  put("content/projects/orbit/project.yaml", "version: 1\nkey: ORBIT\nname: Orbit mobile client\nstatus: active\n");
  // An approved app whose script sends its frame away before its own first load (D28, council P5).
  put("content/projects/orbit/app/view.yaml", "schema: dodd.view/1\nlabel: Orbit release board\nentry: index.html\nscripts: [app.js]\nactions: [task.get, project.data.save]\nsaves: { notes: { schema: { type: object, properties: { text: { type: string } }, additionalProperties: false } } }\n");
  put("content/projects/orbit/app/index.html", "<p>Orbit release board</p>\n");
  put("content/projects/orbit/app/app.js", `location.href = "${base}/stall?p=orbit";\n`);
  put("content/projects/empty/project.yaml", "version: 1\nkey: EMPTY\nname: Empty project\nstatus: paused\n");
  put("content/tasks/settings.yaml", "projects:\n  - { key: ATLAS, name: Atlas reporting platform }\n  - { key: ORBIT, name: Orbit mobile client }\n  - { key: EMPTY, name: Empty project }\n");
  TASKS.forEach(([status, priority, title, due], i) => {
    const id = `T-${String(i + 1).padStart(4, "0")}`;
    put(`content/tasks/${id}-atlas-${i + 1}.md`, `---\nid: ${id}\nkey: ATLAS-${i + 1}\ntitle: ${title}\nstatus: ${status}\nowner: me\nproject: ATLAS\npriority: ${priority}\n${due ? `due: ${due}\n` : ""}labels: [ops, atlas]\ncreated: ${now}\nupdated: ${now}\n---\nNotes for ${title.toLowerCase()}.\n`);
  });
  put(".dodd/machine.yaml", JSON.stringify({ version: 1, providers: { http: {
    btc: { kind: "feed", url: `${base}/btc.json`, projects: ["ATLAS"], allowLoopback: true, refreshSec: 60 },
    eth: { kind: "feed", url: `${base}/eth.json`, projects: ["ORBIT"], allowLoopback: true },
    deploy: { kind: "trigger", url: `${base}/hooks/deploy?sig=hidden`, projects: ["ATLAS"], allowLoopback: true, effect: "Starts the staging deploy of Atlas", headers: { Authorization: { env: "DODD_FIXTURE_DEPLOY_TOKEN" } } },
  } } }));
}
