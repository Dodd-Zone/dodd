// The pre-compaction checkpoint (T-0118): a short, local record of what a session had
// decided, changed and left open, saved around a context compaction so it survives
// the compaction's own summary. Written to <workspace>/.dodd/sessions/<session>/checkpoint.md
// (session-home.mjs checkpointFile): machine state, never committed (owner decision Q9).
// The summary skill reads it before writing summary.md and folds in what still matters.
//
// Each entry holds the harness's compaction summary when there is one (Claude Code's
// PostCompact gives it as `compact_summary`; Codex and Antigravity do not), redacted,
// plus facts read mechanically from the transcript tail and the presence record: files
// edited, task ids, PR URLs, branch, worktree. The newest entry comes first; at most
// CHECKPOINT_ENTRIES entries and CHECKPOINT_MAX bytes are kept. Plain ESM, no heavy
// imports (hooks load it); writeCheckpoint never throws.

import fs from "node:fs";
import path from "node:path";
import { stateDirOf } from "./names.mjs";
import { readJson } from "./small.mjs";
import { redactSecrets } from "./secrets.mjs";
import { replaceEmails } from "../../core-lib/src/linear-text.mjs";
import { checkpointFile, resolveSessionHome, taskFile, taskListing, taskNames } from "./session-home.mjs";
import { writeFileAtomic } from "../../core-lib/src/fs-atomic.mjs";

export const CHECKPOINT_MAX = 12 * 1024;
export const CHECKPOINT_SUMMARY_MAX = 8000;
export const CHECKPOINT_ENTRIES = 3;
const TAIL_BYTES = 2 * 1024 * 1024;

/** What PreCompact prints: Claude Code uses a PreCompact hook's stdout as instructions for the
 *  compaction summary. Fixed text, no I/O before it. */
export const CHECKPOINT_INSTRUCTION = [
  "When summarizing this conversation for compaction, keep these as explicit sections, with exact values:",
  "- Decisions made and why (one line each).",
  "- Files, branches and PRs changed or opened (paths, repo#number, URLs).",
  "- Open items: what is unfinished, blocked, or promised to the user.",
  "- Ids: task ids (T-NNNN), PR numbers, branch and worktree names, session ids.",
  "- The user's latest instruction, in their words.",
  "Never copy secrets, tokens or credential values into the summary.",
].join("\n");

/** Secrets and email addresses out of a text bound for the checkpoint. The ids of commits and threads stay: the next session needs them. */
export function redactForCheckpoint(text) {
  return replaceEmails(redactSecrets(String(text ?? ""), { ids: true }), (m) => (/@(example\.(com|org|net)|users\.noreply\.github\.com|anthropic\.com)$/i.test(m) ? m : "[redacted:email]"));
}

