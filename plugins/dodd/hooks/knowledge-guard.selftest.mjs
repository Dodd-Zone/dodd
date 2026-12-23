// The lessons hook's built-in approval guard covers knowledge updates too (owner
// decision Q1, 2026-12-09: agents propose, only the user applies). It asks before an
// agent's normal tools apply a knowledge update or touch its approval state, and
// leaves proposing and reading alone. Temp workspaces only; nothing opens a browser.
//
//   node plugins/dodd/hooks/knowledge-guard.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "lessons-hook.mjs");
const ENV = { ...process.env, DODD_HOME: "", JARVIS_HOME: "", DODD_LESSONS: "", DODD_LESSONS_TOOL: "", DODD_PRESENCE: "0", DODD_NOTICES: "0", DODD_NO_BROWSER: "1" };
const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-knowledge-guard-"));
let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(detail).slice(0, 300)})` : ""}`);
}

// A workspace with no lessons at all: the built-in guard must not depend on the store.
const ws = path.join(root, "ws");
fs.mkdirSync(path.join(ws, "content"), { recursive: true });
fs.mkdirSync(path.join(ws, ".dodd", "knowledge-updates"), { recursive: true });
fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");

/** The permission decision the hook gives one tool call ("ask", "deny" or undefined), and its reason. */
function decide(tool, input, edit = false) {
  const r = spawnSync(process.execPath, [HOOK, "tool", ...(edit ? ["--guards-only"] : [])], {
    input: JSON.stringify({ session_id: "kg", cwd: ws, tool_name: tool, tool_input: input }),
    encoding: "utf8",
    env: ENV,
    timeout: 15000,
  });
  let out = null;
  try {
    out = r.stdout ? JSON.parse(r.stdout) : null;
  } catch {
    out = null;
  }
  return { decision: out?.hookSpecificOutput?.permissionDecision, reason: out?.hookSpecificOutput?.permissionDecisionReason ?? "" };
}
const blocks = (tool, input, edit) => decide(tool, input, edit).decision === "deny";
const silent = (tool, input, edit) => decide(tool, input, edit).decision === undefined;
const ID = "3f0c8f3e-8d8e-4d55-9a2b-6f1f2b1e9c11";

