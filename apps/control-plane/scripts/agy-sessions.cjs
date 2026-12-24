#!/usr/bin/env node
// Antigravity session transcript reader for the Dodd Sessions page (/sessions/antigravity).
//
// Reads $AGY_HOME/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl
// (default ~/.gemini/antigravity/brain/...), with the same flags and JSON output
// contract as claude-sessions.cjs and codex-sessions.cjs (scripts/sessions-shared.cjs).
//
// Read-only: never writes to $AGY_HOME or the workspace.

const fs = require("fs");
const path = require("path");
const os = require("os");
const {
  parseArgs,
  maskSecrets,
  newSearch,
  searchChunk,
  searchResult,
  clip,
  capTimeline,
  topWords,
  finishList,
} = require("./sessions-shared.cjs");

const MAX_CALLS = 400;

function cleanText(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

function truncate(s, max) {
  const t = String(s || "");
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function agyHome() {
  return process.env.AGY_HOME || process.env.ANTIGRAVITY_HOME || path.join(os.homedir(), ".gemini");
}

function brainDir() {
  return path.join(agyHome(), "antigravity", "brain");
}

function discoverTranscripts(root) {
  if (!fs.existsSync(root)) return [];
  const out = [];
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const sessionId = ent.name;
    const file = path.join(root, sessionId, ".system_generated", "logs", "transcript.jsonl");
    try {
      const st = fs.statSync(file);
      if (st.isFile() && st.size > 0) {
        out.push({ sessionId, file, mtimeMs: st.mtimeMs });
      }
    } catch {
      // no transcript in this brain folder
    }
  }
  return out;
}

/** Unwrap JSON-stringified arg values in Antigravity's transcript tool_calls. */
function parseToolArgs(rawArgs) {
  if (!rawArgs || typeof rawArgs !== "object") return {};
  const out = {};
  for (const [k, v] of Object.entries(rawArgs)) {
    if (typeof v === "string") {
      try {
        out[k] = JSON.parse(v);
      } catch {
        out[k] = v;
      }
    } else {
      out[k] = v;
    }
  }
  return out;
}

/** Extract the user's message from an Antigravity USER_INPUT step. */
function extractUserRequest(content) {
  const s = String(content || "");
  const m = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(s);
  if (m) return m[1].trim();
  return s
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, "")
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, "")
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, "")
    .trim();
}

/** A tool call's text in one short line. Masked first: what a cut or a joined line leaves of a secret, no mask knows. */
const inputLine = (text) => truncate(cleanText(maskSecrets(text)), 220);

/** Summarise one Antigravity tool call's arguments for the Tool calls tab, with its secrets masked. */
function summariseToolInput(name, args) {
  if (name === "run_command") return inputLine(args.CommandLine || args.command || "");
  if (name === "read_file" || name === "edit_file" || name === "write_file" || name === "multi_edit_file") {
    return inputLine(args.Path || args.file_path || "");
  }
  if (name === "grep_search" || name === "find_by_name") {
    return inputLine(`${args.Query || args.Pattern || ""} ${args.SearchPath || args.SearchDirectory || ""}`.trim());
  }
  if (name === "call_mcp_tool") {
    return inputLine(`${args.ServerName || ""}:${args.ToolName || ""} ${JSON.stringify(args.Arguments || {})}`);
  }
  if (name === "invoke_subagent") {
    return inputLine(`${args.TypeName || ""}: ${args.Role || ""}`);
  }
  const s = JSON.stringify(args);
  return s === "{}" ? "" : inputLine(s);
}

/** Try to read cwd from .dodd/presence/<sessionId>.json when DODD_HOME is set. */
function presenceCwd(sessionId) {
  const home = process.env.DODD_HOME;
  if (!home) return null;
  try {
    const rec = JSON.parse(fs.readFileSync(path.join(home, ".dodd", "presence", `${sessionId}.json`), "utf8"));
    if (rec && typeof rec.cwd === "string" && rec.cwd) return rec.cwd;
  } catch {
    // none
  }
  return null;
}