/** The last `bytes` of a file as text (from a line start), or "". */
function tail(file, bytes = TAIL_BYTES) {
  let fd;
  try {
    const size = fs.statSync(file).size;
    const from = Math.max(0, size - bytes);
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(size - from);
    const text = buf.toString("utf8", 0, fs.readSync(fd, buf, 0, buf.length, from));
    return from ? text.slice(text.indexOf("\n") + 1) : text;
  } catch {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Files edited, task ids and PR URLs from a transcript's tail: Claude Code's tool_use
 *  blocks, Antigravity's tool_calls ({ name, args }; its file tools take args.Path), or
 *  Codex's response_item calls (files from apply_patch's "*** Update/Add File:" lines). */
export function transcriptTouches(transcriptPath) {
  const files = [];
  const tasks = new Set();
  const prs = new Set();
  const touch = (fp) => {
    const i = files.indexOf(fp);
    if (i >= 0) files.splice(i, 1);
    files.push(fp);
  };
  for (const line of tail(transcriptPath).split("\n")) {
    if (!line.includes('"tool_use"') && !line.includes('"tool_calls"') && !line.includes('"response_item"')) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    const p = e?.type === "response_item" ? e.payload : null;
    const calls = [
      ...(Array.isArray(e?.message?.content) ? e.message.content.filter((c) => c?.type === "tool_use").map((c) => ({ name: c.name, input: c.input })) : []),
      ...(Array.isArray(e?.tool_calls) ? e.tool_calls.map((c) => ({ name: c?.name, input: c?.args })) : []),
      ...(p && /^(function_call|custom_tool_call)$/.test(String(p.type)) ? [{ name: p.name, input: p.input ?? p.arguments ?? {} }] : []),
    ];
    for (const c of calls) {
      const fp = c.input?.file_path ?? c.input?.notebook_path ?? c.input?.Path;
      if (typeof fp === "string" && fp && /^(Edit|Write|MultiEdit|NotebookEdit|edit_file|multi_edit_file|write_file)$/.test(String(c.name))) touch(fp);
      const text = typeof c.input === "string" ? c.input : JSON.stringify(c.input ?? {});
      for (const m of text.matchAll(/\*\*\* (?:Update|Add) File: ([^\r\n"\\]+)/g)) touch(m[1].trim());
      for (const m of text.matchAll(/\bT-\d{4,}\b/g)) tasks.add(m[0]);
      for (const m of text.matchAll(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g)) prs.add(m[0]);
    }
  }
  return { files: files.slice(-30), tasks: [...tasks], prs: [...prs].slice(-10) };
}

/** The summary of a Codex rollout's latest compaction (its `compacted` record's message),
 *  or null. Codex's PostCompact hook input carries no summary; the rollout does. */
export function latestCompactionSummary(transcriptPath) {
  const lines = tail(transcriptPath).split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"compacted"')) continue;
    try {
      const e = JSON.parse(lines[i]);
      if (e?.type === "compacted" && typeof e.payload?.message === "string" && e.payload.message.trim()) return e.payload.message;
    } catch {
      /* not a record */
    }
  }
  return null;
}

/** Split an existing checkpoint into its entries (each starts with "## Compaction"). */
function entriesOf(text) {
  const body = String(text ?? "").replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  return body.split(/^(?=## Compaction )/m).map((s) => s.trim()).filter((s) => s.startsWith("## Compaction"));
}

/**
 * Write (or extend) the session's checkpoint. Returns { file, entries, bytes } or null on
 * any error. `summary` is the harness's compaction summary, or null.
 */
export function writeCheckpoint(ws, { sessionId, harness = "claude-code", trigger = null, summary = null, transcriptPath = null, event = "compaction", now = new Date() }) {
  try {
    if (!ws || !/^[A-Za-z0-9_-]{8,80}$/.test(String(sessionId ?? ""))) return null;
    const file = checkpointFile(ws, sessionId);
    const prev = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    const old = entriesOf(prev);
    const count = Number(/^compactions:\s*(\d+)/m.exec(prev)?.[1] ?? 0) + 1;
    const presence = readJson(path.join(stateDirOf(ws), "presence", `${sessionId}.json`)) ?? {};
    const touches = transcriptPath ? transcriptTouches(transcriptPath) : { files: [], tasks: [], prs: [] };
    // A number from the tool calls is only a guess: taken when nothing links the session and it is the only one that names
    // a task. Once taken it stays while its task is there, or a later number would move the session's home.
    const content = path.join(ws, "content");
    const id = (text) => /^T-\d{4,}$/.exec(String(text ?? "").trim().toUpperCase())?.[0];
    const before = /^task: (.*)$/m.exec(/^---\n[\s\S]*?\n---/.exec(prev.replace(/\r\n/g, "\n"))?.[0] ?? "")?.[1];
    const tasks = taskNames(content);
    const earlier = () => (id(before) && taskFile(content, id(before), tasks) ? id(before) : null);
    const only = () => {
      const [guess, ...more] = touches.tasks.filter((t) => taskFile(content, t, tasks));
      return more.length ? null : guess;
    };
    const task = id(presence.task) ?? taskListing(content, sessionId, tasks) ?? earlier() ?? only();
    let home = null;
    try {
      home = resolveSessionHome(ws, { sessionId, task, tasks });
    } catch {
      home = null;
    }
    const at = now.toISOString();
    const lines = [`## Compaction ${count} (${[trigger, event !== "compaction" ? event : null].filter(Boolean).join(", ") || "unknown"}, ${at.slice(0, 16).replace("T", " ")} UTC)`, ""];
    const head = lines.length;
    lines.push("### Touched");
    if (touches.files.length) lines.push(`- files: ${touches.files.map((f) => redactForCheckpoint(f)).join(", ")}`);
    const ids = [
      touches.tasks.length ? `tasks: ${touches.tasks.slice(-10).join(", ")}` : null,
      touches.prs.length ? `PRs: ${touches.prs.join(", ")}` : null,
      presence.branch ? `branch: ${presence.branch}` : null,
      presence.worktree ? `worktree: ${presence.worktree}` : null,
    ].filter(Boolean);
    if (ids.length) lines.push(`- ${ids.join(" · ")}`);
    if (!touches.files.length && !ids.length) lines.push("- nothing recorded");
    const fm = [
      "---",
      "type: session-checkpoint",
      `session_id: ${sessionId}`,
      `harness: ${harness}`,
      presence.app_id ? `app_session: ${presence.app_id}` : null,
      task ? `task: ${task}` : null,
      home ? `home: ${home.folder ? `content/${home.folder.rel}` : `content/${home.sessions}`}` : null,
      `updated: ${at}`,
      `compactions: ${count}`,
      "---",
      "",
      "Local checkpoint (never committed). When you log this session, fold what still matters into summary.md.",
      "",
    ]
      .filter((l) => l !== null)
      .join("\n");
    let s = "(No compaction summary from this harness: only the facts below.)";
    if (summary && String(summary).trim()) {
      s = redactForCheckpoint(String(summary).trim());
      // Also in bytes, as the file's own limit: in many scripts a letter takes two or three, and the facts below would be
      // cut off. The summary may use all the room that the facts leave.
      const room = Math.max(CHECKPOINT_SUMMARY_MAX, CHECKPOINT_MAX - Buffer.byteLength(`${fm}${lines.join("\n")}\n\n\n`, "utf8"));
      const bytes = Buffer.from(s.slice(0, CHECKPOINT_SUMMARY_MAX), "utf8");
      if (s.length > CHECKPOINT_SUMMARY_MAX || bytes.length > room) s = `${bytes.subarray(0, room - 3).toString("utf8").replace(/\uFFFD+$/, "")}…`;
    }
    lines.splice(head, 0, s, "");
    const entry = lines.join("\n");
    // Newest first; drop the oldest entries until the file fits.
    let kept = [entry, ...old].slice(0, CHECKPOINT_ENTRIES);
    let text = `${fm}${kept.join("\n\n")}\n`;
    while (Buffer.byteLength(text, "utf8") > CHECKPOINT_MAX && kept.length > 1) {
      kept = kept.slice(0, -1);
      text = `${fm}${kept.join("\n\n")}\n`;
    }
    if (Buffer.byteLength(text, "utf8") > CHECKPOINT_MAX) text = `${Buffer.from(text, "utf8").subarray(0, CHECKPOINT_MAX - 2).toString("utf8").replace(/�*$/, "")}…\n`;
    writeFileAtomic(file, text);
    return { file, entries: kept.length, bytes: Buffer.byteLength(text, "utf8") };
  } catch {
    return null;
  }
}
