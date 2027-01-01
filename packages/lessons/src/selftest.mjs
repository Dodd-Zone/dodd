// Self-test for Dodd lessons and the lessons hook: temp workspaces only, no real
// lessons, no Claude, no network.
//
//   pnpm --filter @dodd/lessons selftest   (or: node packages/lessons/src/selftest.mjs)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import { coreRulesText } from "../../core-lib/src/core-rules.mjs";
import { selftestEnv } from "../../core-lib/src/test-env.mjs";
import {
  CAPS,
  HEADER,
  ID_RE,
  alwaysSet,
  cwdMatches,
  externalImportsUnapproved,
  findWorkspace,
  firedInSession,
  formatLessons,
  loadLessons as loadLessonsRaw,
  matchPrompt, broadPrompts,
  matchTool,
  commandSkeleton,
  rememberFired,
  updateSessionState,
  validateLesson,
  writeFileAtomic,
} from "./store.mjs";
import { writeCheckpoint } from "./checkpoint.mjs";
import { collectFacts } from "./facts.mjs";
import { editFrontmatter, renderDoc } from "./edit.mjs";
import { activationsFile, createBaseline, currentLesson } from "./activation.mjs";
import { extractFromLog, extractImprovements, isSchema3Summary, listLogs, parseLog, validateCandidate, validateLog } from "./logs.mjs";
import { scaling } from "../../core-lib/src/scaling-cost.mjs";
import { findSessionFolder, parseHome, resolveSessionHome } from "./session-home.mjs";
import { listSessionFolders, parseSessionPath } from "./session-roots.mjs";
import { listMemoryCandidates, markMemoryMoved, memoryDirFor, projectKey } from "./memory.mjs";
import { acceptCandidate, addCandidate, applyEscalation, escalationReport, mergeCandidate, mutateQueue, readQueue, rejectCandidate, runIntake, slugify, suggestCandidate, suggestCandidates, verifyLesson } from "./queue.mjs";
import { citeEntry, parseSources, resolveSource } from "./sources.mjs";
import {
  markProposalDone,
  mergeProposal,
  proposalIssue,
  proposalToIssue,
  proposalToLesson,
  proposalToTask,
  readProposals,
  rejectProposal,
  repoFromRemote,
  runProposalsIntake,
  suggestProposal,
  suggestProposals,
  summaryImprovements,
} from "./proposals.mjs";
import { healthProblemCount, instructionFiles, knowledgeHealth, parseKnownIssues } from "./health.mjs";
import { maintenanceReview, renderMaintenanceReview, reviewFindingCount, similarGroups } from "./review.mjs";
import { today, triggerLint } from "./store.mjs";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "plugins", "dodd", "hooks", "lessons-hook.mjs");

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${detail})` : ""}`);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-lessons-"));
function makeWorkspace(name) {
  const ws = path.join(tmpRoot, name);
  fs.mkdirSync(path.join(ws, "content", "vault", "lessons"), { recursive: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");
  return ws;
}
function lessonText(fm, body = "Detail.\n") {
  const lines = Object.entries(fm).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
  return `---\n${lines.join("\n")}\n---\n\n${body}`;
}
/**
 * Lessons are served only once approved on a machine (docs/lessons.md, "Approving
 * lesson changes"; the rules are tested in approval.selftest.mjs). This suite tests
 * matching and injection of the lessons as they are on disk, so it approves the
 * current files (the real createBaseline) before each load, hook run and lesson write.
 */
function approveAll(ws) {
  if (!ws || !fs.existsSync(path.join(ws, "content"))) return;
  fs.rmSync(activationsFile(ws), { force: true });
  createBaseline(ws, (id) => {
    try {
      return fs.readFileSync(path.join(ws, "content", "vault", "lessons", id, "README.md"), "utf8");
    } catch {
      return null;
    }
  });
}
const loadLessons = (ws, opts) => {
  approveAll(ws);
  return loadLessonsRaw(ws, opts);
};
function writeLesson(ws, id, over = {}, raw) {
  const dir = path.join(ws, "content", "vault", "lessons", id);
  fs.mkdirSync(dir, { recursive: true });
  const fm = {
    type: "lesson", id, title: `Title ${id}`, summary: `Summary for ${id}.`, category: "action",
    status: "active", severity: "medium", created: "2026-10-01", last_verified: "2026-10-23", ...over,
  };
  fs.writeFileSync(path.join(dir, "README.md"), raw ?? lessonText(fm));
  approveAll(ws);
}
// Hook runs never see a real workspace: DODD_HOME and its legacy alias are blanked,
// so the hook resolves only the temp workspace given as cwd.
// The hooks' own switches are the test's to set: an owner's profile or a harness may turn some off.
const HOOK_ENV = selftestEnv(process.env, { DODD_HOME: "", JARVIS_HOME: "", DODD_LESSONS_SELFCHECK: "" });
/** `mode` is one argument or a list of them (["tool", "--guards-only"]). */
function runHook(mode, input, env = {}) {
  approveAll(findWorkspace(input?.cwd, {}));
  const r = spawnSync(process.execPath, [HOOK, ...[mode].flat()], { input: JSON.stringify(input), encoding: "utf8", env: { ...HOOK_ENV, ...env }, timeout: 15000 });
  let out = null;
  try {
    out = r.stdout ? JSON.parse(r.stdout) : null;
  } catch {
    out = { unparsable: r.stdout };
  }
  return { status: r.status, out, stderr: r.stderr };
}

// ---- validation
{
  const base = { type: "lesson", id: "a-b", title: "T", summary: "S", category: "topic", status: "active", severity: "low", created: "2026-10-01", last_verified: "2026-10-02", triggers: { prompt: ["x"] } };
  check("a complete lesson validates", validateLesson(base, "a-b").errors.length === 0, JSON.stringify(validateLesson(base, "a-b")));
  check("id must equal the folder name", validateLesson(base, "other").errors.some((e) => e.includes("folder name")));
  check("summary over the limit is an error", validateLesson({ ...base, summary: "x".repeat(241) }, "a-b").errors.some((e) => e.includes("limit")));
  check("unknown category is an error", validateLesson({ ...base, category: "misc" }, "a-b").errors.length > 0);
  check("superseded needs superseded_by", validateLesson({ ...base, status: "superseded" }, "a-b").errors.some((e) => e.includes("superseded_by")));
  check("a bad regex is an error", validateLesson({ ...base, triggers: { tools: ["("] } }, "a-b").errors.some((e) => e.includes("bad regex")));
  check("input without tools is an error", validateLesson({ ...base, triggers: { input: ["x"] } }, "a-b").errors.some((e) => e.includes("needs triggers.tools")));
  check("an unknown trigger is an error", validateLesson({ ...base, triggers: { files: ["x"] } }, "a-b").errors.some((e) => e.includes("unknown trigger")));
  check("a lesson that can never fire is a warning", validateLesson({ ...base, triggers: {} }, "a-b").warnings.some((w) => w.includes("never injected")));
  check("an unknown key is a warning, not an error", (() => { const r = validateLesson({ ...base, colour: "red" }, "a-b"); return !r.errors.length && r.warnings.some((w) => w.includes("colour")); })());
  check("missing frontmatter is an error", validateLesson(null, "a-b").errors.length === 1);
}

// ---- workspace discovery
const ws = makeWorkspace("ws");
{
  const deep = path.join(ws, "content", "missions", "m1");
  fs.mkdirSync(deep, { recursive: true });
  check("finds the workspace above cwd", findWorkspace(deep, {}) === ws);
  check("DODD_HOME wins when it holds content/", findWorkspace(os.tmpdir(), { DODD_HOME: ws }) === ws);
  check("a stale JARVIS_HOME cannot select a hook workspace", findWorkspace(os.tmpdir(), { JARVIS_HOME: ws }) === null);
  const stale = path.join(ws, "stale");
  fs.mkdirSync(path.join(stale, "content"), { recursive: true });
  fs.writeFileSync(path.join(stale, "jarvis.config.yaml"), "{}");
  check("hook discovery skips a nested legacy config", findWorkspace(stale, {}) === ws);
  check("no workspace outside one", findWorkspace(os.tmpdir(), {}) === null);
}

// ---- loading, cache, matching
writeLesson(ws, "heredoc", { severity: "high", triggers: { tools: ["^Bash$"], input: ["<<\\s*'?EOF"] } });
writeLesson(ws, "kafka", { category: "topic", triggers: { prompt: ["kafka", "consumer lag"] } });
writeLesson(ws, "lag-flag", { category: "topic", triggers: { prompt: ["lag"] } });
writeLesson(ws, "verify", { category: "behaviour", always: true, triggers: {} });
writeLesson(ws, "scoped", { category: "topic", triggers: { prompt: ["kafka"], cwd: ["**/other-repo"] } });
writeLesson(ws, "old", { status: "retired", triggers: { prompt: ["kafka"] } });
writeLesson(ws, "broken", {}, "---\ntype: lesson\nid: [unclosed\n---\n");
fs.mkdirSync(path.join(ws, "content", "vault", "lessons", "_template"), { recursive: true });
{
  const { lessons, problems } = loadLessons(ws);
  check("valid lessons load; a broken one is reported, not loaded", lessons.length === 6 && problems.some((p) => p.id === "broken" && p.errors.length), `${lessons.length} ${JSON.stringify(problems)}`);
  check("_template folders are skipped", !lessons.some((l) => l.id === "_template") && !problems.some((p) => p.id === "_template"));
  check("the index cache is written", fs.existsSync(path.join(ws, ".dodd", "lessons", "index.json")));
  writeLesson(ws, "kafka", { category: "topic", title: "Kafka changed", triggers: { prompt: ["kafka", "consumer lag"] } });
  check("an edited lesson invalidates the cache", loadLessons(ws).lessons.find((l) => l.id === "kafka")?.title === "Kafka changed");

  const all = loadLessons(ws).lessons;
  const p = matchPrompt(all, "We see Kafka consumer lag on the analytics topic", ws).map((l) => l.id);
  check("prompt keywords match, best score first", p[0] === "kafka" && p.includes("lag-flag"), p.join(","));
  check("retired lessons never match", !p.includes("old"));
  check("cwd-scoped lessons match only there", !p.includes("scoped") && matchPrompt(all, "kafka", path.join(tmpRoot, "x", "other-repo")).some((l) => l.id === "scoped"));
  check("a keyword matches whole words only (lag is not flag)", !matchPrompt(all, "set the feature flag", ws).some((l) => l.id === "lag-flag"));
  {
    const ordinary = ["Fix the failing test in the parser, please.", "What does the parser do?", "Is it ready, and can we ship it to the users?"], broad = ["the", " A ", ",", ".", "é", "и"], own = ["kafka", "port", "c", "c#", "->", "deploy the app", "部署"];
    check("broadPrompts names common words, single marks and single letters of another script, and no real keyword", JSON.stringify(broadPrompts([...broad, ...own, ""])) === JSON.stringify(broad), broadPrompts([...broad, ...own, ""]).join("|"));
    const fires = (kw, text) => matchPrompt([{ ...all[0], id: "x", status: "active", triggers: { ...all[0].triggers, cwd: [], prompt: [kw] } }], text, ws).length === 1;
    check("such a letter does match inside a longer word, and a latin one doesn't", fires("и", "проверить тесты") && !fires("c", "check"));
    check("and a common word matches ordinary messages", ordinary.every((text) => broad.some((kw) => fires(kw, text))));
  }
  check("an empty prompt matches nothing", matchPrompt(all, "  ", ws).length === 0);
  const t = matchTool(all, "Bash", { command: "cat <<'EOF'\nhi\nEOF" }, ws).map((l) => l.id);
  check("tool + input regexes match a heredoc", t.length === 1 && t[0] === "heredoc", t.join(","));
  check("input must match when the lesson has input regexes", matchTool(all, "Bash", { command: "ls -la" }, ws).length === 0);
  check("the tool regex must match", matchTool(all, "Read", { command: "cat <<EOF" }, ws).length === 0);
  check("a plain lesson ignores echoed text", matchTool(all, "Bash", { command: "echo \"cat <<'EOF'\"" }, ws).length === 0);
  check("a plain lesson ignores a heredoc's body", matchTool(all, "Bash", { command: "cat > a.txt <<'X'\nrun <<'EOF' here\nX" }, ws).length === 0);
  const sk = commandSkeleton(`git commit -m "push it" && curl "https://x/app/rest" && sed 's/a/b/' f`);
  check("commandSkeleton empties message text and keeps other quoted strings", sk === `git commit -m "" && curl "https://x/app/rest" && sed 's/a/b/' f`, sk);
  check("the always set holds only always: true", alwaysSet(all, ws).map((l) => l.id).join() === "verify");
  check("cwd globs: ** spans folders", cwdMatches({ triggers: { cwd: ["C:/work/**/web-app*"] } }, "C:\\work\\qa\\web-app-fixes"));

  const { text, ids } = formatLessons(all, 400);
  check("formatting stays under the cap", text.length <= 400 && ids.length >= 1 && ids.length < all.length, `${text.length} ${ids.length}`);
  check("a cap too small for one lesson injects nothing", formatLessons(all, 100).text === "");
  check("the block is labelled as reference data", text.startsWith(HEADER));
  check("summaries are flattened to one line", !formatLessons([{ ...all[0], summary: "a\nb\nc" }], 1000).text.split("\n").slice(1).some((l) => l === "b"));
  check("nothing to inject means empty text", formatLessons([], 1000).text === "");
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `l${i}`, title: `Lesson ${i}`, summary: "s".repeat(180), path: `l${i}.md` }));
  // Longer than one lesson's line, so they never fit into what the lessons leave by chance.
  const own = [`This session: ${"a".repeat(230)}`, `Warning: ${"b".repeat(230)}`], shown = formatLessons(many, 1500, { extra: own });
  check("many lessons don't push out the session's own lines", own.every((l) => shown.text.includes(l)) && shown.ids.length >= 3 && shown.text.length <= 1500, shown.text);
  check("...nor long lines all the lessons", formatLessons(many, 1500, { extra: ["w".repeat(400), "v".repeat(400), "u".repeat(400)] }).ids.length >= 2);
}

// ---- session state
{
  rememberFired(ws, "s1", undefined, ["kafka"]);
  check("fired lessons are remembered per session", firedInSession(ws, "s1").has("kafka"));
  check("a subagent has its own set", !firedInSession(ws, "s1", "agent-7").has("kafka"));
  rememberFired(ws, "s1", undefined, ["verify"], { reset: true });
  check("a reset (after compaction) forgets earlier lessons", !firedInSession(ws, "s1").has("kafka") && firedInSession(ws, "s1").has("verify"));
}