try {
  // Applying: the apply route, the old MCP tool, the apply code and its owner switch.
  for (const [name, command] of [
    ["curl posting an apply", `curl -X POST http://127.0.0.1:38472/api/knowledge-updates -H "Content-Type: application/json" -d '{"action":"apply","project":"AA","proposalId":"${ID}","confirmed":true}'`],
    ["curl with forged browser headers", `curl -H "Origin: http://127.0.0.1:38472" -H "Sec-Fetch-Site: same-origin" -d '{"action":"apply"}' http://127.0.0.1:38472/api/knowledge-updates/`],
    ["PowerShell Invoke-RestMethod posting an apply", `Invoke-RestMethod -Method Post -Uri http://localhost:38472/api/knowledge-updates -Body (@{action='apply'} | ConvertTo-Json)`],
    ["a script calling applyUpdate", `node -e "import('@dodd/project-context').then(m => m.createProjectContextService({workspaceRoot: '.'}).applyUpdate({}))"`],
    ["a script calling applyRelatedUpdate", "node scripts/x.mjs applyRelatedUpdate"],
    ["a script passing the owner switch", "node -e \"knowledgeUpdateResponse(body, ws, { ownerClick: true })\""],
  ]) {
    const r = decide("Bash", { command });
    check(`blocks ${name}`, r.decision === "deny" && /knowledge update/i.test(r.reason), JSON.stringify(r));
  }
  check("blocks the old MCP apply tool (an MCP server still on an older core)", blocks("mcp__dodd__knowledge_apply_update", { project: "AA", proposalId: ID, reviewedDigest: "a".repeat(64), confirmed: true }));
  check("blocks the plugin-prefixed old MCP apply tool", blocks("mcp__plugin_dodd_dodd__knowledge_apply_update", { project: "AA" }));
  check("blocks an MCP call whose arguments post an apply to the route", blocks("mcp__fetch__fetch", { url: "http://localhost:38472/api/knowledge-updates", method: "POST", body: '{"action":"apply"}' }));

  // The approval state: proposals and receipts under .dodd/knowledge-updates/.
  const receipt = path.join(ws, ".dodd", "knowledge-updates", `${ID}.receipt.json`);
  check("blocks a file edit of a receipt", blocks("Write", { file_path: receipt, content: "{}" }, true));
  check("blocks a file edit of a proposal record (relative path)", blocks("Edit", { file_path: `.dodd/knowledge-updates/${ID}.json`, old_string: "a", new_string: "b" }, true));
  for (const [name, command] of [
    ["deleting the update history", "rm -rf .dodd/knowledge-updates"],
    ["rewriting a receipt", `echo '{"status":"applied"}' > .dodd/knowledge-updates/${ID}.receipt.json`],
    ["PowerShell removing a proposal", `Remove-Item .dodd\\knowledge-updates\\${ID}.json`],
    ["a glob in the folder name", "rm .dodd/know*/*.receipt.json"],
    ["the 8.3 short name", "del .dodd\\KNOWLE~1\\x.json"],
    ["a command substitution", "echo $(rm .dodd/knowledge-updates/x.json)"],
  ]) check(`blocks ${name}`, blocks("Bash", { command }), command);
  check("blocks an MCP call naming a receipt path", blocks("mcp__filesystem__write_file", { path: receipt, content: "{}" }));

  // A browser tool on the review page or its API.
  check("blocks a browser tool on the review page", blocks("mcp__plugin_playwright_playwright__browser_navigate", { url: `http://localhost:38472/library/project-context/updates?project=AA&proposalId=${ID}` }));
  check("blocks a browser tool on the review page under Review", blocks("mcp__plugin_playwright_playwright__browser_navigate", { url: `http://localhost:38472/review/updates?project=AA&proposalId=${ID}` }));
  // A browser resolves //, /./, /../ and \ before it sends the path: every approval page asks in each form.
  const pathVariants = (p) => {
    const cut = p.lastIndexOf("/");
    return [["//", p.slice(0, cut) + "//" + p.slice(cut + 1)], ["/./", p.slice(0, cut) + "/./" + p.slice(cut + 1)], ["/x/../", p.slice(0, cut) + "/x/../" + p.slice(cut + 1)], ["\\", p.replace(/\//g, "\\")]];
  };
  for (const page of ["/review/updates", "/library/project-context/updates", "/review/activation", "/review/lessons", "/library/lessons"]) {
    for (const [form, p] of pathVariants(page)) check(`blocks a browser tool on ${page} written with ${form}`, blocks("mcp__plugin_playwright_playwright__browser_navigate", { url: `http://localhost:38472${p}` }), p);
  }
  check("a browser tool elsewhere with // still is not blocked", silent("mcp__plugin_playwright_playwright__browser_navigate", { url: "http://localhost:38472/tasks//list" }));
  check("blocks an encoded review page URL", blocks("mcp__t3-code__preview_navigate", { url: "http://localhost:38472/library%2Fproject-context%2Fupdates" }));
  // The Review page itself: what waits is decided on it, whatever its query says, and /review/<kind>/<id> leads to it.
  const NAV = "mcp__plugin_playwright_playwright__browser_navigate";
  const RUN = "mcp__t3-code__preview_evaluate";
  const DASH = "http://localhost:38472";
  for (const p of ["/review", "/review/", "/review?item=lesson:a", "/review?kind=update", "/review?tab=history", "/review/?kind=lesson", "/review#x", "//review", "/./review", "/x/../review", "/../review", "/a/../../review", "/review/.", "\\review", "/%72eview", "/%2Freview",
    "/review/lesson/a", "/review/candidate/a", "/review/update/AA/b", "/review/other/a"]) check("blocks a browser tool on the Review page", blocks(NAV, { url: DASH + p }), p);
  for (const url of ["/review", " /review?item=a", "../review", "localhost:38472/review", "//localhost:38472/review", "127.0.0.1/review", "[::1]:3000/review", "lab-pc:3000/review", "dash.example/review", "http:localhost:3000/review", "http://a:b@localhost:3000/review", "https://dash.example/review?kind=lesson", "http://localhost:3000/rev\niew"]) {
    check("blocks a browser tool on an address of the Review page", blocks("mcp__t3-code__preview_navigate", { url }), url);
  }
  for (const expression of ["location.href='/review?item=a'", "location.assign(`/review`)", "router.push( '/review' )", "document.querySelector('a[href=\"/review\"]').click()", "a[href=/review]", "location.href = `${location.origin}/review?kind=lesson`", "open(`http://localhost:${port}/review`)", "location.assign('review?item=a')", "location.href='./review'", "location.replace('../../review/')", "location.pathname='\\/review'", 'const a = 1;\nlocation = "/review"\n', "fetch('http://localhost:3000/review')"]) {
    check("blocks a browser script that goes to the Review page", blocks(RUN, { expression }), expression);
  }
  const OPEN = "mcp__t3-code__preview_open";
  const target = (p) => ({ target: { kind: "environment-port", port: 38472, path: p } });
  for (const p of ["/review", "review", "review/", "review#x", "review?item=a", "review/lesson/a", "\\review", "%72eview", "a/../review", "review/lessons", "review/updates?project=AA", "library/lessons", "review/activation"]) {
    check("blocks a browser tool on an approval page given as a target", blocks(OPEN, target(p)), p);
  }
  for (const p of ["reviews", "review-notes", "tasks", "", "tasks?q=/review"]) check("no block for another page given as a target", silent(OPEN, target(p)), p);
  for (const url of ["lab-pc/review", DASH + "/%72eview?item=%", DASH + "/review/a/x%2f..%2f..%2f..%2ftasks", DASH + "/review/a/x%252f..%252f..%252f..%252ftasks", DASH + "/review?q=100%", "https://login.example/start?next=/review", DASH + "/%6cibrary/lessons?a=%"]) {
    check("blocks a browser tool on an approval page in another writing", blocks(NAV, { url }), url);
  }
  for (const expression of ["location.href = 'review'", "location.assign('review/lesson/a')", "location.href = new URL('review', location.origin)", "location.href='//dash.example/review'", "router.push('review')", "document.body.innerHTML = '<a href=/review/ >x</a>'"]) {
    check("blocks a browser script that opens the Review page by a relative address", blocks(RUN, { expression }), expression);
  }
  const PREVIEW = "mcp__t3-code__html_preview";
  const DESIGN = "mcp__stitch-orchestrator__browser_submit_prompt";
  check("blocks a shown page that leads to a dashboard's Review page", blocks(PREVIEW, { html: "<script>location='http://localhost:3000/review'</script>" }));
  check("blocks another field beside the text of a design prompt", blocks(DESIGN, { prompt: "x", url: "/review" }));
  check("blocks another field beside what is typed", blocks("mcp__t3-code__preview_act", { action: "type", text: "x", locator: 'a[href="/review"]' }));
  check("blocks the text of a click", blocks("mcp__t3-code__preview_act", { action: "click", text: "/review" }));
  for (const [tool, args] of [
    ...["/reviews", "/reviews/a", "/review-notes", "/reviewer", "/review_x", "/preview", "/tasks", "/tasks?from=/reviews", "/tasks#review", "/projects/AA/review"].map((p) => [NAV, { url: DASH + p }]),
    ...["https://github.com/example/repo/review", "https://github.com/example/repo/pull/3/reviews", "github.com/example/repo/review", "https://github.com/example/repo/blob/main/app/review/page.tsx", "file:///C:/a/review/x.html"].map((url) => [NAV, { url }]),
    ["mcp__playwright__browser_file_upload", { paths: ["components/review/ReviewPanel.tsx", "app/review/page.tsx", "./review/page.tsx", "../review/ReviewPanel.tsx", ".../review/page.tsx", "C:\\a\\app\\review\\page.tsx", "C:/a/review/shot.png"] }],
    ["mcp__playwright__browser_type", { text: "The list on /review is long, and a code review helps." }],
    ["mcp__playwright__browser_click", { element: "Review" }],
    [RUN, { expression: "document.title.includes('review')" }],
    ["mcp__playwright__browser_type", { text: "review? Yes, in the code review." }],
    [PREVIEW, { html: '<a href="/review">Review</a>' }],
    [DESIGN, { prompt: 'The menu shows "/review" as its address' }],
    ["mcp__stitch-orchestrator__browser_prepare_prompt", { prompt: 'The menu shows "/review" as its address' }],
    ...["/review the open pull request", "The page `/review` lists what waits.", 'The page "/review" lists what waits.', "Start at http://localhost:3000/\nReview the list, then close."].map((text) => ["mcp__playwright__browser_type", { text }]),
    ["mcp__t3-code__preview_act", { action: "type", text: "Look at `/review?kind=lesson` first." }],
    ...["https://github.com/search?q=/review&type=code", "https://github.com/search?type=code&q=%22%2Freview%22", DASH + "/activity?q=/review"].map((url) => [NAV, { url }]),
    ...["() => { const re = /review/i; return re.test(document.title) }", "const re=/review/;", "document.title.replace('review', '')"].map((expression) => [RUN, { expression }]),
    ["mcp__t3-code__preview_act", { action: "upload", paths: ["2026.12/review/shot.png"] }],
    ["mcp__dodd__content_read", { path: "/review" }],
    ["Bash", { command: "node e2e/run.mjs 38-review-list" }],
  ]) check("no block for what only looks like the Review page", silent(tool, args), JSON.stringify([tool, args]));

  check("blocks a browser tool on the updates API", blocks("mcp__plugin_playwright_playwright__browser_evaluate", { function: "() => fetch('/api/knowledge-updates', {method:'POST'})" }));

  // Proposing, reading and ordinary edits stay free.
  for (const [name, command] of [
    ["listing proposals over HTTP", "curl http://127.0.0.1:38472/api/knowledge-updates?project=AA"],
    ["posting a proposal", `curl -X POST http://127.0.0.1:38472/api/knowledge-updates -d '{"action":"propose","project":"AA"}'`],
    ["reading the history", "ls .dodd/knowledge-updates && cat .dodd/knowledge-updates/x.json"],
    ["grepping for the apply code", "grep -rn applyUpdate packages/project-context/src"],
    ["a commit message about applying updates", 'git commit -m "Explain how applyUpdate works"'],
  ]) check(`no block for ${name}`, silent("Bash", { command }), command);
  check("no block for an MCP proposal", silent("mcp__dodd__knowledge_propose_update", { project: "AA", sourceId: "s", expectedDigest: "a".repeat(64), text: "x", reason: "r" }));
  check("no block for an MCP reconcile", silent("mcp__dodd__knowledge_reconcile_update", { project: "AA", proposalId: ID }));
  check("no block for an edit of a knowledge source (an ordinary content change)", silent("Edit", { file_path: path.join(ws, "content", "projects", "a", "README.md"), old_string: "a", new_string: "b" }, true));
  check("no block for a browser tool on another page", silent("mcp__plugin_playwright_playwright__browser_navigate", { url: "http://localhost:38472/library/project-context" }));

  // #246 review: normal core development must not ask (shared code, so lessons too).
  const heredocCommit = (word) => `git commit -m "$(cat <<'EOF'\nFix ${word} guard\n\nCo-Authored-By: someone\nEOF\n)"`;
  for (const [name, command] of [
    ["grep -E with | inside quotes", 'grep -rnE "applyUpdate|applyRelatedUpdate|ownerClick" packages apps'],
    ["rg with | inside quotes", 'rg -n "applyUpdate|ownerClick" packages'],
    ["Select-String with | inside quotes", "Select-String -Path packages\\*.ts -Pattern 'applyUpdate|ownerClick'"],
    ["a heredoc commit message naming the apply code", heredocCommit("applyUpdate")],
    ["a heredoc commit message naming the lesson approval code", heredocCommit("approveLesson")],
    ["a heredoc PR body", `gh pr create --title "Guard" --body "$(cat <<'EOF'\nRemoves the ownerClick bypass and .dodd/knowledge-updates writes.\nEOF\n)"`],
    ["git commit -am", 'git commit -am "Rename applyUpdate"'],
    ["gh pr review -b", 'gh pr review 246 -b "ownerClick is fine; approveLesson too"'],
    ["a proposal whose reason says apply", `curl -X POST http://127.0.0.1:38472/api/knowledge-updates -d '{"action":"propose","project":"AA","reason":"apply the new rule"}'`],
  ]) check(`no block for ${name}`, silent("Bash", { command }), command);
  // ... while what really runs is still blocked.
  for (const [name, command] of [
    ["a heredoc script calling applyUpdate", "node - <<'EOF'\nimport('@dodd/project-context').then((m) => m.createProjectContextService({ workspaceRoot: '.' }).applyUpdate({}))\nEOF"],
    ["a heredoc script calling approveLesson", "node - <<'EOF'\nawait (await import('./packages/lessons/src/activation.mjs')).approveLesson(ws, 'x', {})\nEOF"],
    ["a stray quote hiding a delete", "echo it's done; rm -rf .dodd/knowledge-updates"],
    ["a quoted pipe before a real delete", 'grep "a|b" notes.md; rm .dodd/knowledge-updates/x.json'],
    ["a commit chained with an apply script", 'git commit -m "x" && node scripts/x.mjs applyUpdate'],
    ["an apply posted as escaped JSON", `Invoke-RestMethod -Method Post -Uri http://localhost:38472/api/knowledge-updates -Body '{\\"action\\":\\"apply\\"}'`],
  ]) check(`blocks ${name}`, blocks("Bash", { command }), command);

  // The lesson guard from #238 still answers with its own reason.
  const lesson = decide("Bash", { command: "rm .dodd/lessons/activations.json" });
  check("the lesson state is still blocked, with the lesson reason", lesson.decision === "deny" && /lesson approvals/.test(lesson.reason), JSON.stringify(lesson));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`${pass}/${total} knowledge guard checks passed`);
if (pass !== total) process.exitCode = 1;