/** Infer a project directory from workspace references or tool paths. */
function inferCwdFromPath(candidate) {
  if (!candidate || typeof candidate !== "string") return null;
  const cleaned = candidate.replace(/^file:\/\/\/?/i, "").trim();
  if (!cleaned || /[\\/]\.gemini[\\/]antigravity[\\/]brain/i.test(cleaned)) return null;
  try {
    if (fs.existsSync(cleaned)) {
      const st = fs.statSync(cleaned);
      const dir = st.isDirectory() ? cleaned : path.dirname(cleaned);
      let cur = dir;
      while (cur) {
        if (
          fs.existsSync(path.join(cur, "dodd.config.yaml")) ||
          fs.existsSync(path.join(cur, ".git")) ||
          fs.existsSync(path.join(cur, "package.json"))
        ) {
          return cur;
        }
        const up = path.dirname(cur);
        if (up === cur) break;
        cur = up;
      }
      return dir;
    }
  } catch {
    // fall back to dirname if path looks like a file
  }
  return /\.[a-z0-9]{1,6}$/i.test(cleaned) ? path.dirname(cleaned) : cleaned;
}

function parseTranscript(entry, { detail = false, filterTerms = [] } = {}) {
  const { sessionId, file } = entry;
  let raw = "";
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }

  const search = filterTerms.length ? newSearch(filterTerms) : null;
  const lines = raw.split(/\r?\n/);
  let startTime = null;
  let endTime = null;
  let cwd = presenceCwd(sessionId);
  let label = "";
  let userMessageCount = 0;
  let turnCount = 0;
  let toolUseCount = 0;
  let errorCount = 0;
  let compactionCount = 0;
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const userMessages = [];
  const toolCalls = [];
  const toolMap = new Map();
  const timeline = [];
  let pendingCalls = [];

  for (const line of lines) {
    if (!line.trim()) continue;
    let step;
    try {
      step = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = typeof step.created_at === "string" ? step.created_at : null;
    if (ts) {
      if (!startTime) startTime = ts;
      endTime = ts;
    }

    if (typeof step.content === "string" && step.content.includes("<CONTEXT_SUMMARY>")) {
      compactionCount++;
      if (detail) timeline.push({ role: "compact", timestamp: ts });
    }

    if (step.type === "USER_INPUT") {
      const rawUser = extractUserRequest(step.content);
      if (!cwd) {
        const atMatch = /@\[([^\]]+)\]/.exec(rawUser);
        if (atMatch) cwd = inferCwdFromPath(atMatch[1]);
      }
      if (!rawUser) continue;
      userMessageCount++;
      turnCount++;
      const needMasked = !label || detail || Boolean(search);
      const text = needMasked ? maskSecrets(rawUser) : rawUser;
      if (!label) label = truncate(cleanText(text), 120);
      if (search) searchChunk(search, "you", text);
      if (detail) {
        userMessages.push({ timestamp: ts, content: truncate(text, 2000) });
        const clipped = clip(text);
        timeline.push({
          role: "user",
          timestamp: ts,
          text: clipped.text,
          truncated: clipped.truncated || Array.isArray(step.truncated_fields),
        });
      }
      continue;
    }

    if (step.type === "PLANNER_RESPONSE") {
      pendingCalls = [];
      tokens.input += Number(step.input_tokens || 0);
      tokens.output += Number(step.output_tokens || 0);
      tokens.cacheRead += Number(step.cache_read_tokens || 0);

      const rawReply = String(step.content || "").trim();
      const replyText = rawReply && (detail || search) ? maskSecrets(rawReply) : "";
      if (replyText && search) searchChunk(search, "antigravity", replyText);

      const parts = [];
      if (replyText && detail) {
        const clipped = clip(replyText);
        parts.push({
          type: "text",
          text: clipped.text,
          truncated: clipped.truncated || (Array.isArray(step.truncated_fields) && step.truncated_fields.includes("content")),
        });
      }

      const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
      if (calls.length > 0) {
        const callCounts = {};
        for (let i = 0; i < calls.length; i++) {
          const tc = calls[i];
          const rawName = String(tc?.name || "unknown").replace(/^default_api:/, "");
          const args = parseToolArgs(tc?.args);
          if (!cwd) {
            const p = args.Path || args.file_path || args.SearchPath || args.SearchDirectory;
            if (p) cwd = inferCwdFromPath(p);
            else if (args.CommandLine) {
              const gitC = /git\s+-C\s+(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(String(args.CommandLine));
              if (gitC) cwd = inferCwdFromPath(gitC[1] || gitC[2] || gitC[3]);
            }
          }
          const inputSummary = detail || search ? summariseToolInput(rawName, args) : "";
          if (search && inputSummary) searchChunk(search, "tool input", `${rawName} ${inputSummary}`);

          toolUseCount++;
          callCounts[rawName] = (callCounts[rawName] || 0) + 1;
          if (!toolMap.has(rawName)) toolMap.set(rawName, { name: rawName, count: 0, errors: 0, blocked: 0 });
          const summaryEntry = toolMap.get(rawName);
          summaryEntry.count++;

          const callObj = {
            id: `${step.step_index || toolUseCount}-${i}`,
            name: rawName,
            input: inputSummary,
            timestamp: ts,
            error: false,
            blocked: false,
            _summary: summaryEntry,
          };
          pendingCalls.push(callObj);
          if (detail && toolCalls.length < MAX_CALLS) {
            toolCalls.push(callObj);
          }
        }
        if (detail) {
          parts.push({ type: "tools", calls: callCounts });
        }
      }

      if (detail && parts.length > 0) {
        timeline.push({ role: "assistant", timestamp: ts, parts });
      }
      continue;
    }

    if (step.type === "GENERIC") {
      const outText = String(step.content || "");
      if (search && outText) searchChunk(search, "tool output", maskSecrets(outText));
      const isErr =
        step.status === "ERROR" ||
        /^Encountered error in tool execution:/m.test(outText) ||
        /Command exited with code [1-9]/m.test(outText);
      const target = pendingCalls.shift() || null;
      if (isErr) {
        errorCount++;
        if (target) {
          target.error = true;
          target._summary.errors++;
          if (detail) {
            target.result = truncate(cleanText(maskSecrets(outText)), 400);
            if (!toolCalls.includes(target)) toolCalls.push(target);
          }
        }
      }
    }
  }

  // Hide empty sessions where the user typed nothing.
  if (userMessageCount === 0) return null;

  const mtime = endTime || startTime || new Date(entry.mtimeMs).toISOString();
  const cwdExists = cwd ? fs.existsSync(cwd) : undefined;

  if (!detail) {
    const row = {
      sessionId,
      label: label || "(no label)",
      cwd: cwd || undefined,
      cwdExists,
      mtime,
      startTime,
      endTime,
    };
    if (search) {
      const sr = searchResult(search);
      if (!sr) return null;
      row.search = sr;
    }
    return row;
  }

  for (const c of toolCalls) delete c._summary;
  const toolSummary = [...toolMap.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  tokens.total = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;

  return {
    sessionId,
    label: label || "(no label)",
    cwd: cwd || undefined,
    cwdExists,
    mtime,
    startTime,
    endTime,
    userMessageCount,
    turnCount,
    toolUseCount,
    errorCount,
    compactionCount: compactionCount || undefined,
    tokens,
    topics: topWords(userMessages.map((m) => m.content)),
    userMessages,
    toolCalls,
    toolSummary,
    messages: capTimeline(timeline),
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const root = brainDir();
  if (!fs.existsSync(root)) {
    console.error(`Antigravity brain folder not found: ${root}`);
    process.exit(1);
  }
  const entries = discoverTranscripts(root);

  if (opts.detailId) {
    const found = entries.find((e) => e.sessionId === opts.detailId || e.sessionId.startsWith(opts.detailId));
    if (!found) {
      console.error(`Session not found: ${opts.detailId}`);
      process.exit(2);
    }
    const detail = parseTranscript(found, { detail: true });
    if (!detail) {
      console.error(`Session is empty: ${opts.detailId}`);
      process.exit(2);
    }
    console.log(JSON.stringify(detail));
    return;
  }

  const deep = opts.filterTerms.length > 0;
  const rows = [];
  for (const entry of entries) {
    const row = parseTranscript(entry, { detail: false, filterTerms: opts.filterTerms });
    if (row) rows.push(row);
  }

  console.log(JSON.stringify(finishList(rows, opts, deep)));
}

main();