// ---- the hook, end to end
{
  const prompt = runHook("prompt", { session_id: "e2e", cwd: ws, prompt: "kafka consumer lag again" });
  const ctx = prompt.out?.hookSpecificOutput?.additionalContext ?? "";
  check("prompt hook exits 0 and injects the match", prompt.status === 0 && ctx.includes("Kafka changed"), JSON.stringify(prompt.out) + prompt.stderr);
  check("prompt hook names its event", prompt.out?.hookSpecificOutput?.hookEventName === "UserPromptSubmit");
  check("prompt hook stays under its cap", ctx.length <= CAPS.prompt);
  const again = runHook("prompt", { session_id: "e2e", cwd: ws, prompt: "kafka consumer lag again" });
  check("the same lesson is not injected twice in a session", again.status === 0 && again.out === null, JSON.stringify(again.out));
  const sub = runHook("prompt", { session_id: "e2e", agent_id: "sub-1", cwd: ws, prompt: "kafka" });
  check("a subagent still gets it", (sub.out?.hookSpecificOutput?.additionalContext ?? "").length > 0);
  const tool = runHook("tool", { session_id: "e2e", cwd: ws, tool_name: "Bash", tool_input: { command: "cat <<EOF\nx\nEOF" } });
  check("tool hook injects on a matching call", tool.out?.hookSpecificOutput?.hookEventName === "PreToolUse" && tool.out.hookSpecificOutput.additionalContext.includes("Title heredoc"), JSON.stringify(tool.out));
  check("tool hook never blocks the call", tool.out && !("permissionDecision" in tool.out.hookSpecificOutput) && !("decision" in tool.out));
  const start = runHook("session-start", { session_id: "e2e-2", cwd: ws, source: "startup" });
  check("session start injects the always set and the count", (start.out?.hookSpecificOutput?.additionalContext ?? "").includes("Title verify") && start.out.hookSpecificOutput.additionalContext.includes("active lessons"));
  const fired = fs.readFileSync(path.join(ws, ".dodd", "lessons", "fired.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  check("every injection is logged", fired.some((e) => e.lesson === "heredoc" && e.event === "PreToolUse" && e.tool === "Bash") && fired.some((e) => e.event === "UserPromptSubmit"));
  check("DODD_LESSONS=0 turns the hook off", runHook("prompt", { session_id: "off", cwd: ws, prompt: "kafka" }, { DODD_LESSONS: "0" }).out === null);
  check("DODD_LESSONS_TOOL=0 turns off only the tool part", runHook("tool", { session_id: "off2", cwd: ws, tool_name: "Bash", tool_input: { command: "cat <<EOF" } }, { DODD_LESSONS_TOOL: "0" }).out === null && runHook("prompt", { session_id: "off2", cwd: ws, prompt: "kafka" }, { DODD_LESSONS_TOOL: "0" }).out !== null);
  const hooksJson = JSON.parse(fs.readFileSync(path.join(path.dirname(HOOK), "hooks.json"), "utf8"));
  const lessonEntries = hooksJson.hooks.PreToolUse.filter((e) => e.hooks.some((h) => /lessons-hook\.mjs"? tool/.test(h.command)));
  const isGuardsOnly = (e) => e.hooks.some((h) => h.command.includes("--guards-only"));
  const fullEntry = lessonEntries.find((e) => !isGuardsOnly(e));
  const guardEntry = lessonEntries.find(isGuardsOnly);
  const toolMatcher = new RegExp(fullEntry?.matcher ?? "$^");
  check("the full tool matcher covers Bash and MCP tools but not Read/Edit/Write", toolMatcher.test("Bash") && toolMatcher.test("mcp__x__searchJiraIssuesUsingJql") && !["Read", "Edit", "Write", "MultiEdit"].some((t) => toolMatcher.test(t)));
  const guardMatcher = new RegExp(guardEntry?.matcher ?? "$^");
  check("a guards-only entry covers Edit, Write and MultiEdit, not Read or Bash", lessonEntries.length === 2 && ["Edit", "Write", "MultiEdit"].every((t) => guardMatcher.test(t)) && !["Read", "Bash", "NotebookEdit"].some((t) => guardMatcher.test(t)), JSON.stringify(lessonEntries.map((e) => e.matcher)));
  check("outside a workspace the hook is silent", (() => { const r = runHook("prompt", { session_id: "x", cwd: os.tmpdir(), prompt: "kafka" }); return r.status === 0 && r.out === null; })());
  check("bad stdin is silent", (() => { const r = spawnSync(process.execPath, [HOOK, "prompt"], { input: "not json", encoding: "utf8", env: HOOK_ENV }); return r.status === 0 && r.stdout === ""; })());
  check("an unknown mode is silent", (() => { const r = spawnSync(process.execPath, [HOOK, "nope"], { input: "{}", encoding: "utf8", env: HOOK_ENV }); return r.status === 0 && r.stdout === ""; })());
  // A header above the limit (100,000 characters when written out) is one that can't be read: that lesson is left out and
  // named, and the session goes on with the others.
  const says = {};
  const sized = (chars) => ["---", "type: lesson", "id: other", "title: Other", "summary: Summary for other.", "category: behaviour", "always: true", "status: active", "severity: medium", "created: 2026-10-01", "last_verified: 2026-10-23", `note: &n ${"n".repeat(chars)}`, `notes: [${Array(80).fill("*n").join(", ")}]`, "---", ""].join("\n");
  for (const [name, text] of [["under", sized(1000)], ["over", sized(1300)], ["broken", "---\ntype: lesson\nid: [unclosed\n---\n"]]) {
    const at = makeWorkspace(`header-${name}`);
    writeLesson(at, "good", { category: "behaviour", always: true, triggers: {} });
    writeLesson(at, "other", {}, text);
    const r = runHook("session-start", { session_id: "z", cwd: at, source: "startup" });
    const { lessons, problems } = loadLessons(at);
    says[name] = { status: r.status, stderr: r.stderr, good: JSON.stringify(r.out).includes("Summary for good"), other: JSON.stringify(r.out).includes("Summary for other"), loaded: lessons.map((l) => l.id).join(), errors: problems.filter((p) => p.errors.length).map((p) => p.id).join(), prompt: runHook("prompt", { session_id: "z", cwd: at, prompt: "hello" }).status };
  }
  const goesOn = { status: 0, stderr: "", good: true, other: false, loaded: "good", errors: "other", prompt: 0 };
  check("a header just under the limit gives its lesson", JSON.stringify(says.under) === JSON.stringify({ ...goesOn, other: true, loaded: "good,other", errors: "" }), JSON.stringify(says.under));
  check("a header above the limit stops no session: the hook does as with broken YAML", [says.over, says.broken].every((s) => JSON.stringify(s) === JSON.stringify(goesOn)), JSON.stringify(says));
  const empty = makeWorkspace("empty");
  check("a workspace with no lessons is silent", runHook("session-start", { session_id: "y", cwd: empty, source: "startup" }).out === null);
}

// ---- import check
{
  const imp = makeWorkspace("imports");
  fs.writeFileSync(path.join(imp, "CLAUDE.md"), "# ws\n\n@../core/CLAUDE.core.md\n");
  const cj = path.join(tmpRoot, "claude.json");
  fs.writeFileSync(cj, JSON.stringify({ projects: { [imp.replace(/\\/g, "/")]: { hasClaudeMdExternalIncludesApproved: false } } }));
  check("unapproved external imports are detected", externalImportsUnapproved(imp, { claudeJson: cj }));
  for (let i = 0; i < 12; i++) writeLesson(imp, `always-${i}`, { category: "behaviour", always: true, triggers: {}, summary: "s".repeat(230) });
  const said = runHook("session-start", { session_id: "imp-1", cwd: imp, source: "startup" }, { DODD_CLAUDE_JSON: cj }).out?.hookSpecificOutput?.additionalContext ?? "";
  const shown = said.match(/^- Title always-/gm)?.length ?? 0;
  check("the warning about missing instructions stands before the session's other lines", said.includes("Warning: CLAUDE.md here imports") && said.indexOf("Warning: CLAUDE.md here imports") < said.indexOf("session_id: imp-1"), said);
  check("the warning names what those files bring, not Dodd's own rules, and the whole way back after a No", said.includes("a pack's rules") && !/core Dodd instructions/.test(said) && said.includes("External CLAUDE.md includes") && said.includes("Check with /memory."), said);
  check("a session start says how many always-on lessons didn't fit, and where they are", shown > 0 && said.includes(`(Always-on lessons that didn't fit here: ${12 - shown}. They are in content/vault/lessons`), said);
  fs.writeFileSync(cj, JSON.stringify({ projects: { [imp]: { hasClaudeMdExternalIncludesApproved: true } } }));
  check("approved imports are fine", !externalImportsUnapproved(imp, { claudeJson: cj }));
  fs.writeFileSync(path.join(imp, "CLAUDE.md"), "# ws\n\n@./local.md\n");
  fs.writeFileSync(cj, JSON.stringify({ projects: { [imp]: { hasClaudeMdExternalIncludesApproved: false } } }));
  check("imports inside the workspace need no approval", !externalImportsUnapproved(imp, { claudeJson: cj }));
  check("an unreadable claude.json says nothing", !externalImportsUnapproved(imp, { claudeJson: path.join(tmpRoot, "missing.json") }));
}

// ---- guards and the Stop hook
{
  const g = makeWorkspace("guards");
  writeLesson(g, "no-secret-cat", { severity: "high", guard: "ask", triggers: { tools: ["^Bash$"], input: ["cat\\s+\\.env"] } });
  writeLesson(g, "plain", { triggers: { tools: ["^Bash$"], input: ["cat"] } });
  check("a guard without a tool trigger is an error", validateLesson({ type: "lesson", id: "x", title: "t", summary: "s", category: "action", status: "active", severity: "low", created: "2026-10-01", last_verified: "2026-10-01", guard: "ask", triggers: {} }, "x").errors.some((e) => e.includes("guard needs")));
  const call = { session_id: "g1", cwd: g, tool_name: "Bash", tool_input: { command: "cat .env" } };
  const r1 = runHook("tool", call);
  const o = r1.out?.hookSpecificOutput ?? {};
  check("a guard lesson asks before the call", o.permissionDecision === "ask" && o.permissionDecisionReason.includes("no-secret-cat"), JSON.stringify(r1.out));
  check("plain lessons still come as context with a guard", (o.additionalContext ?? "").includes("Title plain"));
  check("a guard applies every time, not once per session", runHook("tool", call).out?.hookSpecificOutput?.permissionDecision === "ask");
  writeLesson(g, "no-secret-cat", { severity: "high", guard: "deny", triggers: { tools: ["^Bash$"], input: ["cat\\s+\\.env"] } });
  check("a deny guard refuses the call", runHook("tool", { ...call, session_id: "g2" }).out?.hookSpecificOutput?.permissionDecision === "deny");

  // tool --guards-only (Edit, Write, MultiEdit): guards gate, plain lessons stay out.
  const e = makeWorkspace("edit-guards");
  const profileRe = '"file_path"\\s*:\\s*"[^"]*profiles[\\\\/]+[A-Z][A-Z0-9_-]*\\.ya?ml"';
  writeLesson(e, "profile-edit", { severity: "high", guard: "ask", triggers: { tools: ["^(Edit|Write|MultiEdit|Bash)$"], input: [profileRe] } });
  writeLesson(e, "bash-only-guard", { guard: "deny", triggers: { tools: ["^Bash$"] } });
  writeLesson(e, "plain-edit", { triggers: { tools: ["^(Edit|Write|MultiEdit)$"] } });
  const G = ["tool", "--guards-only"];
  const editCall = (tool_name, file_path, session_id = "lw-e1") => ({ session_id, cwd: e, tool_name, tool_input: { file_path, old_string: "a", new_string: "b" } });
  const stateDir = path.join(e, ".dodd", "lessons");
  const plainEdit = runHook(G, editCall("Edit", path.join(e, "notes", "readme.md")));
  check("guards-only: a plain lesson never fires on Edit", plainEdit.status === 0 && plainEdit.out === null, JSON.stringify(plainEdit.out) + plainEdit.stderr);
  check("guards-only: a guard for another tool leaves Edit alone", runHook(G, editCall("Write", "C:\\work\\repo\\src\\a.ts")).out === null);
  check("guards-only: no match writes no session state and no log", !fs.existsSync(path.join(stateDir, "sessions")) && !fs.existsSync(path.join(stateDir, "fired.jsonl")));
  const winProfile = "C:\\work\\ws\\profiles\\APP.yaml";
  const asks = ["Edit", "Write", "MultiEdit"].map((t) => runHook(G, editCall(t, winProfile)).out?.hookSpecificOutput ?? {});
  check("guards-only: a guard matching file_path asks on Edit, Write and MultiEdit (Windows path)", asks.every((o) => o.permissionDecision === "ask" && o.permissionDecisionReason.includes("profile-edit")), JSON.stringify(asks));
  check("guards-only: the ask carries no lesson context", asks.every((o) => !("additionalContext" in o) && o.hookEventName === "PreToolUse"));
  check("guards-only: a POSIX profile path asks too", runHook(G, editCall("Edit", "/home/u/ws/profiles/APP.yml")).out?.hookSpecificOutput?.permissionDecision === "ask");
  check("guards-only: a file that is not a profile is not gated", runHook(G, editCall("Edit", "C:\\work\\ws\\profiles\\notes.md")).out === null);
  const guardLog = fs.readFileSync(path.join(stateDir, "fired.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  check("guards-only: each ask is logged as a guard decision only", guardLog.length === 4 && guardLog.every((x) => x.event === "PreToolUse:guard-ask" && x.lesson === "profile-edit"), JSON.stringify(guardLog));
  check("guards-only: DODD_LESSONS_TOOL=0 turns it off", runHook(G, editCall("Edit", winProfile), { DODD_LESSONS_TOOL: "0" }).out === null);

  const transcript = path.join(tmpRoot, "transcript.jsonl");
  fs.writeFileSync(transcript, Array.from({ length: 25 }, () => '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash"}]}}').join("\n"));
  runHook("session-start", { session_id: "st1", cwd: g, source: "startup" });
  const stop1 = runHook("stop", { session_id: "st1", cwd: g, transcript_path: transcript });
  check("Stop reminds once when a substantial session has no log", stop1.out?.decision === "block" && stop1.out.reason.includes("dodd:session-summary"), JSON.stringify(stop1.out));
  check("Stop does not remind again right away", runHook("stop", { session_id: "st1", cwd: g, transcript_path: transcript }).out === null);
  const longer = path.join(tmpRoot, "longer.jsonl");
  fs.writeFileSync(longer, Array.from({ length: 70 }, () => '{"type":"tool_use"}').join("\n"));
  check("Stop re-arms after 40 more tool calls", runHook("stop", { session_id: "st1", cwd: g, transcript_path: longer }).out?.decision === "block");
  const longest = path.join(tmpRoot, "longest.jsonl");
  fs.writeFileSync(longest, Array.from({ length: 200 }, () => '{"type":"tool_use"}').join("\n"));
  check("Stop reminds at most 3 times a session", runHook("stop", { session_id: "st1", cwd: g, transcript_path: longest }).out?.decision === "block" && runHook("stop", { session_id: "st1", cwd: g, transcript_path: longest.replace("longest", "longest") }).out === null);
  check("Stop never continues while a continuation runs", runHook("stop", { session_id: "st2", cwd: g, transcript_path: transcript, stop_hook_active: true }).out === null);
  check("DODD_LESSONS_STOP=0 silences the reminder", runHook("stop", { session_id: "st3", cwd: g, transcript_path: transcript }, { DODD_LESSONS_STOP: "0" }).out === null);
  const small = path.join(tmpRoot, "small.jsonl");
  fs.writeFileSync(small, '{"type":"tool_use"}\n');
  check("a short session gets no reminder", runHook("stop", { session_id: "st4", cwd: g, transcript_path: small }).out === null);
  runHook("session-start", { session_id: "st5", cwd: g, source: "startup" });
  // The Stop hook compares the log's mtime with the recorded start. Linux stamps file
  // times from a coarser clock than Date.now(), so a log written within milliseconds of
  // the start can look older than it; backdate the start so the check is about the rule.
  updateSessionState(g, "st5", undefined, { startedAt: new Date(Date.now() - 60_000).toISOString() });
  const sdir = path.join(g, "content", "missions", "m", "sessions", "2026-10-23-x");
  fs.mkdirSync(sdir, { recursive: true });
  fs.writeFileSync(path.join(sdir, "summary.md"), "# x\n");
  check("no reminder once a session log was written", runHook("stop", { session_id: "st5", cwd: g, transcript_path: transcript }).out === null);
  const past = new Date(Date.now() - 3600_000);
  fs.utimesSync(path.join(sdir, "summary.md"), past, past);
  const tags = `tags: [${Array.from({ length: 700 }, (_, i) => `a-topic-${i}`).join(", ")}]\n`;
  for (const [i, header] of ["---\n" + tags, "\uFEFF---\n"].entries()) {
    const id = `eeee111${i}-0000-4000-8000-000000000001`, own = path.join(g, "content", "missions", "m", "sessions", `2026-10-22-${i}`);
    fs.mkdirSync(own, { recursive: true });
    fs.writeFileSync(path.join(own, "handoff.md"), `${header}type: session\nsession_id: ${id}\n---\n\n# Saved\n`);
    check(`no reminder for a log with ${i ? "a byte-order mark" : "a long header"}`, runHook("stop", { session_id: id, cwd: g, transcript_path: transcript }).out === null);
  }
  runHook("session-start", { session_id: "st8", cwd: g, source: "startup" });
  check("an older log does not count for a new session", runHook("stop", { session_id: "st8", cwd: g, transcript_path: transcript }).out?.decision === "block");
  const mdir = path.join(g, "content", "missions", "general", "sessions", "2026-10-23-y");
  fs.mkdirSync(mdir, { recursive: true });
  fs.writeFileSync(path.join(mdir, "summary.md"), "# y\n");
  check("a general-mission session log counts too", runHook("stop", { session_id: "st8", cwd: g, transcript_path: longest }).out === null);
  const sc = runHook("stop", { session_id: "st6", cwd: g, transcript_path: small, last_assistant_message: "Fixed: all tests pass." }, { DODD_LESSONS_SELFCHECK: "1" });
  check("the opt-in self-check fires on completion claims", sc.out?.decision === "block" && sc.out.reason.includes("self-check"), JSON.stringify(sc.out));
  runHook("stop", { session_id: "st6", cwd: g, transcript_path: small, stop_hook_active: true, last_assistant_message: "Evidence: the test run above. The second claim was an estimate; softened." }, { DODD_LESSONS_SELFCHECK: "1" });
  const outcomes = fs.readFileSync(path.join(g, ".dodd", "lessons", "fired.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.session === "st6");
  check("the self-check's follow-up turn logs its outcome once", outcomes.filter((e) => e.lesson === "stop:self-check:corrected").length === 1, JSON.stringify(outcomes.map((e) => e.lesson)));
  check("without the opt-in there is no self-check", runHook("stop", { session_id: "st7", cwd: g, transcript_path: small, last_assistant_message: "Fixed." }).out === null);
  const start = runHook("session-start", { session_id: "sess-key-1", cwd: g, source: "startup" });
  check("session start gives the session key for logs", (start.out?.hookSpecificOutput?.additionalContext ?? "").includes("session_id: sess-key-1 with harness: claude-code"));

  // With real session ids, only this session's own log silences its reminder (parallel sessions).
  const idA = "aaaa1111-2222-3333-4444-555566667777";
  const idB = "bbbb1111-2222-3333-4444-555566667777";
  runHook("session-start", { session_id: idA, cwd: g, source: "startup" });
  const odir = path.join(g, "content", "missions", "general", "sessions", "2026-10-24-other");
  fs.mkdirSync(odir, { recursive: true });
  fs.writeFileSync(path.join(odir, "summary.md"), `---\ntype: session\nsession_id: ${idB}\n---\n# other\n`);
  check("another session's log does not silence this session's reminder", runHook("stop", { session_id: idA, cwd: g, transcript_path: transcript }).out?.decision === "block");
  const adir = path.join(g, "content", "missions", "general", "sessions", "2026-10-24-mine");
  fs.mkdirSync(adir, { recursive: true });
  fs.writeFileSync(path.join(adir, "summary.md"), `---\ntype: session\nclaude_session: ${idA}\n---\n# mine\n`);
  check("this session's own log (older key claude_session) silences it", runHook("stop", { session_id: idA, cwd: g, transcript_path: longer }).out === null);

  const resumedId = "cccc3333-0000-1111-2222-333344445555";
  const handoff = path.join(adir, "handoff.md");
  fs.writeFileSync(handoff, `---\ntype: session\nsession_id: ${resumedId}\n---\n# Moved handoff\n`);
  fs.utimesSync(handoff, past, past);
  runHook("session-start", { session_id: resumedId, cwd: g, source: "resume" });
  check("a moved handoff with the same ID suppresses the resumed session reminder", runHook("stop", { session_id: resumedId, cwd: g, transcript_path: transcript }).out === null);
}

// ---- session ids in log frontmatter (one key, older keys still read)
{
  const { sessionIdsInHead, SESSION_ID_KEYS } = await import("./session-roots.mjs");
  const id = "abcd1234-0000-1111-2222-333344445555";
  check("SESSION_ID_KEYS starts with session_id", SESSION_ID_KEYS[0] === "session_id");
  check("session ids: session_id, claude_session, codex_session, antigravity_session",
    ["session_id", "claude_session", "codex_session", "antigravity_session"].every((k) => sessionIdsInHead(`---\n${k}: ${id}\n---\n`)[0] === id));
  check("session ids: a list and a trailing comment", sessionIdsInHead(`---\nsession_ids: [${id}, 'efgh5678-x']\nclaude_session: ${id}   # same\n---\n`).join(",") === `${id},efgh5678-x`);
  check("session ids: none outside the frontmatter", sessionIdsInHead(`# t\nsession_id: ${id}\n`).length === 0);
  const ex = (await import("./logs.mjs")).extractFromLog((await import("./logs.mjs")).parseLog(`---\ntype: interaction-log\nschema: 2\ndate: 2026-10-23\nsession: x\ncodex_session: ${id}\n---\n`));
  check("extractFromLog reads the id from any key", ex.sessionId === id);
}

// ---- interaction logs
const v2log = (signals, extra = "") => `---\ntype: interaction-log\nschema: 2\ndate: 2026-10-23\nsession: 2026-10-23-x\nclaude_session: c-1\n---\n\n# Log\n\n\`\`\`yaml\nskills-used: []\n\`\`\`\n\n\`\`\`yaml\nfriction-signals:\n${signals}\n\`\`\`\n${extra}`;
const sig = (o) => Object.entries(o).map(([k, v], i) => `${i === 0 ? "  - " : "    "}${k}: ${typeof v === "object" ? JSON.stringify(v) : JSON.stringify(v)}`).join("\n");
{
  const good = parseLog(v2log(sig({ type: "workaround", skill: "Bash", severity: "low", what: "w", "root-cause": "r", improvement: "i", "recurrence-of": "heredoc" })));
  check("a valid v2 log validates", validateLog(good, new Set(["heredoc"])).errors.length === 0, JSON.stringify(validateLog(good)));
  const badType = parseLog(v2log(sig({ type: "tool-gotcha", severity: "low", what: "w", "root-cause": "r", improvement: "i" })));
  check("v2 rejects a type outside the list", validateLog(badType).errors.some((e) => e.includes("tool-gotcha")));
  const noRoot = parseLog(v2log(sig({ type: "retry", severity: "low", what: "w", improvement: "i" })));
  check("v2 requires root-cause", validateLog(noRoot).errors.some((e) => e.includes("root-cause")));
  const v1 = parseLog("---\ntype: interaction-log\n---\n```yaml\nfriction-signals:\n  - type: tool-gotcha\n```\n");
  const v1r = validateLog(v1);
  check("an older log is legacy: warnings, no errors", v1r.schema === 1 && v1r.errors.length === 0 && v1r.warnings.length > 0);
  check("an unknown recurrence-of is a warning", validateLog(good, new Set()).warnings.some((w) => w.includes("not a lesson")));
  const withCand = parseLog(v2log(sig({ type: "workaround", severity: "low", what: "w", "root-cause": "r", improvement: "i", "lesson-candidate": { title: "New one", summary: "Do this.", category: "action" } }), "\n```yaml\nlesson-candidates:\n  - { title: Other, summary: Also this. }\n```\n"));
  const ex = extractFromLog(withCand);
  check("candidates come from signals and the lesson-candidates block", ex.candidates.length === 2 && ex.sessionId === "c-1", JSON.stringify(ex));
  const badCand = parseLog(v2log(sig({ type: "workaround", severity: "low", what: "w", "root-cause": "r", improvement: "i", "lesson-candidate": { title: "x", summary: "y".repeat(300) } })));
  check("an over-long candidate summary is an error and is not extracted", validateLog(badCand).errors.some((e) => e.includes("limit")) && extractFromLog(badCand).candidates.length === 0);
  check("a broken YAML block is reported, the rest still parses", parseLog("```yaml\nfriction-signals: [\n```\n```yaml\nskills-used: []\n```\n").errors.length === 1);
  const covered = (coverage) => validateLog(parseLog(v2log(" []", `\n\`\`\`yaml\nfriction-coverage: ${JSON.stringify(coverage)}\n\`\`\`\n`)));
  check("observed no-friction coverage can be complete", covered({ status: "complete", reconciled: true, unrecorded: 0, note: "Compared artifacts; no friction observed." }).warnings.length === 0);
  check("partial coverage is visible without invalidating a log", covered({ status: "partial", note: "Some tool results unavailable." }).errors.length === 0 && covered({ status: "partial", note: "Some tool results unavailable." }).warnings.some(w => w.includes("partial")));
  check("unavailable telemetry warns", covered({ status: "unavailable", note: "No transcript." }).warnings.some(w => w.includes("unavailable")));
  check("complete coverage with an omitted failure warns", covered({ status: "complete", reconciled: true, unrecorded: 1, note: "One tooling failure still omitted." }).warnings.some(w => w.includes("unrecorded")));
  check("unreconciled complete coverage warns", covered({ status: "complete", reconciled: false, note: "Not compared yet." }).warnings.some(w => w.includes("without reconciling")));
  check("invalid coverage status and event count are errors", covered({ status: "guessed", unrecorded: -1, note: "x" }).errors.length === 2);
  check("legacy logs need no coverage declaration", validateLog(parseLog(v2log(" []"))).errors.length === 0 && validateLog(parseLog(v2log(" []"))).warnings.length === 0);
}

// ---- the queue: intake, decisions, escalation
{
  const q = makeWorkspace("queue");
  writeLesson(q, "heredoc", { triggers: { tools: ["^Bash$"], input: ["<<"] } });
  const logDir = path.join(q, "content", "missions", "m1", "sessions", "2026-10-23-a");
  fs.mkdirSync(logDir, { recursive: true });
  fs.writeFileSync(
    path.join(logDir, "interaction-log.md"),
    v2log(
      `${sig({ type: "workaround", severity: "low", what: "heredoc broke", "root-cause": "git-bash", improvement: "use Write", "recurrence-of": "heredoc" })}\n${sig({ type: "tooling-limit", severity: "medium", what: "w", "root-cause": "r", improvement: "i", "lesson-candidate": { title: "Kibana index lag", summary: "Kibana lags 15-30 min; widen the time range.", category: "topic", triggers: { prompt: ["kibana"] } } })}`,
    ),
  );
  // the hook fired heredoc in this Claude session, so the recurrence happened after injection
  fs.mkdirSync(path.join(q, ".dodd", "lessons"), { recursive: true });
  fs.writeFileSync(path.join(q, ".dodd", "lessons", "fired.jsonl"), JSON.stringify({ at: new Date().toISOString(), session: "c-1", event: "PreToolUse", lesson: "heredoc" }) + "\n");
  const c1 = runIntake(q, { memDir: null });
  check("intake queues the candidate and the recurrence", c1.candidates === 1 && c1.recurrences === 1, JSON.stringify(c1));
  check("intake knows the recurrence came after injection", readQueue(q).recurrences.heredoc[0].fired === true);
  const c2 = runIntake(q, { memDir: null });
  check("an unchanged log is not read twice", c2.logsRead === 0 && readQueue(q).items.length === 1);
  // Session logs are found in every session root (session-roots.mjs), templates never.
  for (const rel of ["missions/general/sessions/2026-10-23-m", "missions/general/sessions/_template", "missions/_template/sessions/2026-10-23-t"]) {
    fs.mkdirSync(path.join(q, "content", ...rel.split("/")), { recursive: true });
    fs.writeFileSync(path.join(q, "content", ...rel.split("/"), "interaction-log.md"), v2log(sig({ type: "retry", severity: "low", what: "w", "root-cause": "r", improvement: "i" })));
  }
  const found = listLogs(q).map((l) => `${l.parent.kind}:${l.mission}:${l.rel}`);
  check(
    "listLogs reads every mission's sessions and skips templates",
    found.includes("mission:general:missions/general/sessions/2026-10-23-m/interaction-log.md") &&
      found.some((f) => f.startsWith("mission:m1:")) &&
      !found.some((f) => f.includes("_template")),
    JSON.stringify(found),
  );
  const parsedPath = parseSessionPath("content\\missions\\m1\\sessions\\2026-10-23-i\\summary.md");
  check("parseSessionPath finds the session and its parent", parsedPath?.parent.kind === "mission" && parsedPath.parent.home === "missions/m1" && parsedPath.rest === "summary.md" && parseSessionPath("missions/m1/README.md") === null && parseSessionPath("missions/m1/sessions/_template/summary.md") === null);
  check("listSessionFolders and parseSessionPath agree", listSessionFolders(path.join(q, "content")).every((s) => parseSessionPath(s.rel)?.rel === s.rel));
  // A log without claude_session: the session id comes from the sibling summary.md.
  const logDir2 = path.join(q, "content", "missions", "m1", "sessions", "2026-10-23-b");
  fs.mkdirSync(logDir2, { recursive: true });
  fs.writeFileSync(path.join(logDir2, "summary.md"), "---\nsession_id: c-1\n---\n# b\n");
  fs.writeFileSync(path.join(logDir2, "interaction-log.md"), v2log(sig({ type: "retry", severity: "low", what: "again", "root-cause": "r", improvement: "i", "recurrence-of": "heredoc" })).replace("claude_session: c-1\n", ""));
  runIntake(q, { memDir: null });
  check("without claude_session the summary.md session_id joins the fire log", readQueue(q).recurrences.heredoc.find((r) => r.session === "2026-10-23-b")?.fired === true);
  // The lesson fired in that session, but only after the problem: the log says injected: false.
  const logDir3 = path.join(q, "content", "missions", "m1", "sessions", "2026-10-23-c");
  fs.mkdirSync(logDir3, { recursive: true });
  fs.writeFileSync(path.join(logDir3, "interaction-log.md"), v2log(sig({ type: "workaround", severity: "low", what: "before the hook", "root-cause": "r", improvement: "i", "recurrence-of": "heredoc", injected: false })));
  runIntake(q, { memDir: null });
  check("a log's injected: false overrides the session join", readQueue(q).recurrences.heredoc.find((r) => r.session === "2026-10-23-c")?.fired === false);
  const f3 = path.join(logDir3, "interaction-log.md");
  fs.writeFileSync(f3, fs.readFileSync(f3, "utf8").replace('"injected": false', '"injected": true').replace("injected: false", "injected: true"));
  fs.utimesSync(f3, new Date(Date.now() + 10000), new Date(Date.now() + 10000));
  runIntake(q, { memDir: null });
  check("editing a log refreshes its recurrence", readQueue(q).recurrences.heredoc.find((r) => r.session === "2026-10-23-c")?.fired === true);
  check("injected must be a boolean", validateLog(parseLog(v2log(sig({ type: "retry", severity: "low", what: "w", "root-cause": "r", improvement: "i", "recurrence-of": "heredoc", injected: "yes" })))).errors.some((e) => e.includes("injected")));
  const esc = escalationReport(q);
  check("a recurrence after injection proposes always-on", esc[0]?.proposal?.next === 4 && esc[0].proposal.auto === true, JSON.stringify(esc));
  applyEscalation(q, "heredoc", 4);
  check("escalating sets always: true", loadLessons(q, { useCache: false }).lessons.find((l) => l.id === "heredoc").always === true);
  check("after an escalation the old recurrences no longer propose", !escalationReport(q).some((e) => e.proposal));
  let threw = false;
  try {
    applyEscalation(q, "heredoc", 3);
  } catch {
    threw = true;
  }
  check("only rungs 4 and 5 are applied automatically", threw);

  const cand = readQueue(q).items[0];
  const acc = acceptCandidate(q, cand.cid, { id: "kibana-index-lag" });
  const accepted = loadLessons(q, { useCache: false }).lessons.find((l) => l.id === "kibana-index-lag");
  check("accepting writes a valid lesson with its source", acc.lesson === "kibana-index-lag" && accepted && accepted.sources.some((s) => String(s).includes("interaction-log.md")) && accepted.triggers.prompt.includes("kibana"));
  threw = false;
  try {
    acceptCandidate(q, cand.cid);
  } catch {
    threw = true;
  }
  check("a decided candidate cannot be accepted again", threw);
  const added = addCandidate(q, { source: { kind: "migration", path: "vault/learnings/known-issues/README.md (KI-999)" }, draft: { title: "Merge me", summary: "Same as heredoc." } });
  mergeCandidate(q, added.cid, "heredoc");
  const merged = loadLessons(q, { useCache: false }).lessons.find((l) => l.id === "heredoc");
  check("merging adds the candidate as a source of the lesson", merged.sources.some((s) => String(s).includes("KI-999")));
  const rej = addCandidate(q, { source: { kind: "migration", path: "x" }, draft: { title: "Nope", summary: "No." } });
  rejectCandidate(q, rej.cid);
  check("a rejected candidate stays, as rejected", readQueue(q).items.find((i) => i.cid === rej.cid).status === "rejected");
  threw = false;
  try {
    acceptCandidate(q, addCandidate(q, { source: { kind: "migration", path: "y" }, draft: { title: "Clash", summary: "s" } }).cid, { id: "heredoc" });
  } catch {
    threw = true;
  }
  check("accepting onto an existing id is refused", threw);
}

// ---- the lean log: summary.md with schema 3 (T-0118)
{
  const v3sum = (block = "", fm = "session_id: aaaa1111-2222-3333-4444-555566667777\n") =>
    `---\ntype: session\nschema: 3\n${fm}harness: claude-code\ndate: 2026-11-19\nstatus: complete\n---\n\n# Lean\n\nDid a thing.\n\n## Changes\n- x\n${block ? `\n\`\`\`yaml\n${block}\n\`\`\`\n` : ""}`;
  const lean = parseLog(v3sum("friction-signals:\n  - type: retry\n    what: ran it twice\n    recurrence-of: heredoc\n    injected: false\nimprovement-candidates:\n  - title: Cache the thing\n    summary: Cache it so the retry is not needed.\n    layer: core"));
  const r3 = validateLog(lean, new Set(["heredoc"]));
  check("v3: a lean summary validates with only type and what per signal", r3.schema === 3 && r3.errors.length === 0, JSON.stringify(r3));
  check("v3: no YAML block means no friction, not an error", validateLog(parseLog(v3sum())).errors.length === 0);
  check("v3: a missing session id is a warning", validateLog(parseLog(v3sum("", ""))).warnings.some((w) => w.includes("session_id")));
  check("v3: a signal without what is an error", validateLog(parseLog(v3sum("friction-signals:\n  - type: retry"))).errors.some((e) => e.includes("what")));
  check("v3: type must be session", validateLog(parseLog(v3sum().replace("type: session", "type: interaction-log"))).errors.some((e) => e.includes('"session"')));
  const six = Array.from({ length: 6 }, (_, i) => `  - type: retry\n    what: r${i}`).join("\n");
  check("v3: more than 5 signals is a warning", validateLog(parseLog(v3sum(`friction-signals:\n${six}`))).warnings.some((w) => w.includes("at most 5")));
  const ex3 = extractFromLog(lean);
  check("v3: recurrences and the session id are extracted", ex3.recurrences.length === 1 && ex3.recurrences[0].injected === false && ex3.sessionId === "aaaa1111-2222-3333-4444-555566667777", JSON.stringify(ex3));
  check("v3: improvement candidates are extracted", extractImprovements(lean).length === 1);

  // One log per folder: interaction-log.md wins; a plain summary.md is not a log.
  const w3 = makeWorkspace("lean");
  writeLesson(w3, "heredoc");
  const sess = (name) => {
    const d = path.join(w3, "content", "missions", "general", "sessions", name);
    fs.mkdirSync(d, { recursive: true });
    return d;
  };
  fs.writeFileSync(path.join(sess("2026-11-19-lean"), "summary.md"), v3sum("friction-signals:\n  - type: retry\n    what: ran it twice\n    recurrence-of: heredoc"));
  fs.writeFileSync(path.join(sess("2026-11-18-full"), "summary.md"), v3sum());
  fs.writeFileSync(path.join(sess("2026-11-18-full"), "interaction-log.md"), v2log(sig({ type: "retry", severity: "low", what: "w", "root-cause": "r", improvement: "i" })));
  fs.writeFileSync(path.join(sess("2026-11-16-long"), "summary.md"), v3sum().replace("---\n", `---\ntags: [${Array.from({ length: 700 }, (_, i) => `a-topic-${i}`).join(", ")}]\n`));
  fs.writeFileSync(path.join(sess("2026-11-17-plain"), "summary.md"), "---\ntype: session\nsession_id: bbbb1111-2222-3333-4444-555566667777\n---\n# Plain\n");
  const logs3 = listLogs(w3).map((l) => l.rel);
  check("listLogs: a lean summary is a log, interaction-log.md wins, a plain summary is not",
    JSON.stringify(logs3) === JSON.stringify(["missions/general/sessions/2026-11-19-lean/summary.md", "missions/general/sessions/2026-11-18-full/interaction-log.md", "missions/general/sessions/2026-11-16-long/summary.md"]), JSON.stringify(logs3));
  check("isSchema3Summary reads only the frontmatter", isSchema3Summary("---\nschema: 3\n---\n") && !isSchema3Summary("# x\nschema: 3\n"));
  runIntake(w3, { memDir: null });
  const rec = readQueue(w3).recurrences.heredoc ?? [];
  check("the lesson intake records a recurrence from a lean summary", rec.some((r) => r.path === "missions/general/sessions/2026-11-19-lean/summary.md" && r.claudeSession === "aaaa1111-2222-3333-4444-555566667777"), JSON.stringify(rec));
}

// ---- secrets and session facts (T-0118 slice 2b)
{
  const { findSecrets, redactSecrets } = await import("./secrets.mjs");
  const { aggregateFacts, collectFacts, extractFacts, factsDir, listFacts, signature } = await import("./facts.mjs");
  const ghTok = `ghp_${"A".repeat(36)}`;
  check("secrets: a token shape is found, by rule and line, never the value", JSON.stringify(findSecrets(`ok\nuse ${ghTok}`)) === JSON.stringify([{ rule: "token-github", line: 2, kind: "secret" }]));
  check("secrets: a credential key with a real value is found, a placeholder is not", findSecrets("api_key = abcdef123456").length === 1 && findSecrets('"password": "<redacted>"').length === 0 && findSecrets("TOKEN=$GH_TOKEN").length === 0);
  check("secrets: Bearer, Basic and URL credentials, query values and new token shapes", [
    "Authorization: Bearer abc123xy", "GET https://api.example.org/v1?token=abc123xyz&x=1", "pwd=hunter22opensesame", ["https://user:pw12345", "host.example.org/x"].join("@"),
    ["glpat", "a1b2c3d4e5f6g7h8i9j0"].join("-"), ["npm", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("_"), ["sk", "live", "51H8abcDEF12345678"].join("_"), "bot" + ["123456789", "AAH" + "x".repeat(32)].join(":"),
  ].every((t) => findSecrets(t).length >= 1 && !/abc123xy|hunter22open|pw12345|a1b2c3d4e5f6|a1B2c3D4e5F6|51H8abc|AAHxxxx/.test(redactSecrets(t))));
  const { KEY_SAMPLES, NO_KEYS } = await import("../../core-lib/src/fixtures/key-samples.mjs");
  const unseen = KEY_SAMPLES.filter(([rule, , key]) => JSON.stringify(findSecrets(`ok\nuse ${key}`)) !== JSON.stringify([{ rule, line: 2, kind: "secret" }]));
  check("secrets: every kind of key is found by its rule, and texts that only look like one are not", !unseen.length && NO_KEYS.every((t) => !findSecrets(t).length), [unseen.map(([, name]) => name), NO_KEYS.filter((t) => findSecrets(t).length)]);
  check("secrets: 'password is x', a full-width colon and hidden characters are found and redacted", [
    "the password is hunter2opensesame", "password\uff1ahunter2opensesame", "pass\u200bword=hunter2opensesame", "pass\u3164word=hunter2opensesame", "tok\ufe0fen: hunter2opensesame",
  ].every((t) => findSecrets(t).length >= 1 && !/hunter2opensesame/.test(redactSecrets(t))));
  check("secrets: ordinary names and prose are not findings (pk_customers, sk_inventory01, 'password is required')", ["pk_customers", "sk_inventory01", "the password is required for access", "see the token docs"].every((t) => findSecrets(t).length === 0 && redactSecrets(t) === t));
  check("secrets: text with nothing to find keeps its exact bytes", redactSecrets("caf\u00e9 \uff21 \u200b ok") === "caf\u00e9 \uff21 \u200b ok");
  check("secrets: ordinary prose with scheme words is not a finding", findSecrets("Basic usage of Bearer tokens in the guide").length === 0);
  check("secrets: redaction keeps the key, drops the value", redactSecrets(`token: s3cr3tvalue99 and ${ghTok}`) === "token: [redacted] and [redacted:token-github]");
  const { APP_TOKEN, around, besideToken, cuts, unmasked } = await import("../../core-lib/src/fixtures/app-token.mjs");
  const { redactForCheckpoint } = await import("./checkpoint.mjs");
  for (const [name, mask] of [["redaction", redactSecrets], ["the checkpoint", redactForCheckpoint], ["an error signature", signature]]) {
    const bad = unmasked(mask);
    check(`secrets: ${name} leaves no piece of a GitHub app token, in any place or at any cut`, bad.length === 0, bad[0]);
  }
  check("secrets: a GitHub app token is found by rule and line in any place and at any cut from ten characters after eyJ", [...around(APP_TOKEN).map(([, t]) => t), ...cuts(APP_TOKEN, 10)].every((t) => findSecrets(`ok\n${t}`).some((f) => f.rule === "token-github" && f.line === 2)));
  const beside = besideToken(APP_TOKEN).filter(([, t]) => redactSecrets(t).includes("hunter")).map(([n]) => n);
  check("secrets: a value joined to a masked token goes with it", beside.length === 0, beside);
  check("secrets: a value that is already masked is left alone and is not a finding", ["password: [redacted]", "token=[redacted:token-github].", "(secret: [redacted:token-jwt])", "the password is [redacted]."].every((t) => redactSecrets(t) === t && !findSecrets(t).length));
  check("signature: a shell failure keeps the line after Exit code, collapses paths and numbers", signature("Exit code 1\nError: cannot open C:\\Users\\x\\file.txt line 42") === "Exit code N: Error: cannot open <path> line N");

  const tu = (id, name, input) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
  const tr = (id, text, isError = true) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: isError, content: text }] } });
  const transcript = [
    tu("a1", "Skill", { skill: "dodd:ship" }),
    tu("a2", "Agent", { subagent_type: "Explore", prompt: "x" }),
    tu("a3", "Bash", { command: "npm test" }),
    tr("a3", `Exit code 1\nnpm ERR! missing script: test ${ghTok}`),
    tu("a4", "Bash", { command: "npm test" }),
    tu("a5", "PowerShell", { command: "Remove-Item x" }),
    tr("a5", "Permission for this action was denied by the Claude Code auto mode classifier. Reason: [x]"),
    JSON.stringify({ type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto", preTokens: 900000 } }),
    "not json",
  ].join("\n");
  const f = extractFacts(transcript);
  check("facts: tools, skills and agents are counted", f.tools.Bash === 2 && f.skills["dodd:ship"] === 1 && f.agents.Explore === 1, JSON.stringify(f));
  check("facts: a failure gets a redacted signature", f.errors.length === 1 && f.errors[0].tool === "Bash" && f.errors[0].sig.includes("missing script") && !f.errors[0].sig.includes("ghp_"), JSON.stringify(f.errors));
  check("facts: a denied call is a denial, not a failure", f.denied.length === 1 && f.denied[0].tool === "PowerShell");
  check("facts: the same call twice in a row is a retry", f.retries.length === 1 && f.retries[0].tool === "Bash");
  check("facts: a compaction is recorded", f.compactions.length === 1 && f.compactions[0].trigger === "auto");

  // collectFacts appends one record per run, reading only what is new.
  const wf = makeWorkspace("facts");
  const tpath = path.join(tmpRoot, "facts-transcript.jsonl");
  fs.writeFileSync(tpath, `${transcript}\n`);
  const sid = "cccc1111-2222-3333-4444-555566667777";
  const r1 = collectFacts(wf, { sessionId: sid, transcriptPath: tpath, event: "precompact" });
  check("collectFacts writes a record with the facts", r1?.tools?.Bash === 2 && fs.existsSync(path.join(factsDir(wf, sid), "facts.jsonl")));
  check("collectFacts with nothing new writes nothing", collectFacts(wf, { sessionId: sid, transcriptPath: tpath }) === null);
  fs.appendFileSync(tpath, `${tu("b1", "Read", { file_path: "x" })}\n`);
  const r2 = collectFacts(wf, { sessionId: sid, transcriptPath: tpath, event: "stop" });
  check("the next record covers only the new part", r2?.tools?.Read === 1 && !r2.tools.Bash && r2.from === r1.to, JSON.stringify(r2));
  check("collectFacts fails soft on a missing transcript", collectFacts(wf, { sessionId: sid, transcriptPath: path.join(tmpRoot, "nope.jsonl") }) === null);

  // Three sessions with the same failure, no interaction-log.md anywhere: the intake offers one candidate.
  for (const s of ["dddd1111-2222-3333-4444-555566667777", "eeee1111-2222-3333-4444-555566667777"]) {
    const tp = path.join(tmpRoot, `${s}.jsonl`);
    fs.writeFileSync(tp, `${transcript}\n`);
    collectFacts(wf, { sessionId: s, transcriptPath: tp });
  }
  const agg = aggregateFacts(listFacts(wf), { minSessions: 3 });
  check("aggregateFacts counts the sessions a failure recurs in", agg.sessions === 3 && agg.errors.length === 1 && agg.errors[0].sessions === 3 && agg.denied[0]?.sessions === 3, JSON.stringify(agg.errors));
  const c1 = runIntake(wf, { memDir: null });
  const factItems = readQueue(wf).items.filter((i) => i.source.kind === "facts");
  check("the intake turns a failure in 3 sessions into a candidate, with no log at all", c1.facts === 2 && factItems.length === 2 && factItems.some((i) => i.draft.triggers?.tools?.[0] === "^Bash$"), JSON.stringify(factItems.map((i) => i.draft)));
  check("a facts candidate is offered once", runIntake(wf, { memDir: null }).facts === 0);
  check("a facts candidate is a valid draft", factItems.every((i) => validateCandidate(i.draft).length === 0));

  // The trigger it drafts is one that the hook asks for lessons at (hooks.json), whatever the tool is called; else it has none and says so.
  const hooked = new RegExp(JSON.parse(fs.readFileSync(path.join(path.dirname(HOOK), "hooks.json"), "utf8")).hooks.PreToolUse.map((h) => h.matcher).find((m) => m.includes("mcp__")));
  let made = 0;
  const draftFor = (tool, kind = "errors") => {
    const w = makeWorkspace(`facts-tool-${++made}`);
    for (const s of ["a", "b", "c"]) {
      const dir = factsDir(w, `${s.repeat(8)}-1111-2222-3333-444455556666`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "facts.jsonl"), `${JSON.stringify({ v: 1, at: new Date().toISOString(), session: path.basename(dir), errors: [], denied: [], [kind]: [{ tool, sig: "It broke", n: 1 }] })}\n`);
    }
    runIntake(w, { memDir: null });
    const [item] = readQueue(w).items;
    return { w, item, dead: maintenanceReview(w, { memDir: null }).queue.deadDrafts.length };
  };
  for (const tool of ["Bash", "PowerShell", "Grep", "WebFetch", "mcp__made-up__get.item", "mcp__plugin_x_y__do_it"]) {
    const { item, dead } = draftFor(tool);
    const [re] = item.draft.triggers?.tools ?? [];
    check(`a facts candidate for ${tool} keeps its tool trigger`, hooked.test(tool) && new RegExp(re).test(tool) && !new RegExp(re).test(`${tool}x`) && !dead && !/without a trigger/.test(item.why), JSON.stringify(item));
  }
  for (const tool of ["exec_command", "shell_command", "shell"]) {
    const { item } = draftFor(tool);
    check(`a failure of Codex's ${tool} gets the trigger of the name that its hook gives: Bash`, item.draft.triggers?.tools?.[0] === "^Bash$" && !/trigger/.test(item.why), JSON.stringify(item));
  }
  for (const [tool, kind] of [["Edit"], ["Edit", "denied"], ["Write"], ["MultiEdit"], ["Read"], ["WebSearch"], ["ReadMcpResourceTool"], ["ListMcpResourcesTool"], ["read_mcp_resource"], ["call_mcp_tool"], ["unknown"], ["write_stdin"], ["odd.tool+(x)[1]$"]]) {
    const { w, item, dead } = draftFor(tool, kind);
    check(`a facts candidate for ${tool}${kind ? ` (${kind})` : ""} has no dead trigger, and says so`, !hooked.test(tool) && !item.draft.triggers && !dead && item.why.includes(`before a call of ${tool}. It reaches a session only with one`), JSON.stringify(item));
    if (tool !== "Edit" || kind) continue;
    const { file } = acceptCandidate(w, item.cid, { triggers: { prompt: ["made up"] } });
    check("a trigger can be added when it is accepted", /made up/.test(fs.readFileSync(file, "utf8")));
    check("then the lesson doesn't say that it has no trigger", !/has no trigger|until you add one/.test(fs.readFileSync(file, "utf8")));
  }
}

// ---- the checkpoint hook, end to end (T-0118 slice 5)
{
  const CP = path.join(path.dirname(HOOK), "checkpoint-hook.mjs");
  const runCp = (args, input, env = {}) => {
    const r = spawnSync(process.execPath, [CP, ...args], { input: typeof input === "string" ? input : JSON.stringify(input), encoding: "utf8", env: { ...HOOK_ENV, ...env }, timeout: 15000 });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  const wc = makeWorkspace("checkpoint");
  const sid = "ffff1111-2222-3333-4444-555566667777";
  const tpath = path.join(tmpRoot, "cp-transcript.jsonl");
  const tu = (id, name, input) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
  fs.writeFileSync(tpath, [tu("a", "Edit", { file_path: "src/a.ts", old_string: "x", new_string: "y" }), tu("b", "Bash", { command: "gh pr create --title 'T-0118 slice' # https://github.com/o/r/pull/12" })].join("\n") + "\n");
  const base = { session_id: sid, cwd: wc, transcript_path: tpath };

  const pre = runCp(["precompact"], { ...base, hook_event_name: "PreCompact", trigger: "auto", custom_instructions: null });
  check("PreCompact prints the summary instruction, exits 0, never a decision, nothing on stderr", pre.status === 0 && pre.stdout.includes("Decisions made and why") && !/"decision"|"continue"/.test(pre.stdout) && pre.stderr === "", JSON.stringify(pre));
  check("PreCompact appends the session facts", fs.existsSync(path.join(wc, ".dodd", "sessions", sid, "facts.jsonl")));

  const tok = `ghp_${"C".repeat(36)}`;
  const post = runCp(["postcompact"], { ...base, hook_event_name: "PostCompact", trigger: "auto", compact_summary: `Decided: ship slice 5. Token ${tok}. Mail ${["someone", "corp.test"].join("@")}. Open: slice 6.` });
  const cpFile = path.join(wc, ".dodd", "sessions", sid, "checkpoint.md");
  const cp = fs.existsSync(cpFile) ? fs.readFileSync(cpFile, "utf8") : "";
  check("PostCompact writes the local checkpoint with the summary and the touched files and ids", post.status === 0 && post.stdout === "" && cp.includes("ship slice 5") && cp.includes("src/a.ts") && cp.includes("T-0118") && cp.includes("https://github.com/o/r/pull/12") && cp.includes(`session_id: ${sid}`), cp);
  check("the checkpoint redacts tokens and email addresses", !cp.includes("ghp_") && cp.includes("[redacted:token-github]") && cp.includes("[redacted:email]"), cp);
  check("the checkpoint is not in content/", !JSON.stringify(fs.readdirSync(path.join(wc, "content"), { recursive: true })).includes("checkpoint"));

  // More compactions: newest first, at most 3 entries, at most 12 KB.
  for (let i = 0; i < 4; i++) runCp(["postcompact"], { ...base, trigger: "manual", compact_summary: `Round ${i}. ${"long text ".repeat(600)}` });
  const cp2 = fs.readFileSync(cpFile, "utf8");
  check("the checkpoint keeps the newest entries within 12 KB", Buffer.byteLength(cp2) <= 12 * 1024 && cp2.indexOf("Round 3") < (cp2.indexOf("Round 2") === -1 ? Infinity : cp2.indexOf("Round 2")) && /compactions: 5/.test(cp2) && (cp2.match(/^## Compaction /gm) ?? []).length <= 3, `${Buffer.byteLength(cp2)} bytes`);

  const start = runCp(["session-start"], { ...base, hook_event_name: "SessionStart", source: "compact" });
  check("SessionStart after a compaction names the checkpoint", start.status === 0 && JSON.parse(start.stdout || "{}").hookSpecificOutput?.additionalContext?.includes(`.dodd/sessions/${sid}/checkpoint.md`), start.stdout);
  check("SessionStart on startup says nothing", runCp(["session-start"], { ...base, source: "startup" }).stdout === "");

  const before = fs.readFileSync(path.join(wc, ".dodd", "sessions", sid, "facts.jsonl"), "utf8").split("\n").filter(Boolean).length;
  fs.appendFileSync(tpath, `${tu("c", "Read", { file_path: "x" })}\n`);
  const stop = runCp(["facts", "stop"], { ...base, hook_event_name: "Stop" });
  const after = fs.readFileSync(path.join(wc, ".dodd", "sessions", sid, "facts.jsonl"), "utf8").split("\n").filter(Boolean).length;
  check("Stop appends facts for the new part of the transcript, silently", stop.status === 0 && stop.stdout === "" && after === before + 1);

  check("bad stdin: exit 0, silent (PreCompact still printed its instruction first)", (() => { const r = runCp(["precompact"], "not json"); return r.status === 0 && r.stderr === ""; })());
  check("no workspace: exit 0, nothing written", (() => { const r = runCp(["postcompact"], { session_id: sid, cwd: tmpRoot, compact_summary: "x" }); return r.status === 0 && r.stdout === ""; })());
  check("DODD_CHECKPOINT=0 turns it off", runCp(["precompact"], base, { DODD_CHECKPOINT: "0" }).stdout === "");
  check("scheduled jobs (DODD_LESSONS_STOP=0) skip it", runCp(["postcompact"], { ...base, compact_summary: "job" }, { DODD_LESSONS_STOP: "0" }).status === 0 && !fs.readFileSync(cpFile, "utf8").includes("job"));

  // A missing transcript: the checkpoint still keeps the summary; facts are skipped. Silent, exit 0.
  const sid2 = "abab1111-2222-3333-4444-555566667777";
  const gone = { session_id: sid2, cwd: wc, transcript_path: path.join(tmpRoot, "no-such-transcript.jsonl") };
  const preGone = runCp(["precompact"], { ...gone, trigger: "auto" });
  const postGone = runCp(["postcompact"], { ...gone, trigger: "auto", compact_summary: "Decided: keep going." });
  const cpGone = path.join(wc, ".dodd", "sessions", sid2, "checkpoint.md");
  check("a missing transcript: exit 0, no decision, the checkpoint keeps the summary, no facts", preGone.status === 0 && !/"decision"/.test(preGone.stdout) && postGone.status === 0 && postGone.stdout === "" && fs.readFileSync(cpGone, "utf8").includes("keep going") && !fs.existsSync(path.join(wc, ".dodd", "sessions", sid2, "facts.jsonl")));

  // A huge transcript: facts read at most FACTS_READ_MAX (8 MB) from the end, the checkpoint the last 2 MB; well inside the budget.
  const sid3 = "cdcd1111-2222-3333-4444-555566667777";
  const huge = path.join(tmpRoot, "huge-transcript.jsonl");
  const line = `${tu("h", "Bash", { command: `echo ${"x".repeat(1000)}` })}\n`;
  fs.writeFileSync(huge, line.repeat(Math.ceil((12 * 1024 * 1024) / line.length)));
  const size = fs.statSync(huge).size;
  const t0 = Date.now();
  const preHuge = runCp(["precompact"], { session_id: sid3, cwd: wc, transcript_path: huge, trigger: "auto" });
  const postHuge = runCp(["postcompact"], { session_id: sid3, cwd: wc, transcript_path: huge, trigger: "auto", compact_summary: "big" });
  const ms = Date.now() - t0;
  const rec = JSON.parse(fs.readFileSync(path.join(wc, ".dodd", "sessions", sid3, "facts.jsonl"), "utf8").trim().split("\n")[0]);
  check("a 12 MB transcript: facts read only its last 8 MB, both hooks exit 0 well inside 3 s each", preHuge.status === 0 && postHuge.status === 0 && rec.from === size - 8 * 1024 * 1024 && rec.to === size && ms < 6000, `${ms} ms, from ${rec.from} of ${size}`);
  fs.rmSync(huge, { force: true });
}

// ---- the queue: lesson-candidates from dodd:improve's reports
{
  const r = makeWorkspace("reviews");
  const report = (rel, cands) => {
    fs.mkdirSync(path.dirname(path.join(r, "content", ...rel.split("/"))), { recursive: true });
    const items = cands.map((c) => `  - { title: ${c}, summary: ${c} applies., category: action }`).join("\n");
    fs.writeFileSync(path.join(r, "content", ...rel.split("/")), `---\ndate: 2026-10-24\n---\n# Review\n\n\`\`\`yaml\nlesson-candidates:\n${items}\n\`\`\`\n`);
  };
  const review = "missions/m2/sessions/2026-10-24-dodd-improvement-review/report.md";
  report(review, ["Review first"]);
  report("missions/m1/sessions/2026-10-24-s/report.md", ["Mission report"]);
  report("ops-runs/dodd-improve-weekly/2026-10/2026-10-20-dodd-improve-weekly.md", ["Weekly report"]);
  report("missions/m2/sessions/_template/report.md", ["Template only"]);
  const c1 = runIntake(r, { memDir: null });
  const items = readQueue(r).items;
  const fromReview = items.find((i) => i.draft.title === "Review first");
  check(
    "intake queues a session report's lesson-candidates as report: items",
    fromReview?.cid.startsWith(`report:${review}#draft-`) && fromReview.source.kind === "report" && fromReview.source.path === review && fromReview.source.session === "2026-10-24-dodd-improvement-review" && fromReview.source.date === "2026-10-24",
    JSON.stringify(fromReview),
  );
  check("intake reads any session folder's report.md and the weekly reports, never a template's", c1.candidates === 3 && items.some((i) => i.draft.title === "Mission report") && items.some((i) => i.draft.title === "Weekly report") && !items.some((i) => i.draft.title === "Template only"), JSON.stringify(c1));
  check("an unchanged report is not read twice", runIntake(r, { memDir: null }).logsRead === 0);
  rejectCandidate(r, fromReview.cid);
  // The review gains a candidate: it is read again, the new one is queued, the rejected one stays as it was.
  report(review, ["Review first", "Review second"]);
  fs.utimesSync(path.join(r, "content", ...review.split("/")), new Date(Date.now() + 10000), new Date(Date.now() + 10000));
  const c3 = runIntake(r, { memDir: null });
  const after = readQueue(r).items.filter((i) => i.source.path === review);
  check(
    "an edited report queues only its new candidates; a decided one is not offered again",
    c3.logsRead === 1 && c3.candidates === 1 && after.length === 2 && after.find((i) => i.draft.title === "Review first")?.status === "rejected" && after.find((i) => i.draft.title === "Review second")?.status === "pending",
    JSON.stringify({ c3, after: after.map((i) => [i.cid, i.status]) }),
  );
}

// ---- proposals: improvement ideas from sessions (no network: a fake gh)
{
  const p = makeWorkspace("proposals");
  const ideas = (list) => `\n\`\`\`yaml\nimprovement-candidates:\n${list.map((c) => `  - ${JSON.stringify(c)}`).join("\n")}\n\`\`\`\n`;
  const okSig = sig({ type: "workaround", severity: "low", what: "w", "root-cause": "r", improvement: "i" });
  const log = (mission, session, list) => {
    const d = path.join(p, "content", "missions", mission, "sessions", session);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "interaction-log.md"), v2log(okSig, ideas(list)));
  };
  const valid = parseLog(v2log(okSig, ideas([{ title: "Cache the brief", summary: "The brief re-reads every task.", layer: "core", evidence: "session x" }])));
  check("improvement-candidates validate in a v2 log", validateLog(valid).errors.length === 0, JSON.stringify(validateLog(valid).errors));
  const invalid = parseLog(v2log(okSig, ideas([{ title: "No summary", layer: "somewhere" }])));
  check("an improvement candidate without a summary or with an unknown layer is an error", validateLog(invalid).errors.filter((e) => e.startsWith("improvement-candidates[0]")).length === 2, JSON.stringify(validateLog(invalid).errors));

  log("m1", "2026-10-20-a", [{ title: "Cache the brief", summary: "The brief re-reads every task.", layer: "core" }, { title: "Org channel list", summary: "Keep the channel list in config.", layer: "pack" }]);
  log("m2", "2026-10-21-b", [{ title: "Cache the brief!", summary: "Slow brief again.", layer: "core" }]);
  const sumDir = path.join(p, "content", "missions", "m3", "sessions", "2026-09-01-old");
  fs.mkdirSync(sumDir, { recursive: true });
  fs.writeFileSync(path.join(sumDir, "summary.md"), "---\ndate: 2026-09-01\n---\n# S\n\n## Jarvis Improvements\n\n- **A ship skill** — walk core changes through release\n  - a nested note, not an idea\n- Plain bullet without bold. More text.\n\n## Related\n\n- not this\n");
  const repDir = path.join(p, "content", "missions", "m4", "sessions", "2026-10-22-dodd-improvement-review");
  fs.mkdirSync(repDir, { recursive: true });
  fs.writeFileSync(path.join(repDir, "report.md"), `# Review\n${ideas([{ title: "Weekly digest of proposals", summary: "Summarise pending ideas weekly.", layer: "core" }])}`);
  const c1 = runProposalsIntake(p, { maxNewPerWeek: 100 }); // the later runs keep it; the limit itself: proposal-limit.selftest.mjs
  let q = readProposals(p);
  check("intake reads dodd:improve's session report.md", q.items.some((i) => i.draft.title === "Weekly digest of proposals" && i.source.kind === "report"));
  check("intake: similar ideas remain independent with a possible-duplicate hint", c1.added === 4 && c1.mentions === 0 && q.items.find((i) => i.draft.title === "Cache the brief!")?.possibleDuplicates.length === 1, JSON.stringify(c1));
  check("intake: summaries are read only with --backfill", c1.fromSummaries === 0);
  const c2 = runProposalsIntake(p, { backfill: true, openIssues: [{ title: "Org channel list", url: "https://github.com/o/r/issues/9" }] });
  q = readProposals(p);
  check("backfill: top-level bullets of the Improvements section, nested and later sections skipped", c2.fromSummaries === 2 && q.items.some((i) => i.draft.title === "A ship skill" && i.draft.summary === "walk core changes through release"), JSON.stringify(q.items.map((i) => i.draft)));
  check("backfill runs once", runProposalsIntake(p, { backfill: true }).fromSummaries === 0 && !!readProposals(p).backfilled);
  check("an idea that is already an open issue is marked", q.items.find((i) => i.draft.title === "Org channel list")?.openIssue === "https://github.com/o/r/issues/9");
  check("an unchanged log is not read again", runProposalsIntake(p).read === 0);

  const cidOf = (t) => readProposals(p).items.find((i) => i.draft.title === t).cid;
  const calls = [];
  const fakeGh = (args) => {
    calls.push(args);
    return { status: 0, stdout: "https://github.com/o/r/issues/12\n", stderr: "" };
  };
  const clean = () => ({ findings: 0, lines: [] });
  const dirty = () => ({ findings: 1, lines: ["line 3 denylist (denylisted term)"] });
  let refused = "";
  try {
    proposalToIssue(p, cidOf("Cache the brief"), { repo: "o/r", runGh: fakeGh, scan: dirty, instanceKind: "work", force: true });
  } catch (e) {
    refused = e.message;
  }
  check("work install: a leak-scan finding refuses the issue, even when forced", /work install/.test(refused) && calls.length === 0, refused);
  refused = "";
  try {
    proposalToIssue(p, cidOf("Cache the brief"), { repo: "o/r", runGh: fakeGh, scan: dirty, instanceKind: "personal" });
  } catch (e) {
    refused = e.message;
  }
  check("personal install: a finding needs a confirmation", /confirm/.test(refused) && calls.length === 0, refused);
  const opened = proposalToIssue(p, cidOf("Cache the brief"), { repo: "o/r", runGh: fakeGh, scan: clean, instanceKind: "work", instance: "work" });
  check("a clean core proposal opens an issue with the template's sections and records it", opened.status === "issue" && opened.outcome.ref === "https://github.com/o/r/issues/12" && calls[0].includes("--repo") && calls[0].join(" ").includes("## Layer"), JSON.stringify(calls[0]));
  const workBody = calls[0][calls[0].indexOf("--body") + 1];
  check("a work install's issue names no workspace paths or queue ids", !workBody.includes("missions/") && !workBody.includes("summary:") && /Raised in 1 session\(s\)/.test(workBody), workBody);
  const personalBody = proposalIssue(readProposals(p).items.find((i) => i.draft.title === "Org channel list"), { instanceKind: "personal" }).body;
  check("elsewhere the issue lists the session paths", personalBody.includes("missions/m1/sessions/2026-10-20-a/interaction-log.md"), personalBody);
  let twice = "";
  try {
    proposalToIssue(p, cidOf("Cache the brief"), { repo: "o/r", runGh: fakeGh, scan: clean });
  } catch (e) {
    twice = e.message;
  }
  check("a decided proposal cannot be decided again", /already issue/.test(twice));
  {
    // One idea, one issue: what gh may have posted is on disk, and a second press asks first.
    const w = makeWorkspace("post-once");
    const file = path.join(w, ".dodd", "proposals", "queue.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const idea = (cid) => ({ cid, status: "pending", source: { kind: "log", path: "missions/m/sessions/s/summary.md" }, mentions: [], draft: { title: `Idea ${cid}`, summary: "Words.", layer: "core" } });
    fs.writeFileSync(file, JSON.stringify({ version: 1, seen: {}, backfilled: null, items: ["a", "b", "c", "d"].map(idea) }));
    const item = (cid) => readProposals(w).items.find((i) => i.cid === cid);
    let ran = 0;
    const answering = (result, during) => () => {
      ran++;
      during?.();
      return { status: 0, stdout: "", stderr: "", ...result };
    };
    const posted = { stdout: "https://github.com/o/r/issues/7\n" };
    const press = (cid, runGh, more = {}) => {
      try {
        return { item: proposalToIssue(w, cid, { repo: "o/r", runGh, scan: clean, waitMs: 50, ...more }) };
      } catch (error) {
        return { error };
      }
    };

    let before;
    const unrecorded = press("a", answering(posted, () => {
      before = item("a").posting;
      fs.writeFileSync(`${file}.lock`, "{}"); // a writer that was cut off
    }));
    check("the attempt is on disk before gh is called", before?.title === "Idea a" && before.repo === "o/r", JSON.stringify(before));
    check("an issue that can't be recorded is named by its address", unrecorded.error?.message.includes(posted.stdout.trim()), unrecorded.error?.message);
    fs.rmSync(`${file}.lock`);
    ran = 0;
    const again = press("a", answering(posted));
    check("the next press posts nothing and asks to look on GitHub", ran === 0 && again.error?.code === "POSTING_UNKNOWN" && /github\.com\/o\/r\/issues/.test(again.error.message) && item("a").status === "pending", again.error?.message);
    const confirmed = press("a", answering(posted), { again: again.error?.attempt });
    check("confirmed, it is posted and recorded, and the attempt is over", ran === 1 && confirmed.item?.status === "issue" && !item("a").posting, confirmed.error?.message);

    const lost = press("b", answering({ status: 1, stderr: "Post https://api.github.com/graphql: context deadline exceeded" }));
    check("a failure that doesn't say whether the issue was made says so", /may have been made/.test(lost.error?.message ?? "") && !!item("b").posting, lost.error?.message);
    const unknown = press("b", answering(posted)).error;
    press("b", answering({ status: null, stderr: "spawnSync gh ETIMEDOUT" }), { again: unknown?.attempt });
    ran = 0;
    const stale = press("b", answering(posted), { again: unknown?.attempt });
    check("a confirmation is for the attempt it was asked about", ran === 0 && stale.error?.code === "POSTING_UNKNOWN" && stale.error.attempt !== unknown?.attempt, stale.error?.message);

    for (const [status, stderr] of [[1, "HTTP 401: Bad credentials (https://api.github.com/graphql)"], [1, "Proposals runs as the gh account 'x', but gh has no token for it on this machine."], [null, "spawnSync gh ENOENT"]]) {
      const refusal = press("c", answering({ status, stderr }));
      check(`a refusal leaves no attempt behind: ${stderr.slice(0, 24)}`, /gh issue create failed/.test(refusal.error?.message ?? "") && !item("c").posting, JSON.stringify(item("c").posting));
    }

    press("d", answering({ status: null, stderr: "spawnSync gh ETIMEDOUT" }));
    const first = item("d").posting;
    press("d", answering({ status: 1, stderr: "HTTP 401: Bad credentials" }), { again: first?.id });
    check("a refused second try doesn't forget the first, unknown one", !!first && item("d").posting?.id === first.id, JSON.stringify(item("d").posting));

    const damaged = JSON.parse(fs.readFileSync(file, "utf8"));
    damaged.items.push({ ...idea("e"), posting: {} });
    fs.writeFileSync(file, JSON.stringify(damaged));
    ran = 0;
    const held = press("e", answering(posted));
    check("an attempt that has lost its id still asks first", ran === 0 && held.error?.code === "POSTING_UNKNOWN" && /github\.com\/o\/r\/issues for “Idea e”/.test(held.error.message) && !/undefined/.test(held.error.message), held.error?.message ?? "posted");
    const released = press("e", answering(posted), { again: held.error?.attempt });
    check("and it can be confirmed", ran === 1 && released.item?.status === "issue", released.error?.message);
  }
  const lesson = proposalToLesson(p, cidOf("Plain bullet without bold"));
  check("a knowledge idea goes to the lesson queue as a candidate", lesson.status === "lesson" && readQueue(p).items.some((i) => i.cid === lesson.outcome.ref && i.source.kind === "proposal"));
  const merged = mergeProposal(p, cidOf("A ship skill"), cidOf("Org channel list"));
  check("merge moves the mentions to the target", merged.mentions.length === 1 && readProposals(p).items.find((i) => i.draft.title === "A ship skill").status === "merged");
  check("reject and task record their outcome", rejectProposal(p, cidOf("Org channel list"), "not now").status === "rejected");
  const labelled = summaryImprovements("## Dodd Improvements\n\n- **Candidate skill:** `tc-validate` — wraps the validation run\n- **Candidate skill:** `pr-review`: wraps the review steps\n");
  check("a bold label ending in a colon is not the title", labelled.length === 2 && labelled[0].title === "tc-validate" && labelled[1].title === "pr-review" && labelled[0].summary.startsWith("`tc-validate`"), JSON.stringify(labelled));
  {
    // Bullet lines: the same ideas as the former pattern, except where a marker is followed by
    // a whitespace character other than a space or tab, and a steady cost on hostile lines.
    const bullets = summaryImprovements("## Dodd Improvements\n\n- **Skill A** - does a thing\n*   Plain idea; with more\n-\tTabbed idea. Next sentence\n  - indented sub bullet\n-no space\n- \n");
    check("bullets with spaces or a tab after the marker are read, sub-bullets and bare markers are not", bullets.length === 3 && bullets[0].title === "Skill A" && bullets[1].title === "Plain idea" && bullets[2].title === "Tabbed idea", JSON.stringify(bullets));
    const odd = summaryImprovements("## Dodd Improvements\n\n- \u00a0No-break space idea\n-\u3000Ideographic space idea\n* \u2003 Em space idea\n-\u00a0\u00a0Only odd blanks\n- Real idea\n");
    check("a marker followed by a no-break, ideographic or other non-space blank is not a bullet (a space or tab is required)", odd.length === 1 && odd[0].title === "Real idea", JSON.stringify(odd));
    // The function as it was, with the former bullet pattern, as the reference.
    const former = (text) => {
      const m = /^##\s+(?:Jarvis|Dodd)\s+Improvements\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/im.exec(text);
      if (!m) return [];
      const out = [];
      for (const line of m[1].split(/\r?\n/)) {
        const b = /^[-*]\s+(.+)$/.exec(line);
        if (!b) continue;
        const t = b[1].trim();
        let bold = /^\*\*(.+?)\*\*\s*(?:[-:—–]\s*)?(.*)$/.exec(t);
        if (bold && /:\s*$/.test(bold[1]) && bold[2]) bold = null;
        const plain = t.replace(/^\*\*[^*]+:\s*\*\*\s*/, "");
        const title = (bold ? bold[1] : plain.split(/[.;—–]\s|:\s/)[0]).replace(/[`*]/g, "").trim().slice(0, 160);
        const summary = (bold && bold[2] ? bold[2] : plain).replace(/\*\*/g, "").trim().slice(0, 600);
        if (title && summary) out.push({ title, summary });
      }
      return out;
    };
    let s = 4242;
    const next = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const parts = ["-", "*", " ", " ", "\t", "x", "ab", "**", ":", "—", ".", "`", "\u00a0", "\u3000", "\u2003"];
    let differs = "";
    let intended = 0;
    for (let n = 0; n < 20000 && !differs; n++) {
      let line = "";
      for (let k = next() * 8 | 0; k >= 0; k--) line += parts[next() * parts.length | 0];
      const text = "## Dodd Improvements\n" + line + (next() < 0.5 ? "\n" : "\r\n");
      const was = JSON.stringify(former(text));
      const now = JSON.stringify(summaryImprovements(text));
      if (was === now) continue;
      // The one intended difference: the marker (and any spaces or tabs) is followed by another kind
      // of blank. Such a line is no longer a bullet, so nothing comes from it.
      if (now === "[]" && /^[-*][ \t]*[^\S \t]/.test(line)) intended++;
      else differs = JSON.stringify(line);
    }
    check("20,000 random lines read as before, except a marker followed by another kind of blank", !differs, differs);
    check("the random lines include some of the intended differences", intended > 50, String(intended));
    const BIG = 128 * 1024;
    const hostile = `## Dodd Improvements\n\n- ${" ".repeat(BIG)}\u2028\n- ${"\t ".repeat(BIG / 2)}\u2028\n`;
    let none = [];
    let ms = 0;
    let steadyOk = false;
    // Steady under load: pass on the first run under 500 ms; over 2 s is a real slowdown; between, try again.
    for (let attempt = 0; attempt < 3 && !steadyOk; attempt++) {
      const t0 = process.hrtime.bigint();
      none = summaryImprovements(hostile);
      ms = Number(process.hrtime.bigint() - t0) / 1e6;
      steadyOk = ms < 500;
      if (ms > 2000) break;
    }
    check("two long bullet lines of blanks ending in a line separator stay under 500 ms and give no idea", steadyOk && none.length === 0, `${ms.toFixed(1)} ms`);
  }
  check("repoFromRemote reads https and ssh remotes", repoFromRemote("https://github.com/dodd-zone/dodd.git") === "dodd-zone/dodd" && repoFromRemote("git@github.com:a/b.git") === "a/b" && repoFromRemote("C:/x/remote.git") === null);

  // detail, done and suggestions
  log("m4", "2026-11-01-d", [
    { title: "Done already", summary: "Built last week.", layer: "core", detail: "The long case: what, where, why and how to check it." },
    { title: "Send to a task", summary: "A pack change.", layer: "pack" },
    { title: "Leader idea", summary: "The clearer wording.", layer: "core" },
    { title: "Follower idea", summary: "The same thing again.", layer: "core" },
    { title: "Too long detail", summary: "x", detail: "y".repeat(2001) },
  ]);
  runProposalsIntake(p);
  q = readProposals(p);
  check("an improvement's detail is kept on the draft", q.items.find((i) => i.draft.title === "Done already")?.draft.detail?.startsWith("The long case"));
  check("a detail over the limit makes the candidate invalid (not queued)", !q.items.some((i) => i.draft.title === "Too long detail"));
  check("the issue text carries the detail", proposalIssue(q.items.find((i) => i.draft.title === "Done already"), { instanceKind: "personal" }).body.includes("The long case"));

  const sug = suggestProposal(p, cidOf("Follower idea"), { action: "merge", target: cidOf("Leader idea"), note: "Same idea; the leader is clearer.", by: "dodd:improve 2026-11-10" });
  check("a suggestion is stored with its time and author", sug.suggestion?.action === "merge" && sug.suggestion.target === cidOf("Leader idea") && !!sug.suggestion.at && sug.suggestion.by === "dodd:improve 2026-11-10");
  const bad = (fn) => {
    try {
      fn();
      return "";
    } catch (e) {
      return e.message;
    }
  };
  check("a suggestion needs a known action and a note", /action must be/.test(bad(() => suggestProposal(p, cidOf("Leader idea"), { action: "ship", note: "x" }))) && /note is required/.test(bad(() => suggestProposal(p, cidOf("Leader idea"), { action: "done" }))));
  check("a merge suggestion needs an existing other proposal", /no proposal/.test(bad(() => suggestProposal(p, cidOf("Leader idea"), { action: "merge", target: "nope", note: "x" }))) && /itself/.test(bad(() => suggestProposal(p, cidOf("Leader idea"), { action: "merge", target: cidOf("Leader idea"), note: "x" }))));
  const bulk = suggestProposals(p, [{ cid: cidOf("Done already"), action: "done", note: "Shipped in 0.27.0." }, { cid: "missing", action: "done", note: "x" }], { by: "test" });
  check("bulk suggestions record the good ones and report the rest", bulk.applied === 1 && bulk.errors.length === 1 && bulk.errors[0].cid === "missing", JSON.stringify(bulk));
  check("a suggestion decides nothing", readProposals(p).items.find((i) => i.draft.title === "Done already").status === "pending");
  check("null clears a suggestion", !suggestProposal(p, cidOf("Leader idea"), null).suggestion);

  const done = markProposalDone(p, cidOf("Done already"), { ref: "dodd-zone/dodd#200", note: "the Proposals page has Done" });
  check("done closes a pending idea, records where and drops its suggestion", done.status === "done" && done.outcome.ref === "dodd-zone/dodd#200" && done.outcome.note && !done.suggestion && !done.outcome.was, JSON.stringify(done));
  check("done twice is refused", /already done/.test(bad(() => markProposalDone(p, cidOf("Done already")))));
  proposalToTask(p, cidOf("Send to a task"), "T-0001");
  const doneTask = markProposalDone(p, cidOf("Send to a task"), { ref: "abc1234" });
  check("an idea sent to a task can be marked done; the task id is kept as prev", doneTask.status === "done" && doneTask.outcome.was === "task" && doneTask.outcome.prev === "T-0001" && doneTask.outcome.ref === "abc1234", JSON.stringify(doneTask.outcome));
  check("an issue keeps its URL when done without a new ref", markProposalDone(p, cidOf("Cache the brief")).outcome.ref === "https://github.com/o/r/issues/12");
  check("a rejected idea cannot be marked done", /already rejected/.test(bad(() => markProposalDone(p, cidOf("Org channel list")))));
  check("a decision drops the suggestion", !mergeProposal(p, cidOf("Follower idea"), cidOf("Leader idea")).suggestion && !readProposals(p).items.find((i) => i.draft.title === "Follower idea").suggestion);
}

// ---- the trigger lint and the monthly maintenance review
{
  check("lint: an anchored Edit-only trigger on a plain lesson never fires", triggerLint({ tools: ["^(Edit|Write)$"] }).neverFires && !triggerLint({ tools: ["^(Edit|Write)$"], guard: "ask" }).deadTools);
  check("lint: MCP and unanchored tool regexes may fire", !triggerLint({ tools: ["^mcp__es-mcp__search$"] }).deadTools && !triggerLint({ tools: ["read_file_content$"] }).deadTools && !triggerLint({ tools: ["^Bash$"], input: ["x"] }).deadTools);
  check("lint: a shell tool regex with no input is broad", triggerLint({ tools: ["^(Bash|PowerShell)$"] }).broadTool && !triggerLint({ tools: ["^(Bash|PowerShell)$"], input: ["git"] }).broadTool && !triggerLint({ tools: ["^mcp__x__y$"] }).broadTool);
  check("similarGroups groups near-identical titles only", similarGroups([{ t: "Read the deployed ref first" }, { t: "Read the deployed ref" }, { t: "Something else entirely" }], (x) => x.t).length === 1);

  const m = makeWorkspace("review");
  const C = path.join(m, "content");
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(C, rel)), { recursive: true });
    fs.writeFileSync(path.join(C, rel), text);
  };
  writeLesson(m, "edit-only", { triggers: { tools: ["^Edit$"] } });
  writeLesson(m, "shell-everywhere", { triggers: { tools: ["^Bash$"] } });
  writeLesson(m, "stale-body", { title: "Stale body lesson", triggers: { prompt: ["stale body"] } }, lessonText({ type: "lesson", id: "stale-body", title: "Stale body lesson", summary: "S.", category: "action", status: "active", severity: "low", created: "2026-10-01", last_verified: "2026-10-23", triggers: { prompt: ["x"] } }, "See `missions/active/old-mission/` and `vault/learnings/gone/README.md`.\nAlso OldName here.\n"));
  check("validate warns on the dead and the broad trigger", loadLessons(m, { useCache: false }).problems.filter((p) => p.warnings.some((w) => /never fire|crowds the tool cap/.test(w))).length === 2);
  // Queue: two near-duplicates, one an existing lesson covers, an orphaned memory candidate.
  addCandidate(m, { source: { kind: "migration", path: "a" }, draft: { title: "Read the deployed ref first", summary: "s" } });
  addCandidate(m, { source: { kind: "migration", path: "b" }, draft: { title: "Read the deployed ref", summary: "s" } });
  addCandidate(m, { source: { kind: "migration", path: "c" }, draft: { title: "Stale body lesson again", summary: "s" } });
  mutateQueue(m, (q) => q.items.push({ cid: "memory:gone.md", status: "pending", source: { kind: "memory", path: "memory: gone.md", memFile: path.join(m, "no-such-memory.md") }, draft: { title: "Gone memory", summary: "s" }, why: "", created: new Date().toISOString() }));
  // Proposals: one sent to a task that is done, one to an issue now closed.
  put("tasks/T-0001-x.md", "---\nid: T-0001\nstatus: done\nproject: AA\n---\n# x\n");
  put("tasks/T-0002-y.md", "---\nid: T-0002\nstatus: todo\nproject: BB\n---\n# y\n");
  put("tasks/settings.yaml", "defaultProject: BB\n");
  fs.mkdirSync(path.join(m, ".dodd", "proposals"), { recursive: true });
  fs.writeFileSync(path.join(m, ".dodd", "proposals", "queue.json"), JSON.stringify({ version: 1, seen: {}, backfilled: null, items: [
    { cid: "p1", key: "k1", status: "task", source: { path: "x" }, draft: { title: "Task idea", summary: "s", layer: "core", evidence: [] }, mentions: [], created: new Date().toISOString(), outcome: { ref: "T-0001" } },
    { cid: "p2", key: "k2", status: "issue", source: { path: "x" }, draft: { title: "Issue idea", summary: "s", layer: "core", evidence: [] }, mentions: [], created: new Date().toISOString(), outcome: { ref: "https://github.com/o/r/issues/1" } },
  ] }));
  // Content: a recent untagged mission, a tagged one, an empty folder, a session without a summary, a review with a report only.
  const day = new Date().toISOString().slice(0, 10);
  put("missions/m-untagged/README.md", "---\ntitle: U\n---\n# U\n");
  put(`missions/m-untagged/sessions/${day}-s/summary.md`, "# s\n");
  put("missions/m-tagged/README.md", "---\nproject: AA\n---\n# T\n");
  put(`missions/m-tagged/sessions/${day}-s/notes.md`, "# no summary\n");
  put(`missions/m-tagged/sessions/${day}-old-review/report.md`, "# r\n");
  fs.mkdirSync(path.join(C, "missions", "m-tagged", "evidence"), { recursive: true });
  // Memory with a dangling link and a good one.
  const mem = path.join(m, "mem");
  fs.mkdirSync(mem, { recursive: true });
  fs.writeFileSync(path.join(mem, "feedback_a.md"), "See [[feedback_b]] and [[edit-only]] and [[nowhere]].\n");
  fs.writeFileSync(path.join(mem, "feedback_b.md"), "B.\n");
  fs.writeFileSync(path.join(mem, "MEMORY.md"), "x\n".repeat(250));
  fs.writeFileSync(path.join(m, "CLAUDE.md"), "@./missing-instructions.md\n");
  put("vault/learnings/known-issues/README.md", "| ID | Title | Status | Last Seen |\n| --- | --- | --- | --- |\n| KI-001 | Old bug | open | 2020-01-01 |\n");
  put("vault/learnings/example/README.md", "---\nsources: [vault/learnings/missing/README.md]\n---\n# Example\n");
  put(`missions/m-tagged/sessions/${day}-invalid/summary.md`, "---\nschema: 3\n---\n# Invalid summary\n");
  const detail = { registryPresent: true, discoveryTruncated: false, projects: [{ key: "AA", registryPurpose: false, owned: 1, shared: 0 }, { key: "BB", registryPurpose: true, owned: 0, shared: 0 }], listed: [{ id: "gone", path: "vault/learnings/gone/README.md", owner: "shared", sharedWith: ["AA"], status: "missing" }] };
  const r = maintenanceReview(m, { memDir: mem, staleMarkers: ["OldName"], projectDetail: detail, issueStates: { "https://github.com/o/r/issues/1": "CLOSED" } });
  check("review: dead and broad triggers", r.lessons.deadTriggers.some((d) => d.id === "edit-only" && d.neverFires) && r.lessons.broadTriggers.includes("shell-everywhere"), JSON.stringify(r.lessons.deadTriggers));
  check("review: duplicate candidates, one covered by a lesson, an orphaned memory", r.queue.duplicates.length === 1 && r.queue.coveredBy.some((c) => c.lesson === "stale-body") && r.queue.orphanMemory.some((c) => c.cid === "memory:gone.md"), JSON.stringify(r.queue));
  check("review: proposals finished through a done task and a closed issue", r.proposals.finished.length === 2, JSON.stringify(r.proposals.finished));
  check("review: projects without a purpose, missing listed sources; the default project is not flagged for no sources", r.projects.noPurpose.join() === "AA" && r.projects.listedProblems.length === 1 && r.projects.tasksButNoSources.length === 0, JSON.stringify(r.projects));
  check("review: untagged recent missions only", r.projects.untagged.map((u) => u.path).join() === "missions/m-untagged/README.md", JSON.stringify(r.projects.untagged));
  check("review: a dead path is listed once, not also as a stale phrase; a configured marker is found", r.staleness.deadPaths.length === 2 && r.staleness.hits.length === 1 && r.staleness.hits[0].marker === "OldName", JSON.stringify(r.staleness));
  check("review: memory links resolve to memory files and lessons", r.staleness.memLinks.map((x) => x.link).join() === "nowhere");
  check("review: cleanup lists a session without a summary and an empty folder, not a review with its report", r.cleanup.noSummary.some((p) => p.includes("m-tagged")) && !r.cleanup.noSummary.some((p) => p.includes("old-review")) && r.cleanup.empty.some((p) => p.endsWith("m-tagged/evidence")), JSON.stringify(r.cleanup));
  const md = renderMaintenanceReview(r);
  check("review: counted and rendered", reviewFindingCount(r) >= 10 && /## Lessons/.test(md) && /## Cleanup candidates \(nothing is deleted\)/.test(md));
  check("review: a memory link is quoted as code, so that it is no link of the report", md.includes("\n- feedback_a.md: `[[nowhere]]`\n"), md);
  const healthSection = md.split("## Knowledge health\n")[1]?.split("\n## Cleanup")[0] ?? "";
  check("review: the knowledge health section surfaces the former standalone checks", [
    "KI-001 Old bug", `${day}-invalid/summary.md`, "vault/learnings/missing/README.md",
    "missing-instructions.md", "over the load limit",
  ].every((finding) => healthSection.includes(finding)), healthSection);
  check("review: without the project detail, untagged content is still checked", maintenanceReview(m, { memDir: mem }).projects.available === false && maintenanceReview(m, { memDir: mem }).projects.untagged.length === 1);
}

// ---- lesson-candidate suggestions, and a guard on Accept
{
  const s = makeWorkspace("suggest");
  const a = addCandidate(s, { source: { kind: "migration", path: "x" }, draft: { title: "Grep all of the clones", summary: "It runs for minutes." } });
  const b = addCandidate(s, { source: { kind: "migration", path: "y" }, draft: { title: "Same, again", summary: "Slow grep." } });
  const bad = (fn) => {
    try {
      fn();
      return "";
    } catch (e) {
      return e.message;
    }
  };
  const draft = { id: "storage-grep-guard", summary: "Name the repo instead of searching all of storage/repos.", severity: "medium", triggers: { tools: ["^Bash$"], input: ["grep\\s+-r[^|]*storage/repos\\s"] }, guard: "ask", detail: "Three sessions waited minutes." };
  const got = suggestCandidate(s, a.cid, { action: "accept", note: "Concrete trigger; guard it.", draft });
  check("a candidate suggestion keeps its draft edits", got.suggestion?.action === "accept" && got.suggestion.draft?.guard === "ask" && got.suggestion.draft.triggers.input.length === 1);
  check("a suggested draft is validated", /draft: .*summary/.test(bad(() => suggestCandidate(s, a.cid, { action: "accept", note: "x", draft: { summary: "z".repeat(241) } }))));
  check("a merge suggestion needs a lesson id", /lesson id/.test(bad(() => suggestCandidate(s, b.cid, { action: "merge", note: "x" }))));
  const bulk = suggestCandidates(s, [{ cid: b.cid, action: "merge", target: "storage-grep-guard", note: "Same fact; merge after the leader is accepted." }, { cid: b.cid, action: "nope", note: "x" }]);
  check("bulk candidate suggestions report a bad entry and keep the good one", bulk.applied === 1 && bulk.errors.length === 1, JSON.stringify(bulk));
  const acc = acceptCandidate(s, a.cid, readQueue(s).items.find((i) => i.cid === a.cid).suggestion.draft);
  const text = fs.readFileSync(acc.file, "utf8");
  check("accepting with a suggested draft writes its guard, input regexes and detail", acc.lesson === "storage-grep-guard" && /guard: ask/.test(text) && /storage\/repos/.test(text) && /Three sessions/.test(text), text);
  check("accept drops the suggestion", !readQueue(s).items.find((i) => i.cid === a.cid).suggestion);
  check("a guard without a tool trigger is refused on Accept", /guard needs triggers.tools/.test(bad(() => acceptCandidate(s, addCandidate(s, { source: { kind: "migration", path: "z" }, draft: { title: "No tools", summary: "s" } }).cid, { id: "no-tools", guard: "ask" }))));
  mergeCandidate(s, b.cid, "storage-grep-guard");
  check("a merge into the lesson the leader created works", readQueue(s).items.find((i) => i.cid === b.cid).status === "merged" && !readQueue(s).items.find((i) => i.cid === b.cid).suggestion);
}

// ---- the memory inbox
{
  const m = makeWorkspace("memws");
  const memDir = path.join(tmpRoot, "mem");
  fs.mkdirSync(memDir, { recursive: true });
  fs.writeFileSync(path.join(memDir, "MEMORY.md"), "# Memory\n\n- [Old](feedback_old.md) — old one\n- [New](feedback_new.md) — new one\n- [User](user_me.md) — me\n");
  fs.writeFileSync(path.join(memDir, "feedback_old.md"), "---\nname: feedback_old\ndescription: old lesson\nmetadata:\n  type: feedback\n---\n\nOld body.\n");
  fs.writeFileSync(path.join(memDir, "user_me.md"), "---\nname: user_me\ndescription: me\nmetadata:\n  type: user\n---\n\nMe.\n");
  check("only feedback and reference memories are candidates", listMemoryCandidates(memDir).map((x) => x.name).join() === "feedback_old");
  // The existing memories are clearly older than the first intake, so the check never
  // depends on the write and the intake landing in different milliseconds.
  const earlier = new Date(Date.now() - 5000);
  for (const f of ["feedback_old.md", "user_me.md"]) fs.utimesSync(path.join(memDir, f), earlier, earlier);
  const first = runIntake(m, { memDir, now: Date.now() });
  check("the first run offers no existing memories (that is the migration backlog)", first.memories === 0 && readQueue(m).memoryBaseline != null);
  const later = Date.now() + 5000;
  fs.writeFileSync(path.join(memDir, "feedback_new.md"), "---\nname: feedback_new\ndescription: a new lesson Claude learned\ntype: feedback\n---\n\nNew body.\n");
  fs.utimesSync(path.join(memDir, "feedback_new.md"), new Date(later), new Date(later));
  const second = runIntake(m, { memDir });
  check("a memory written later becomes a candidate", second.memories === 1, JSON.stringify(second));
  const item = readQueue(m).items.find((i) => i.source.kind === "memory");
  acceptCandidate(m, item.cid, { id: "new-lesson", summary: "A new lesson." });
  const moved = fs.readFileSync(path.join(memDir, "feedback_new.md"), "utf8");
  const index = fs.readFileSync(path.join(memDir, "MEMORY.md"), "utf8");
  check("the accepted memory becomes a pointer", moved.includes("moved_to_lesson: new-lesson") && moved.includes("Moved on"));
  check("its MEMORY.md line is removed and the pointer line added", !index.includes("(feedback_new.md)") && index.includes("content/vault/lessons/") && index.includes("(feedback_old.md)"));
  check("a moved memory is not offered again", !listMemoryCandidates(memDir).some((x) => x.name === "feedback_new"));
  {
    // The race CI hit: a memory whose time is a fraction of a millisecond past the baseline.
    const r = makeWorkspace("memrace");
    const rDir = path.join(tmpRoot, "mem-race");
    fs.mkdirSync(rDir, { recursive: true });
    fs.writeFileSync(path.join(rDir, "feedback_same_ms.md"), "---\nname: feedback_same_ms\ndescription: same millisecond\nmetadata:\n  type: feedback\n---\n\nBody.\n");
    const t = Math.floor(fs.statSync(path.join(rDir, "feedback_same_ms.md")).mtimeMs);
    // Seconds as a number keep the fraction (a Date would round it to whole milliseconds).
    fs.utimesSync(path.join(rDir, "feedback_same_ms.md"), (t + 0.5) / 1000, (t + 0.5) / 1000);
    const frac = fs.statSync(path.join(rDir, "feedback_same_ms.md")).mtimeMs - t;
    check("a memory from the first intake's own millisecond is not offered", frac > 0 && frac < 1 && runIntake(r, { memDir: rDir, now: t }).memories === 0, `fraction ${frac}`);
  }
  check("the project key matches Claude Code's (non-alphanumerics to -)", projectKey("D:\\work\\a.b\\dodd").endsWith("D--work-a-b-dodd"));
  check("the memory folder honours CLAUDE_CONFIG_DIR", memoryDirFor("C:\\x", { CLAUDE_CONFIG_DIR: path.join(tmpRoot, "cfg") }).startsWith(path.join(tmpRoot, "cfg")));
}

// ---- sources and health
{
  const h = makeWorkspace("health");
  const content = path.join(h, "content");
  fs.mkdirSync(path.join(content, "missions", "m", "sessions", "s"), { recursive: true });
  fs.writeFileSync(path.join(content, "missions", "m", "sessions", "s", "learnings.md"), "a\nb\nc\n");
  const parsed = parseSources([
    "missions/m/sessions/s/learnings.md",
    "vault/learnings/known-issues/README.md (KI-1)",
    "[[some-item]]",
    "https://example.com/x",
    "memory: feedback_x",
    { path: "missions/m/sessions/s/learnings.md", lines: "2-3" },
    { path: "../outside.md" },
  ]);
  check("sources: shorthand kinds are recognised", parsed.map((p) => p.kind).join() === "path,path,link,url,text,path,path" && parsed[1].note === "KI-1");
  check("a source that exists resolves", resolveSource(content, parsed[0]).ok);
  check("a missing source is reported", resolveSource(content, parsed[1]).problem === "missing");
  check("a path outside content/ is refused", resolveSource(content, parsed[6]).problem === "outside");
  check("lines within the file are fine", resolveSource(content, parsed[5]).ok);
  check("lines past the end are reported", resolveSource(content, parseSources([{ path: "missions/m/sessions/s/learnings.md", lines: "2-40" }])[0]).problem === "out-of-range");
  const cited = citeEntry(content, "missions/m/sessions/s/learnings.md");
  check("a fresh citation's digest matches", resolveSource(content, parseSources([cited])[0]).ok);
  fs.appendFileSync(path.join(content, "missions", "m", "sessions", "s", "learnings.md"), "d\n");
  check("a changed source is reported", resolveSource(content, parseSources([cited])[0]).problem === "changed");
  check("links are checked only with a resolver", resolveSource(content, parsed[2]).ok && resolveSource(content, parsed[2], { linkExists: () => false }).problem === "unresolved-link");

  fs.mkdirSync(path.join(content, "vault", "learnings", "known-issues"), { recursive: true });
  fs.writeFileSync(
    path.join(content, "vault", "learnings", "known-issues", "README.md"),
    "| ID | Title | Description | Workaround | Severity | Status | First Seen | Last Seen | Related |\n|---|---|---|---|---|---|---|---|---|\n| KI-001 | Old bug | d | w | high | open | 2026-01-01 | 2026-01-02 | x |\n| KI-002 | New bug | d | w | low | open | 2026-10-01 | 2026-10-20 | x |\n| KI-003 | Done | d | w | low | resolved | 2026-01-01 | 2026-01-02 | x |\n",
  );
  const ki = parseKnownIssues(fs.readFileSync(path.join(content, "vault", "learnings", "known-issues", "README.md"), "utf8"));
  check("known-issues rows parse with their columns", ki.length === 3 && ki[0].workaround === "w" && ki[0].lastSeen === "2026-01-02");
  writeLesson(h, "old-one", { last_verified: "2026-01-01", triggers: { prompt: ["x"] }, sources: ["missions/m/sessions/s/missing.md"] });
  writeLesson(h, "twin-a", { title: "Same title", triggers: { prompt: ["x"] } });
  writeLesson(h, "twin-b", { title: "Same Title!", triggers: { prompt: ["x"] } });
  fs.writeFileSync(path.join(h, "CLAUDE.md"), "# ws\n\n@./part.md\n\n```\n@./not-an-import.md\n```\n");
  fs.writeFileSync(path.join(h, "part.md"), "part\n");
  const memDir = path.join(tmpRoot, "hmem");
  fs.mkdirSync(memDir, { recursive: true });
  fs.writeFileSync(path.join(memDir, "MEMORY.md"), "x\n".repeat(250));
  const r = knowledgeHealth(h, { now: Date.parse("2026-10-23"), memDir });
  check("health: a lesson not verified for 90 days", r.lessons.stale.some((s) => s.id === "old-one"));
  check("health: a lesson source that does not resolve", r.lessons.deadSources.some((s) => s.id === "old-one" && s.problem === "missing"));
  check("health: duplicate titles", r.lessons.duplicates.some((d) => d.includes("twin-a") && d.includes("twin-b")));
  check("health: only open known issues unseen for 90 days", r.knownIssues.staleOpen.map((k) => k.id).join() === "KI-001");
  check("health: @-imports are followed, code blocks are not", instructionFiles(h).length === 2 && r.instructions.files.length === 2);
  check("health: MEMORY.md over its load limit", r.instructions.memoryIndex?.overLimit === true);
  check("health: the problem count adds up", healthProblemCount(r) >= 5);
  const core = path.join(tmpRoot, "hcore");
  fs.mkdirSync(core, { recursive: true });
  fs.writeFileSync(path.join(core, "CLAUDE.core.md"), "# Dodd — AI Operations Center\n\nRule.\n");
  const copy = path.join(h, ".claude", "rules", "dodd-core.md");
  fs.mkdirSync(path.dirname(copy), { recursive: true });
  const at = (text) => {
    fs.rmSync(copy, { force: true });
    if (text !== null) fs.writeFileSync(copy, text);
    return knowledgeHealth(h, { now: Date.parse("2026-10-23"), memDir, core });
  };
  const good = coreRulesText(fs.readFileSync(path.join(core, "CLAUDE.core.md"), "utf8"));
  const fine = at(good);
  check("health: a current copy of Dodd's rules is ok, and counted in what loads", r.instructions.coreRules === null && fine.instructions.coreRules === "ok" && fine.instructions.claudeBytes === r.instructions.claudeBytes + Buffer.byteLength(good) && healthProblemCount(fine) === healthProblemCount(r));
  fs.writeFileSync(path.join(core, "package.json"), '{"version":"1.0.0"}');
  const mdFile = path.join(h, "CLAUDE.md"), md = fs.readFileSync(mdFile, "utf8");
  fs.writeFileSync(path.join(h, "mine.md"), "# Dodd — AI Operations Center\n\nMine.\n");
  fs.writeFileSync(mdFile, [md, "@mine.md", ""].join("\n"));
  const twice = at(good), theirs = at(null);
  fs.writeFileSync(mdFile, md);
  check("health: the owner's own version beside the copy is one problem", twice.instructions.coreRules === "twice" && healthProblemCount(twice) === healthProblemCount(r) + 1, twice.instructions.coreRules);
  check("health: the owner's own version alone is not \"missing\"", theirs.instructions.coreRules === "ok", theirs.instructions.coreRules);
  const cut = at("<!-- Dodd's own rules -->\n");
  check("health: a copy with only its first line keeps the rules out, and is no problem", cut.instructions.coreRules === "ok" && healthProblemCount(cut) === healthProblemCount(r), cut.instructions.coreRules);
  const states = [coreRulesText("# older\n", "0.9.0"), coreRulesText("# newer\n", "1.1.0"), `${good}mine\n`, null].map((text) => at(text));
  check("health: an older, a newer, an edited and a missing copy are each one problem", states.map((s) => s.instructions.coreRules).join() === "stale,newer,edited,missing" && states.every((s) => healthProblemCount(s) === healthProblemCount(r) + 1), states.map((s) => s.instructions.coreRules).join());
}

// ---- frontmatter edits keep the file's layout
{
  const f = path.join(tmpRoot, "edit-json.md");
  const raw = '---json\r\n{\r"external_id":9007199254740993,"last_verified"\r:"old","nested":{"id":9007199254740993}}\r\n---\r\nBody stays.\r\n';
  fs.writeFileSync(f, raw);
  editFrontmatter(f, doc => doc.set("last_verified", "2026-11-28"));
  check("JSON lesson verification preserves unrelated integer bytes and whitespace", fs.readFileSync(f, "utf8") === raw.replace('"old"', '"2026-11-28"'));
  editFrontmatter(f, doc => doc.delete("last_verified"));
  const t = fs.readFileSync(f, "utf8");
  check("JSON lesson deletion keeps unrelated metadata and body", !t.includes("last_verified") && t.includes('"external_id":9007199254740993') && t.endsWith('Body stays.\r\n'));
}
{
  const f = path.join(tmpRoot, "edit.md");
  fs.writeFileSync(f, "---\n# a comment\ntitle: X  # inline\nlist: [a, b]\n---\n\nBody stays.\n");
  editFrontmatter(f, (doc) => doc.set("last_verified", "2026-10-23"));
  const t = fs.readFileSync(f, "utf8");
  check("editFrontmatter keeps comments and the body", t.includes("# a comment") && t.includes("# inline") && t.endsWith("\n\nBody stays.\n") && t.includes("last_verified: 2026-10-23"), t);
  check("renderDoc writes frontmatter and body", renderDoc({ a: 1 }, "B").startsWith("---\na: 1\n---\n"));
}

// ---- an edit changes the lines of the fields it sets, and no other
{
  const w = makeWorkspace("header-as-typed");
  const file = path.join(w, "content", "vault", "lessons", "typed", "README.md");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const day = today();
  const typed = ["phone: 0105551234", "version: 1.10", "exp: 1e3", "hex: 0x1F", "time: 12:30", "day: 2026-12-28", "answer: yes", "nothing: null", 'agent: "007"',
    "big: 12345678901234567890", "room: 0042   # as on the door", "", "# about the next", "nested:", "    zip: 01234", "    deep: {v: 2.50,  w: 1}", "list:", "- 1.10", "-   0x1F", "flow: [1.10,  007]", "words: |", "  one", "", "  two"];
  const edited = (header, edit, eol = "\n") => {
    fs.writeFileSync(file, ["---", ...header, "---", "", "Body stays.", ""].join(eol));
    edit();
    return fs.readFileSync(file, "utf8");
  };
  const wanted = (header, eol = "\n") => ["---", ...header, "---", "", "Body stays.", ""].join(eol);
  const verify = () => verifyLesson(w, "typed");
  for (const [name, eol] of [["LF", "\n"], ["CRLF", "\r\n"]]) {
    const there = edited(["id: typed", "last_verified: 2026-01-01  # by hand", ...typed], verify, eol);
    check(`verifying a lesson changes one value and leaves every other line as typed (${name})`, there === wanted(["id: typed", `last_verified: ${day}  # by hand`, ...typed], eol), there);
    const added = edited(["id: typed", ...typed], verify, eol);
    check(`a field that wasn't there is added below the others (${name})`, added === wanted(["id: typed", ...typed, `last_verified: ${day}`], eol), added);
  }
  const { cid } = addCandidate(w, { source: { kind: "migration", path: "typed" }, draft: { title: "Merge typed", summary: "s" } });
  const merged = edited(["sources:", "  - 0105551234 # a call", "  - 12345678901234567890", ...typed], () => mergeCandidate(w, cid, "typed"));
  check("a list that gets an item keeps the numbers and comments it had", merged.startsWith("---\nsources:\n  - 0105551234 # a call\n  - 12345678901234567890\n  - ") && merged.endsWith(wanted([...typed, `last_verified: ${day}`]).slice(3)), merged);
  const moved = edited(["name: m", "description: |", "  long", "", "  words", ...typed], () => markMemoryMoved(file, "typed"));
  check("a text of several lines is replaced whole, and the rest stays", moved.startsWith(["---", "name: m", "description: |", "  Moved to Dodd lesson typed: long", "", "  words", ...typed, "moved_to_lesson: typed", "---", ""].join("\n")), moved);
  for (const [name, space] of [["no-break", "\u00a0"], ["wide", "\u3000"]]) {
    const spaced = edited(["name: m", `description: text${space}`, "phone: 0105551234"], () => markMemoryMoved(file, "typed"));
    check(`a text that ends with a ${name} space is replaced whole`, spaced.startsWith(["---", "name: m", `description: "Moved to Dodd lesson typed: text${space}"`, "phone: 0105551234", "moved_to_lesson: typed", "---", ""].join("\n")), JSON.stringify(spaced));
  }
  const braces = edited(["{phone: 0105551234, v: 1.10, last_verified: x}"], verify);
  check("fields between braces keep their numbers", braces === wanted([`{phone: 0105551234, v: 1.10, last_verified: ${day}}`]), braces);
  const other = edited(["last_verified: 0x1F", "hex: 0x1F"], () => editFrontmatter(file, (doc) => doc.set("last_verified", 5)));
  check("a number that is replaced is written as the new one", other === wanted(["last_verified: 0x5", "hex: 0x1F"]), other);
  const two = edited(["last_verified: x  # by hand", "between: [1.10,  007]", "hex: 0x1F"], () => editFrontmatter(file, (doc) => { doc.set("last_verified", "a longer text"); doc.set("hex", "y"); }));
  check("two fields that change leave the line between them", two === wanted(["last_verified: a longer text  # by hand", "between: [1.10,  007]", "hex: y"]), two);
  const small = edited(["{a: 1e3, last_verified: x}"], verify);
  check("a decimal number between braces stays as typed", small === wanted([`{a: 1e3, last_verified: ${day}}`]), small);
  const gone = edited(["a: 010 # a", "last_verified: x", "# about b", "b: 1.10"], () => editFrontmatter(file, (doc) => doc.delete("last_verified")));
  check("a field that goes takes only its own line", gone === wanted(["a: 010 # a", "# about b", "b: 1.10"]), gone);
  let said = "";
  const broken = ["title: a: b", "phone: 0105551234"];
  const kept = edited(broken, () => { try { verify(); } catch (e) { said = e.message; } });
  check("a header that isn't valid YAML is refused and stays", /does not parse/.test(said) && kept === wanted(broken), said || kept);
}

// ---- a header above the limit is not edited, and an edit does not lead above it
{
  const w = makeWorkspace("header-edits");
  const file = path.join(w, "content", "vault", "lessons", "large", "README.md");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const yaml = `---\ntitle: X\nnote: &n ${"n".repeat(1300)}\nnotes: [${Array(80).fill("*n").join(", ")}]\n---\n\nBody stays.\n`;
  const json = `---json\n${JSON.stringify({ title: "X", note: "n".repeat(100_000) })}\n---\nBody stays.\n`;
  const nearly = `---\ntitle: X\nnote: ${"n".repeat(99_960)}\n---\n\nBody stays.\n`;
  const nearlyJson = `---json\n${JSON.stringify({ title: "X", note: "n".repeat(99_960) })}\n---\nBody stays.\n`;
  const { cid } = addCandidate(w, { source: { kind: "migration", path: "x" }, draft: { title: "Merge me", summary: "s" } });
  for (const [kind, text] of [["YAML", yaml], ["JSON", json], ["YAML, just under", nearly], ["JSON, just under", nearlyJson]]) {
    for (const [name, edit] of [["verifying", () => verifyLesson(w, "large")], ["merging into", () => mergeCandidate(w, cid, "large")], ["moving", () => markMemoryMoved(file, "large")]]) {
      fs.writeFileSync(file, text);
      let said = "";
      try {
        edit();
      } catch (e) {
        said = e.message;
      }
      check(`${name} a file with a large header is refused and changes nothing (${kind})`, /too large/.test(said) && fs.readFileSync(file, "utf8") === text, said || "no error");
    }
  }
  check("the candidate still waits after the refusals", readQueue(w).items.find((i) => i.cid === cid)?.status === "pending");
  // A new lesson has the same limit: just under it the candidate is accepted, above it nothing is written and it still waits.
  for (const [name, words, accepted] of [["just under", 10_900, true], ["above", 11_500, false]]) {
    const id = `accept-${accepted}`;
    const one = addCandidate(w, { source: { kind: "migration", path: id }, draft: { title: `Accept ${accepted}`, summary: "s", triggers: { prompt: Array.from({ length: words }, (_, i) => `w${10_000 + i}`) } } });
    let said = "";
    try {
      acceptCandidate(w, one.cid, { id });
    } catch (e) {
      said = e.message;
    }
    const written = fs.existsSync(path.join(w, "content", "vault", "lessons", id)), status = readQueue(w).items.find((i) => i.cid === one.cid)?.status;
    check(`a candidate whose lesson has a header ${name} the limit is ${accepted ? "accepted" : "refused with the reason, and still waits"}`, accepted ? written && status === "accepted" : /too large.*100,000/.test(said) && !written && status === "pending", `${said || "no error"} ${written} ${status}`);
  }
}

// ---- the kept index of an earlier version is not used: it can hold a header that is refused now
{
  const w = makeWorkspace("header-index");
  writeLesson(w, "large", { category: "behaviour", always: true, triggers: {} });
  loadLessons(w);
  const file = path.join(w, "content", "vault", "lessons", "large", "README.md");
  const indexFile = path.join(w, ".dodd", "lessons", "index.json");
  const kept = JSON.parse(fs.readFileSync(indexFile, "utf8"));
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("\n---\n", `\nnote: &n ${"n".repeat(1300)}\nnotes: [${Array(80).fill("*n").join(", ")}]\n---\n`));
  const { mtimeMs, size } = fs.statSync(file);
  fs.writeFileSync(indexFile, JSON.stringify({ ...kept, version: 5, stamps: { large: `${mtimeMs}:${size}` } }));
  const { lessons, problems } = loadLessons(w);
  check("an index kept by an earlier version is read anew", lessons.length === 0 && problems.some((p) => p.id === "large" && p.errors.length), JSON.stringify({ lessons: lessons.map((l) => l.id), problems }));
  const reasons = (from) => from.map((p) => p.errors.join()).join();
  check("the lesson is named with the size as the reason, from the index, too", [problems, loadLessons(w).problems].every((from) => /^the header is too large.*100,000/.test(reasons(from))), reasons(problems));
  check("and so is the lesson on its own", /^the header is too large.*100,000/.test(currentLesson(w, "large").errors.join()), currentLesson(w, "large").errors.join());
  fs.writeFileSync(file, "---\ntype: lesson\nid: [unclosed\n---\n");
  check("one that can't be parsed keeps its own reason", reasons(loadLessons(w).problems) === "no frontmatter, or it does not parse", reasons(loadLessons(w).problems));
}

// --- path trims: the same results, and a long run of slashes costs the same per character
{
  check("trim: a home with trailing slashes or backslashes and a content/ prefix is read", JSON.stringify(parseHome("content/missions/alpha///")) === JSON.stringify({ kind: "mission", home: "missions/alpha", sessions: "missions/alpha/sessions" }) && parseHome("missions\\alpha\\")?.home === "missions/alpha");
  check("trim: a home with a slash inside the name is not a mission home", parseHome("missions/a/b/") === null && parseHome("/") === null && parseHome("") === null);
  const lesson = (globs) => ({ triggers: { cwd: globs } });
  check("trim: a cwd glob matches a folder, with or without trailing slashes, in any case", cwdMatches(lesson(["C:/Work/App/"]), "c:\\work\\app\\sub") && cwdMatches(lesson(["/work/x///"]), "/work/x") && !cwdMatches(lesson(["/work/x/"]), "/work/xy"));
  const cost = scaling(([home, glob]) => { parseHome(home); cwdMatches(lesson([glob]), "/a"); }, (n) => [`missions/a${"/".repeat(n)}x`, `/a${"/".repeat(n)}`], 1 << 12);
  check("trim: a run of slashes in a home or a glob scales linearly", cost.linear, cost.text);
}

// ---- session home: folders behind a link, and the mission's name as it is on disk
{
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-session-home-"));
  const content = path.join(ws, "content");
  const sid = "cccc0001-0000-1111-2222-333344445555";
  const record = (...dir) => {
    fs.mkdirSync(path.join(...dir), { recursive: true });
    fs.writeFileSync(path.join(...dir, "summary.md"), `---\nsession_id: ${sid}\n---\n`);
  };
  const outside = path.join(ws, "outside");
  record(outside, "old");
  fs.mkdirSync(path.join(content, "missions", "alias"), { recursive: true });
  fs.symlinkSync(outside, path.join(content, "missions", "alias", "sessions"), "junction");
  fs.mkdirSync(path.join(content, "missions", "remote"), { recursive: true });
  check("session home: a folder behind a link is found when there is no other", findSessionFolder(content, sid)?.rel === "missions/alias/sessions/old" && findSessionFolder(content, sid, { noLinks: true }) === null);
  check("session home: a folder behind a link does not stand against a named home", resolveSessionHome(ws, { sessionId: sid, home: "missions/remote" }).elsewhere === undefined);
  record(content, "missions", "remote", "sessions", "real");
  check("session home: a real folder wins over one behind a link that sorts first", findSessionFolder(content, sid)?.rel === "missions/remote/sessions/real" && resolveSessionHome(ws, { sessionId: sid }).folder?.rel === "missions/remote/sessions/real");
  if (fs.existsSync(path.join(content, "missions", "REMOTE"))) {
    const cased = resolveSessionHome(ws, { sessionId: sid, home: "missions/Remote" });
    check("session home: another letter case takes the mission's name on disk and finds its folder", cased.home === "missions/remote" && cased.folder?.rel === "missions/remote/sessions/real" && !cased.elsewhere, JSON.stringify(cased));
  }
  fs.mkdirSync(path.join(content, "tasks"), { recursive: true });
  fs.writeFileSync(path.join(content, "tasks", "T-0001-x.md"), '---\nid: T-0001\nlinks: ["[[remote]]"]\n---\n');
  check("session home: a task's link finds its mission also when another mission is listed first", resolveSessionHome(ws, { sessionId: "cccc0002-0000-1111-2222-333344445555", task: "T-0001" }).home === "missions/remote");
  const small = "cccc0003-0000-1111-2222-333344445555", smallRecord = path.join(ws, ".dodd", "presence", `${small}.json`);
  fs.mkdirSync(path.dirname(smallRecord), { recursive: true });
  fs.writeFileSync(smallRecord, JSON.stringify({ session: small, task: "t-0001" }));
  check("session home: a presence record with the task's id in small letters finds the mission", resolveSessionHome(ws, { sessionId: small }).home === "missions/remote");
  fs.rmSync(smallRecord);
  const linked = (...links) => {
    fs.writeFileSync(path.join(content, "tasks", "T-0001-x.md"), `---\nid: T-0001\nlinks:\n${links.map((l) => `  - "${l}"\n`).join("")}---\n`);
    return resolveSessionHome(ws, { sessionId: "cccc0002-0000-1111-2222-333344445555", task: "T-0001" }).home;
  };
  for (const link of ["[[missions/remote]]", "missions/remote", "missions/remote/README.md"]) {
    check(`session home: a task's link written as a path finds its mission: ${link}`, linked(link) === "missions/remote", linked(link));
  }
  check("session home: of several links the first that is a mission wins", linked("[[projects/work/remote]]", "[[missions/remote]]") === "missions/remote" && linked("[[missions/remote/evidence/costs]]") === "missions/general");
  fs.writeFileSync(path.join(content, "missions", "remote", "README.md"), '---\naliases: ["a/b testing", "c#"]\n---\n');
  fs.mkdirSync(path.join(content, "missions", "c"));
  check("session home: an alias with a slash or a # still matches as written", linked("[[a/b testing]]") === "missions/remote" && linked("[[C#]]") === "missions/remote");
  for (const name of ["2026-01-01-notes", "notes", "2026-05-05-later"]) fs.mkdirSync(path.join(content, "missions", name));
  fs.writeFileSync(path.join(content, "missions", "2026-01-01-notes", "README.md"), '---\naliases: ["2026-05-05-later"]\n---\n');
  const own = ["notes", "2026-01-01-notes", "2026-05-05-later"].map((name) => linked(`[[missions/${name}]]`));
  check("session home: a path with a folder's own name finds that folder, not one with the same name behind its date or as an alias", own.join() === "missions/notes,missions/2026-01-01-notes,missions/2026-05-05-later", own.join());
  fs.rmSync(ws, { recursive: true, force: true });
}

await import("./intake-integrity.selftest.mjs");
await import("./intake-admission.selftest.mjs");
await import("./proposal-limit.selftest.mjs");
// ---- texts in other scripts than Latin
{
  const ws = makeWorkspace("scripts"), transcriptPath = path.join(ws, "transcript.jsonl");
  fs.writeFileSync(transcriptPath, `${JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: "docs/plan.md" } }] } })}\n`);
  for (const letter of ["ж", "語", "x"]) {
    const { file } = writeCheckpoint(ws, { sessionId: `script-${letter.codePointAt(0)}`, summary: letter.repeat(9000), transcriptPath });
    const text = fs.readFileSync(file, "utf8");
    check(`a long summary of "${letter}" leaves room for the files the session touched`, /### Touched\n- files: .*plan\.md/.test(text) && !text.includes("\uFFFD"), text.slice(-200));
  }
  const whole = `${"ж".repeat(5400)} последнее указание`; // over 8000 bytes, and the file has room for it
  const kept = fs.readFileSync(writeCheckpoint(ws, { sessionId: "script-whole", summary: whole, transcriptPath }).file, "utf8");
  check("a summary that fits into the checkpoint beside the facts stays whole", kept.includes(whole) && kept.includes("plan.md"), kept.slice(-200));
  const ids = ["Проверяй резервную копию", "Не трогай чужие файлы", "Проверяй API", "Не меняй API", "先にテストを書く"].map(slugify);
  check("lessons with titles in other scripts have ids of their own", new Set(ids).size === ids.length && ids.every((id) => ID_RE.test(id)), ids.join());
  check("Latin titles keep their ids", ["Quote the path: it has spaces", "Prüfe die Tests", "404"].map(slugify).join() === "quote-the-path-it-has-spaces,pr-fe-die-tests,404");
  fs.rmSync(ws, { recursive: true, force: true });
}

// ---- the checkpoint's task: a number from the tool calls is taken only when it is clear
{
  const ws = makeWorkspace("checkpoint-task"), transcriptPath = path.join(ws, "transcript.jsonl");
  const put = (file, text) => (fs.mkdirSync(path.dirname(path.join(ws, file)), { recursive: true }), fs.writeFileSync(path.join(ws, file), text));
  for (const m of ["alpha", "beta"]) put(`content/missions/${m}/README.md`, "---\ntype: mission\n---\n");
  put("content/tasks/T-0001-a.md", "---\nlinks: [alpha]\n---\n");
  put("content/tasks/T-0002-b.md", "---\nlinks: [beta]\nsessions: [linked-session]\n---\n");
  const taken = (sessionId, ...commands) => {
    put("transcript.jsonl", commands.map((command) => JSON.stringify({ message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } })).join("\n"));
    const text = fs.readFileSync(writeCheckpoint(ws, { sessionId, transcriptPath }).file, "utf8");
    return [/^task: (.*)$/m.exec(text)?.[1] ?? "none", /^home: content\/missions\/([^/]*)/m.exec(text)?.[1]].join();
  };
  const got = [taken("single-number", "cat T-0001", "grep T-0001"), taken("two-numbers", "cat T-0001", "cat T-0002"), taken("linked-session", "cat T-0001")];
  // Taken once, the number stays while its task is there, and until something links the session. A number without a task never counts.
  const later = [taken("single-number", "cat T-0002"), taken("two-numbers", "cat T-0002")];
  put(".dodd/presence/with-presence.json", '{"task":"t-0001"}');
  put(".dodd/presence/odd-presence.json", '{"task":"ABC-12"}');
  put("content/tasks/T-0003-c.md", "---\nlinks: [beta]\nsessions: [with-presence, odd-presence, single-number]\n---\n");
  const listed = ["with-presence", "odd-presence", "single-number"].map((session) => taken(session, "cat T-0002"));
  put("content/tasks/T-0005-e.md", "---\nlinks: [beta]\n---\n");
  const unreal = [taken("no-such-task", "cat T-0900"), taken("no-such-task", "cat T-0900", "cat T-0001"), taken("task-deleted", "cat T-0005")];
  fs.rmSync(path.join(ws, "content", "tasks", "T-0005-e.md"));
  unreal.push(taken("task-deleted", "cat T-0001"));
  const ten = Array.from({ length: 10 }, (_, i) => `T-90${10 + i}`).join(" ");
  unreal.push(taken("ten-between", "cat T-0001", `echo ${ten}`, "cat T-0002"), taken("ten-behind", "cat T-0001", `echo ${ten}`));
  check("the checkpoint keeps the number it took before", later.join(" ") === "T-0001,alpha T-0002,beta", later.join(" "));
  check("the checkpoint: presence, then the task that lists the session, before a number it took", listed.join(" ") === "T-0001,alpha T-0003,beta T-0003,beta", listed.join(" "));
  check("the checkpoint takes and keeps no number without a task", unreal.join(" ") === "none,general T-0001,alpha T-0005,beta T-0001,alpha none,general T-0001,alpha", unreal.join(" "));
  check("the checkpoint takes the only task number of the tool calls, none of two, and the task that lists the session before any", got.join(" ") === "T-0001,alpha none,general T-0002,beta", got.join(" "));
  // One reading of the tasks folder serves every number and every lookup, and none is made when nothing asks.
  const tasksDir = path.join(ws, "content", "tasks"), { readdirSync } = fs;
  let reads = 0;
  fs.readdirSync = (dir, ...rest) => ((reads += dir === tasksDir ? 1 : 0), readdirSync(dir, ...rest));
  const counted = (session, ...commands) => (reads = 0, `${taken(session, ...commands)},${reads}`);
  put("content/missions/beta/sessions/2026-01-01-kept/summary.md", "---\nsession_id: kept-session\n---\n");
  put(".dodd/presence/kept-session.json", '{"task":"T-0001"}');
  let read;
  try {
    read = [counted("many-numbers", "cat T-0001 T-0002 T-0900 T-0901"), counted("with-presence", "cat T-0002 T-0003"), counted("kept-session", "cat T-0002 T-0003")];
  } finally { fs.readdirSync = readdirSync; }
  check("the checkpoint reads the tasks folder once at most, and not at all when nothing asks", read.join(" ") === "none,general,1 T-0001,alpha,1 T-0001,beta,0", read.join(" "));
  fs.rmSync(ws, { recursive: true, force: true });
}

// ---- the stores of the lessons flush, try a busy file again and leave no temp file behind
{
  const ws = makeWorkspace("durable");
  const transcript = path.join(ws, "transcript.jsonl");
  fs.writeFileSync(transcript, `${JSON.stringify({ type: "user", message: { role: "user", content: "hello" } })}\n`);
  const session = "durable-session-1";
  const writers = {
    "approval state": () => createBaseline(ws, () => null, { replaceDamaged: true }),
    checkpoint: () => writeCheckpoint(ws, { sessionId: session, summary: "A summary." }),
    facts: () => collectFacts(ws, { sessionId: session, transcriptPath: transcript }),
  };
  const real = { fsyncSync: fs.fsyncSync, renameSync: fs.renameSync };
  const temps = () => fs.readdirSync(ws, { recursive: true }).filter((f) => String(f).endsWith(".tmp"));
  let flushes = 0;
  let busy = 0;
  fs.fsyncSync = (fd) => (flushes++, real.fsyncSync(fd));
  fs.renameSync = (from, to) => {
    if (busy-- > 0) throw Object.assign(new Error("busy"), { code: "EPERM" });
    return real.renameSync(from, to);
  };
  syncBuiltinESMExports();
  try {
    for (const [name, write] of Object.entries(writers)) {
      flushes = 0;
      busy = 2;
      let result = null;
      try {
        result = write();
      } catch {
        /* the check below says it */
      }
      check(`durable write: ${name} is flushed and outlasts a busy file`, Boolean(result) && flushes > 0 && busy < 0 && !temps().length, `result=${Boolean(result)} flushes=${flushes} left=${temps()}`);
    }
    fs.writeFileSync(activationsFile(ws), "{ not json");
    busy = 2;
    let moved = false;
    try {
      moved = Boolean(createBaseline(ws, () => null, { replaceDamaged: true }));
    } catch {
      /* the check below says it */
    }
    const kept = fs.readdirSync(path.dirname(activationsFile(ws))).filter((f) => f.includes(".damaged-"));
    check("durable write: a damaged approval state that is busy is moved aside on a later try", moved && kept.length === 1, `${moved} ${kept}`);
    busy = Infinity;
    let code = null;
    try {
      writeFileAtomic(path.join(ws, "content", "note.md"), "x");
    } catch (e) {
      code = e.code;
    }
    check("durable write: a file that stays busy is an error and leaves no temp file", code === "EPERM" && !temps().length, `${code} ${temps()}`);
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
  }
}

// ---- facts.jsonl holds a whole record or none, and the offset moves only after it
{
  const ws = makeWorkspace("facts-whole");
  const transcript = path.join(ws, "transcript.jsonl");
  const say = (content) => fs.appendFileSync(transcript, `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`);
  const session = "facts-whole-1";
  const collect = () => collectFacts(ws, { sessionId: session, transcriptPath: transcript });
  const dir = path.join(ws, ".dodd", "sessions", session);
  const read = (name) => fs.readFileSync(path.join(dir, name), "utf8");
  const whole = () => read("facts.jsonl").split("\n").filter(Boolean).filter((l) => {
    try {
      return Boolean(JSON.parse(l));
    } catch {
      return false;
    }
  }).length;
  say("one");
  collect();
  fs.appendFileSync(path.join(dir, "facts.jsonl"), '{"v":1,"half');
  say("two");
  collect();
  check("facts: a half line does not swallow the next record", whole() === 2, read("facts.jsonl"));
  const before = [read("facts.jsonl"), read("facts.offset.json")];
  say("three");
  const real = { fsyncSync: fs.fsyncSync, writeSync: fs.writeSync };
  const fails = {
    "a disk that fills up": () => {
      let calls = 0;
      fs.writeSync = (fd, data, at, length) => {
        if (calls++) throw Object.assign(new Error("full"), { code: "ENOSPC" });
        return real.writeSync(fd, data, at, Math.floor(length / 2));
      };
    },
    "a failed flush": () => {
      fs.fsyncSync = () => {
        throw Object.assign(new Error("no flush"), { code: "EIO" });
      };
    },
  };
  for (const [name, fail] of Object.entries(fails)) {
    fail();
    syncBuiltinESMExports();
    let result;
    try {
      result = collect();
    } finally {
      Object.assign(fs, real);
      syncBuiltinESMExports();
    }
    check(`facts: ${name} leaves the file and the offset as they were`, result === null && read("facts.jsonl") === before[0] && read("facts.offset.json") === before[1], read("facts.jsonl").slice(-200));
  }
  collect();
  check("facts: the record that failed comes with the next run", whole() === 3);
}

// ---- the maintenance review finds project pages in content/projects/<slug>/, and in the older work and personal groups
{
  const m = makeWorkspace("review-projects");
  const put = (rel, text) => {
    const file = path.join(m, "content", "projects", ...rel.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const dead = "See `missions/gone/README.md`.\n";
  put("flat/README.md", dead);
  put("bare/project.yaml", "key: BARE\n");
  put("work/old/README.md", dead);
  put("personal/unwritten/notes.md", "n\n");
  // A project whose own folder is called work has a project.yaml: it is no group.
  const own = makeWorkspace("review-projects-own");
  for (const [rel, text] of [["project.yaml", "key: WORK\n"], ["README.md", dead], ["app/view.yaml", "x: 1\n"]]) {
    const file = path.join(own, "content", "projects", "work", ...rel.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  for (const d of ["_template", "evidence"]) put(`${d}/notes.md`, "n\n");
  const review = (ws) => maintenanceReview(ws, { memDir: path.join(ws, "no-memory") });
  const r = review(m);
  const found = r.staleness.deadPaths.map((x) => x.path).sort().join();
  check("review: a dead path in a project page is found in both layouts", found === "projects/flat/README.md,projects/work/old/README.md", found);
  const bare = r.cleanup.noReadme.sort().join();
  check("review: a project folder without a README is listed, a group folder is not", bare === "projects/bare,projects/personal/unwritten", bare);
  const o = review(own);
  const readdirSync = fs.readdirSync;
  const shut = (names) => {
    fs.readdirSync = (dir, ...rest) => {
      if (names.some((n) => String(dir) === path.join(m, "content", ...n.split("/")))) throw Object.assign(new Error("denied"), { code: "EACCES" });
      return readdirSync(dir, ...rest);
    };
    syncBuiltinESMExports();
    try {
      return review(m).cleanup;
    } finally {
      fs.readdirSync = readdirSync;
      syncBuiltinESMExports();
    }
  };
  const some = shut(["projects/bare", "projects/work"]);
  check("review: a project folder that can't be opened is named so, not as without a README", [...(some.unreadable ?? [])].sort().join() === "projects/bare,projects/work" && some.noReadme.join() === "projects/personal/unwritten", JSON.stringify(some));
  const all = shut(["projects"]);
  check("review: content/projects that can't be opened is named", all.unreadable?.join() === "projects", JSON.stringify(all.unreadable));
  check("review: a project folder called work, with its project.yaml, is a project", o.staleness.deadPaths.map((x) => x.path).join() === "projects/work/README.md" && !o.cleanup.noReadme.length, JSON.stringify([o.staleness.deadPaths, o.cleanup.noReadme]));
}

fs.rmSync(tmpRoot, { recursive: true, force: true });
console.log(`${pass}/${total} lessons checks passed`);
process.exit(pass === total ? 0 : 1);
