// A made-up workspace with the sessions of frame 0056, for the specs 42 and 43 and the page's states in the lab: seven that the owner started, in Claude Code,
// Codex and T3 Code, two with subagents, and three that nobody typed: a job's run and two that an agent started. All of it lies in the
// workspace and in `homes`: no real session is read.
import fs from "node:fs";
import path from "node:path";
import { writeTask } from "./tasks.mjs";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** As T3 Code marks a message that no person typed. */
const NOTE = '[T3 Code: the agent in T3 thread "0a1b" sent this message, not the user.]\n\n';

export const claudeId = (n) => `c1a0de00-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const codexId = (n) => `01a0aaaa-0000-7000-8000-${String(n).padStart(12, "0")}`;
const SCAN = "agent-aaa0000000000001", KEYS = "agent-aaa0000000000002";
/** The live one with two subagents, the open one of the frame. */
export const RETRY = `claude-code:${claudeId(1)}`;
export const SUBAGENT = `claude-code:${SCAN}`;
export const REVIEWER = `t3:${claudeId(5)}`;

/** Title, tool, days or hours ago, minutes long; what the agent answered. */
const TITLES = {
  retry: "Retry payouts after bank timeout", log: "Bank B timeout log review", webhook: "ORBIT webhook rate limits", rates: "NOVA rates refresh",
  queue: "Queue worker socket timeout", probe: "Probe timeout threshold tuning", alerts: "Upstream gateway timeout alerts",
  job: "maintenance-review", reviewer: "Review the retry change for ATLAS", tester: "Test the dead-letter queue in the sandbox",
};
export const OWN = [TITLES.retry, TITLES.log, TITLES.webhook, TITLES.rates, TITLES.queue, TITLES.probe, TITLES.alerts];
export const AGENTS = [TITLES.job, TITLES.reviewer, TITLES.tester];
export const SUBAGENTS = ["Bank B log scan", "Idempotency key check"];

const homesOf = (root) => ({ claude: path.join(root, "claude"), codex: path.join(root, "codex") });
const claudeFile = (root, id) => path.join(homesOf(root).claude, "projects", "atlas-api", `${id}.jsonl`);
/** The file of the live session and the folder of Codex, for a spec or a state that changes them. */
export const files = (root) => ({
  retry: claudeFile(root, claudeId(1)),
  codexHome: path.join(homesOf(root).codex, "sessions"),
});

/** One line of a transcript every ten minutes, from the first message to the last. `talk`: the two take turns; else all but the first is the agent's. */
function timed(end, minutes, said, talk) {
  const n = Math.max(said.length, Math.ceil(minutes / 10) + 1);
  return Array.from({ length: n }, (_, i) => ({ at: new Date(end - Math.round((minutes * (n - 1 - i)) / (n - 1 || 1)) * MINUTE).toISOString(), me: talk ? i % 2 === 0 : i === 0, text: said[i] ?? `Step ${i} is done.` }));
}
function write(file, lines, end) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  fs.utimesSync(file, end / 1000, end / 1000);
}
const claudeLines = (id, cwd, lines, more = {}) => lines.map(({ at, me, text }) => ({
  type: me ? "user" : "assistant", sessionId: id, cwd, entrypoint: "cli", ...more, timestamp: at,
  message: me ? { role: "user", content: text } : { role: "assistant", model: "claude-sonnet-5-5", stop_reason: "end_turn", content: [{ type: "text", text }], usage: { input_tokens: 900, output_tokens: 200 } },
}));

export function writeClaude(root, id, said, { ago = 0, minutes = 20, entrypoint = "cli", talk = false, end = Date.now() - ago } = {}) {
  write(claudeFile(root, id), claudeLines(id, path.join(root, "atlas-api"), timed(end, minutes, said, talk), { entrypoint }), end);
}
/** The one of the frame, minute by minute: what was asked, the tools between the answers (one call failed, one was refused) and a file. */
const TALK = [
  [0, "me", TITLES.retry],
  [1, "agent", "I'll look at the retry code first."],
  [2, "Read", { file_path: "services/atlas-api/retry.ts" }], [2, "Read", { file_path: "services/atlas-api/worker.ts" }], [3, "Grep", { pattern: "nextRetryDelayMs" }],
  [6, "agent", "The worker hits a hard request timeout on the calls to Bank B before the third attempt. A ceiling of 900 seconds lets every attempt run:\n\n```services/atlas-api/retry.ts\nexport function nextRetryDelayMs(attempt: number): number {\n  const backoffMs = 30_000 * Math.pow(4, attempt - 1);\n  return Math.min(backoffMs, 900_000);\n}\n```"],
  [19, "me", "Keep the same key on a timeout."],
  [21, "Bash", { command: "npm test -- retry" }, "1 of 18 tests failed: the key changes on the second attempt"], [22, "Bash", { command: "git push" }, "Claude requested permissions to use Bash, but you haven't granted it yet."],
  [26, "agent", "The key is now made once for each payout, before the first request. `git push` waits for your permission."],
  [38, "me", "Do the tests pass?"],
  [40, "Bash", { command: "npm test -- retry" }],
  [48, "agent", "Yes, all 18 of them. The one for a timeout of Bank B is new."],
];
function writeTalk(root, id, end) {
  const lines = TALK.flatMap(([minute, what, said, refusal], i) => {
    const at = new Date(end - (48 - minute) * MINUTE).toISOString();
    if (typeof said === "string") return claudeLines(id, path.join(root, "atlas-api"), [{ at, me: what === "me", text: said }]);
    const [call, answer] = claudeLines(id, path.join(root, "atlas-api"), [{ at, me: false }, { at, me: true }]);
    call.message.content = [{ type: "tool_use", id: `call-${i}`, name: what, input: said }];
    answer.message.content = [{ type: "tool_result", tool_use_id: `call-${i}`, content: refusal ?? "Done.", is_error: Boolean(refusal) }];
    return [call, answer];
  });
  write(claudeFile(root, id), lines, end);
}
function writeSubagent(root, parent, name, description, said, { ago, minutes, finished }) {
  const base = path.join(homesOf(root).claude, "projects", "atlas-api", parent, "subagents", name);
  const end = Date.now() - ago;
  write(`${base}.jsonl`, claudeLines(parent, path.join(root, "atlas-api"), timed(end, minutes, said), { isSidechain: true, agentId: name.slice(6) }), end);
  fs.writeFileSync(`${base}.meta.json`, JSON.stringify({ description, finished }));
}
export function writeCodex(root, id, said, { ago, minutes, parent, originator = "codex-tui" }) {
  const end = Date.now() - ago;
  const lines = timed(end, minutes, said);
  const meta = { id, session_id: id, timestamp: lines[0].at, cwd: path.join(root, "helix"), originator, cli_version: "0.159.0", source: "cli", ...(parent ? { thread_source: "subagent", parent_thread_id: parent, source: { subagent: { thread_spawn: { parent_thread_id: parent, depth: 1, agent_nickname: "Ohm" } } } } : {}) };
  write(path.join(homesOf(root).codex, "sessions", ...lines[0].at.slice(0, 10).split("-"), `rollout-${lines[0].at.slice(0, 19).replaceAll(":", "-")}-${id}.jsonl`), [
    { type: "session_meta", timestamp: lines[0].at, payload: meta },
    { type: "turn_context", timestamp: lines[0].at, payload: { turn_id: "t1", cwd: path.join(root, "helix"), model: "gpt-5.6-sol" } },
    ...lines.map(({ at, me, text }) => ({ type: "response_item", timestamp: at, payload: { type: "message", role: me ? "user" : "assistant", content: [{ type: me ? "input_text" : "output_text", text }] } })),
    { type: "event_msg", timestamp: lines.at(-1).at, payload: { type: "task_complete" } },
  ], end);
}

const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

/** The settings and the environment, and no session yet. */
export function writeNoSessions(ws, root) {
  put(path.join(ws, "dodd.config.yaml"), "moduleRoots: []\nidentity:\n  name: Avery Lane\n");
  put(path.join(ws, "content", "tasks", "settings.yaml"), `projects:\n${["ATLAS", "HELIX", "NOVA", "ORBIT", "PULSE", "VERGE"].map((key) => `  - { key: ${key}, name: ${key} }`).join("\n")}\n`);
  const { claude, codex } = homesOf(root);
  for (const dir of [claude, codex, path.join(root, "atlas-api"), path.join(root, "helix")]) fs.mkdirSync(dir, { recursive: true });
  return { CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex };
}

/** Writes all of it, and returns the environment a dashboard needs to see it. */
export function writeSessions(ws, root) {
  const env = writeNoSessions(ws, root);
  writeTalk(root, claudeId(1), Date.now() - MINUTE);
  writeSubagent(root, claudeId(1), SCAN, SUBAGENTS[0], ["Read the log of Bank B", "Found 14 settlement calls that ran into the gateway limit."], { ago: 31 * MINUTE, minutes: 14, finished: true });
  writeSubagent(root, claudeId(1), KEYS, SUBAGENTS[1], ["Check the idempotency keys", "Reading the client."], { ago: 2 * MINUTE, minutes: 19 });
  writeCodex(root, codexId(1), [TITLES.log, "Two of the five retries never ran."], { ago: DAY, minutes: 22 });
  writeClaude(root, claudeId(2), [TITLES.webhook, "The limit is 40 a second."], { ago: 2 * DAY, minutes: 65, entrypoint: "t3-code" });
  writeClaude(root, claudeId(3), [TITLES.rates, "The table has the new year."], { ago: 2 * DAY + 3 * HOUR, minutes: 9 });
  writeCodex(root, codexId(2), [TITLES.queue, "The socket is closed after 30 seconds."], { ago: 3 * DAY, minutes: 31 });
  writeCodex(root, codexId(3), ["Read the socket settings", "They are the defaults."], { ago: 3 * DAY + 10 * MINUTE, minutes: 6, parent: codexId(2) });
  writeClaude(root, claudeId(4), [TITLES.probe, "A probe may take two seconds."], { ago: 3 * DAY + 4 * HOUR, minutes: 18 });
  writeClaude(root, claudeId(6), [TITLES.alerts, "The alert comes after three failures."], { ago: 4 * DAY, minutes: 27, entrypoint: "t3-code" });
  // What nobody typed.
  writeClaude(root, claudeId(5), [`${NOTE}${TITLES.reviewer}`, "The change is right. The timeout has a test."], { ago: 40 * MINUTE, minutes: 12, entrypoint: "t3-code" });
  writeClaude(root, claudeId(7), [`${NOTE}${TITLES.tester}`, "All 18 tests pass."], { ago: DAY + HOUR, minutes: 26, entrypoint: "t3-code" });
  writeClaude(root, claudeId(8), [`Read the file ${path.join(ws, ".dodd", "jobs", "prompts", "maintenance-review.md")} and follow all instructions in it exactly. Today's date is 2026-12-22 (use it wherever the prompt says <today>).`, "The review is written."], { ago: 11 * HOUR, minutes: 4, entrypoint: "sdk-cli" });

  // What they belong to: the tasks that list them, and the mission whose log names one.
  const tasks = [["ATLAS-142", "ATLAS", claudeId(1)], ["HELIX-214", "HELIX", codexId(2)], ["PULSE-088", "PULSE", claudeId(4)], ["NOVA-88", "NOVA", claudeId(3)], ["VERGE-31", "VERGE", claudeId(6)], ["ORBIT-44", "ORBIT", claudeId(2)]];
  tasks.forEach(([key, project, id], i) => writeTask(ws, i + 1, { key, title: `Work on ${key}`, project, sessions: [id] }));
  put(path.join(ws, "content", "missions", "payouts-reliability", "README.md"), '---\ntype: mission\ntitle: "Payouts reliability"\nstatus: active\nproject: ATLAS\n---\n\nMade up.\n');
  for (const [folder, id, harness, title] of [["2026-12-21-log-review", codexId(1), "codex", "The log of Bank B"], ["2026-12-22-retry", claudeId(1), "claude-code", "Retries after a timeout"]]) {
    put(path.join(ws, "content", "missions", "payouts-reliability", "sessions", folder, "summary.md"), `---\nschema: 3\nsession_id: ${id}\nharness: ${harness}\n---\n\n# ${title}\n\nMade up.\n`);
  }
  put(path.join(ROADMAP(ws), "README.md"), "---\ntype: roadmap\ntitle: Payments 2027\n---\n");
  put(path.join(ROADMAP(ws), "streams", "retries.yaml"), 'stream: retries\ntitle: Retries and backoff\nphases:\n  - id: "1"\n    title: Work\n    items:\n      - { id: a, title: Retry after a timeout, status: doing, task: ATLAS-142 }\n');
  return env;
}
/** The roadmap that the task of the live session is a step of. */
export const ROADMAP = (ws) => path.join(ws, "content", "roadmaps", "payments-2027");

/** `count` short sessions of the owner's, half an hour apart, the newest one first. */
export function writeMany(root, count) {
  for (let i = 0; i < count; i++) writeClaude(root, claudeId(1000 + i), [`Session ${i + 1} of many about the ledger`], { ago: (i + 1) * 30 * MINUTE, minutes: 0 });
}
