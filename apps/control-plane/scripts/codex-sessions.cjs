#!/usr/bin/env node
// Walks Codex's session transcripts and emits session metadata as JSON, in the
// same shapes as claude-sessions.cjs, so the dashboard's Sessions page shows
// them on a Codex tab. Read-only: nothing under the Codex folder is written.
//
// Where Codex keeps them: $CODEX_HOME (default ~/.codex) / sessions /
// YYYY/MM/DD / rollout-<time>-<id>.jsonl, one JSON record per line:
//   session_meta     (first line) id, cwd, originator, source, cli_version
//   turn_context     the model and the working folder of a turn
//   response_item    message (user / assistant / developer), function_call,
//                    custom_tool_call, web_search_call and their outputs
//   event_msg        token_count (running totals), turn_aborted, task_complete
//   compacted        a context compaction
// session_index.jsonl beside sessions/ holds the thread names Codex shows.
//
// Codex adds context to the user's turn as user messages of its own
// (<environment_context>, AGENTS.md instructions, IDE context). Those are not
// what the person typed, so they are left out of labels, the timeline and the
// "you" search; an IDE request keeps only its "My request for Codex" part, and
// a task Claude Code handed over (<task>...</task>) keeps the task.
//
// Modes and flags: the same as claude-sessions.cjs (--filter, --detail,
// --project, --since, --all, --by, --limit, --concurrency). A thread T3 Code
// started as a child also says so in session_meta (thread_source: "subagent").
// --tree is the same as there, too. A subagent's file can start with a copy of
// its parent's history (up to subagent_history_start_ordinal); --tree leaves it out.

const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  parseArgs, maskSecrets, newSearch, searchChunk, searchResult, spokenPart, cut, capTimeline, intoRun, topWords, processInChunks, linesOf, readHead, linesAfter, readTail, newestOf, unreadable, treeRow, finishList,
  startedBy, wantedBy, withoutT3Note, titleOf, ranIn,
} = require('./sessions-shared.cjs');
const { messageText, codexTyped } = require('./sessions-said.cjs');

const CODEX_HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const SESSIONS_DIR = path.join(CODEX_HOME, 'sessions');
const INDEX_FILE = path.join(CODEX_HOME, 'session_index.jsonl');
// The first line carries Codex's base instructions (20 to 50 KB), so the fast
// read looks further than the Claude reader's 64 KB.
const FAST_READ_BYTES = 262144;
const MAX_TOOL_CALLS = 400;

const opts = parseArgs(process.argv.slice(2));
const { filterTerms, detailId } = opts;

function listSessionFiles(blocked = () => {}) {
  const files = [];
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { blocked(); return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < 4) walk(p, depth + 1);
      else if (e.isFile() && e.name.startsWith('rollout-') && e.name.endsWith('.jsonl')) files.push(p);
    }
  };
  if (!fs.existsSync(SESSIONS_DIR)) {
    process.stderr.write(`Cannot read ${SESSIONS_DIR}: no such folder\n`);
    process.exit(1);
  }
  walk(SESSIONS_DIR, 0);
  return files;
}

/** id -> thread name; a later line for the same id wins (a rename). */
function readIndex() {
  const names = new Map();
  let text;
  try { text = fs.readFileSync(INDEX_FILE, 'utf8'); } catch { return names; }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (o.id && typeof o.thread_name === 'string' && o.thread_name.trim()) names.set(o.id, o.thread_name.trim());
    } catch { /* a torn line */ }
  }
  return names;
}

function isGenuine(text) {
  return !!text && text.trim().length >= 4;
}

function pickLabel(threadName, typed) {
  // A thread Claude Code handed over is named "Codex Companion Task: <task>...".
  const name = threadName ? withoutT3Note(threadName.replace(/<\/?[\w-]+>/g, ' ').replace(/\s+/g, ' ').trim()) : '';
  if (name) return titleOf(name);
  typed = typed.map(withoutT3Note).filter(Boolean);
  const good = typed.filter(isGenuine).slice(0, 5).filter((t) => t.length >= 30 && /\s/.test(t.trim()));
  if (good.length) return titleOf(good.sort((a, b) => b.length - a.length)[0].replace(/\s+/g, ' '));
  if (typed.length) return titleOf(typed[0].replace(/\s+/g, ' '));
  return '(empty session)';
}

/** id, cwd, start, how it was started, and whether it is a subagent thread. */
function metaFields(payload) {
  const source = payload.source;
  const subagent = !!(source && typeof source === 'object' && source.subagent);
  return {
    sessionId: payload.id || payload.session_id || null,
    cwd: payload.cwd || null,
    startTime: payload.timestamp || null,
    // "codex-tui", "codex_vscode", "Codex Desktop", or "Claude Code" when
    // Claude handed the task over (the codex plugin).
    originator: typeof payload.originator === 'string' ? payload.originator : null,
    subagent,
    parent: payload.parent_thread_id || (subagent && source.subagent.thread_spawn?.parent_thread_id) || null,
    // Codex's own check of a command, not work anybody asked for.
    guardian: payload.thread_source === 'guardian_review',
    ownFrom: Number(payload.subagent_history_start_ordinal) || 0,
    // null: only the first message tells.
    startedBy: subagent || payload.thread_source === 'subagent' ? 'agent' : null,
    agentNickname: subagent ? (payload.agent_nickname || source.subagent.thread_spawn?.agent_nickname || null) : null,
  };
}

/** The timestamp of the last record, from the file's last 64 KB. A file's
 *  mtime is not enough: moving a workspace rewrites every transcript's
 *  folder (move-workspace.mjs), which made months-old sessions look new. */
function lastTimestamp(filePath, size) {
  const bytes = Math.min(size, 65536);
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(bytes);
    fs.readSync(fd, buf, 0, bytes, size - bytes);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const m = /^\{"timestamp":"([^"]+)"/.exec(lines[i]) || /"timestamp":"(\d{4}-\d\d-\d\dT[^"]+)"/.exec(lines[i]);
      if (m && !Number.isNaN(Date.parse(m[1]))) return new Date(m[1]).toISOString();
    }
  } catch {
    /* unreadable: fall back to the mtime */
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
  return null;
}

/** A record that --tree leaves out: copied from the parent's history. */
const copied = (obj, meta) => opts.tree && !!meta && typeof obj.ordinal === 'number' && obj.ordinal < meta.ownFrom;

/** The title of a subagent: its thread's name or its task, otherwise the name Codex gave it. */
const subagentLabel = (meta, label) => (label === '(empty session)' && meta.agentNickname) || label;

function rowBase(meta, filePath, stat, extra) {
  return {
    sessionId: meta.sessionId,
    cwd: meta.cwd || path.dirname(filePath),
    // codex resume runs from the session's folder; a removed worktree cannot be resumed there.
    cwdExists: !!meta.cwd && fs.existsSync(meta.cwd),
    originator: meta.originator,
    startedBy: meta.startedBy || 'me',
    ranIn: ranIn(meta.originator),
    subagent: meta.subagent || undefined,
    agentNickname: meta.agentNickname || undefined,
    startTime: meta.startTime,
    // The last activity (sorting, --since, the age shown): see lastTimestamp.
    mtime: (extra && extra.endTime) || lastTimestamp(filePath, stat.size) || stat.mtime.toISOString(),
    sizeBytes: stat.size,
    ...extra,
  };
}

function readSessionFast(filePath, names) {
  let stat;
  try { stat = fs.statSync(filePath); } catch { return null; }
  const lines = readHead(filePath, FAST_READ_BYTES);
  if (!lines) return null;

  let meta = null, model = null, first = null, answered = false;
  const typed = [];
  const take = (line) => {
    if (!line.trim()) return;
    let obj;
    try { obj = JSON.parse(line); } catch { return; }
    const p = obj.payload || {};
    if (copied(obj, meta)) return;
    if (obj.type === 'session_meta' && !meta) meta = metaFields(p);
    else if (obj.type === 'turn_context' && !model && p.model) model = p.model;
    else if (obj.type === 'response_item' && p.type === 'message' && p.role === 'user') {
      const text = messageText(p.content);
      const t = codexTyped(text);
      if (t && !typed.length) first = text.trim();
      if (t) typed.push(t);
    } else if (obj.type === 'response_item' && (p.role === 'assistant' || /^reasoning$|_call$/.test(p.type))) answered = true;
  };
  lines.forEach(take);
  if (!meta || !meta.sessionId) return null;
  // The first message can be longer than the fast read (a picture stands in it as text). Read on to it, and
  // no further: once Codex answered, nothing is missing.
  if (!typed.length && !answered && !meta.subagent && stat.size >= FAST_READ_BYTES) {
    try {
      for (const line of linesAfter(filePath, lines.length)) {
        take(line);
        if (typed.length || answered) break;
      }
    } catch { /* gone in the meantime */ }
  }
  if (!meta.startedBy) meta.startedBy = startedBy(first);

  const threadName = names.get(meta.sessionId) || null;
  const wholeFile = stat.size <= FAST_READ_BYTES;
  return rowBase(meta, filePath, stat, {
    ...(opts.tree ? { meta } : {}),
    model,
    label: pickLabel(threadName, typed),
    job: null,
    // A subagent thread belongs to its parent; an empty one is noise. A long
    // file whose first message lies past the fast read is not empty. --tree leaves out only a file in which nobody said anything.
    isJunk: meta.subagent || (!threadName && wholeFile && !(opts.tree ? typed.length || answered : typed.some(isGenuine))),
  });
}

const hasBytes = (file) => { try { return fs.statSync(file).size > 0; } catch { return false; } };

/** Every session with the subagents it started, also those a subagent started: one level, as the list shows them. */
function readTree(names) {
  let blocked = 0, broken = 0;
  const found = new Map();
  for (const file of listSessionFiles(() => { blocked++; })) {
    const row = readSessionFast(file, names);
    if (row) {
      const other = found.get(row.sessionId);
      if (!other || newestOf([other.file, file]) === file) found.set(row.sessionId, { row, file });
    } else if (unreadable(file)) blocked++;
    else if (hasBytes(file)) broken++;
  }
  const rootOf = (id) => {
    const seen = new Set();
    for (let at = found.get(id); at && !seen.has(at); at = found.get(at.row.meta.parent)) {
      seen.add(at);
      if (!at.row.meta.parent) return at.row.sessionId;
    }
    return null;
  };
  const children = new Map();
  for (const [id, { row, file }] of found) {
    const root = row.meta.parent && !row.meta.guardian ? rootOf(id) : null;
    if (!root) continue;
    try {
      const stat = fs.statSync(file);
      // The last turn: ended, with an error or without one. Aborted or still at work says nothing.
      const end = readTail(file, stat.size).find((o) => o.type === 'event_msg' && o.payload && /^(?:task_started|task_complete|turn_aborted)$/.test(o.payload.type));
      const outcome = end && end.payload.type === 'task_complete' ? (end.payload.error ? 'failed' : 'done') : null;
      const child = { id, title: subagentLabel(row.meta, row.label), startedAt: row.startTime, lastAt: row.mtime, outcome, file, bytes: stat.size, mtimeMs: stat.mtimeMs };
      children.set(root, [...(children.get(root) || []), child]);
    } catch { /* gone in the meantime */ }
  }
  const rows = [];
  for (const [id, { row, file }] of found) {
    const own = children.get(id) || [];
    // A subagent stands only below its parent; without one it is not listed.
    if (row.subagent || row.meta.parent || (row.isJunk && !own.length)) continue;
    try { rows.push(treeRow(row, id, file, own)); } catch { /* gone in the meantime */ }
  }
  return { rows, unreadable: blocked, broken };
}

/** Name of a tool call, with an MCP namespace joined the way Claude names MCP tools. */
function toolName(p) {
  if (p.type === 'web_search_call') return 'web_search';
  const name = String(p.name || p.type || 'tool').replace(/^_+/, '');
  return p.namespace ? `${p.namespace}__${name}` : name;
}

/** One line describing what a tool call was asked to do. */
function toolInput(p) {
  let pick = '';
  if (p.type === 'web_search_call') {
    const a = p.action || {};
    pick = a.query || (Array.isArray(a.queries) ? a.queries.join(' | ') : '') || a.url || '';
  } else if (typeof p.input === 'string') {
    pick = p.input;
  } else if (typeof p.arguments === 'string') {
    try {
      const a = JSON.parse(p.arguments);
      pick = a.command || a.cmd || a.path || a.query || a.expr || a.url || Object.values(a).find((v) => typeof v === 'string') || p.arguments;
      if (Array.isArray(pick)) pick = pick.join(' ');
    } catch {
      pick = p.arguments;
    }
  }
  // Masked before its lines become one: a value behind some names goes on to the end of its line.
  return maskSecrets(String(pick)).replace(/\s+/g, ' ').trim().slice(0, 1200);
}

function outputText(output) {
  if (typeof output === 'string') return output;
  if (Array.isArray(output)) return output.filter((o) => o && typeof o.text === 'string').map((o) => o.text).join('\n');
  if (output && typeof output === 'object') return JSON.stringify(output);
  return '';
}

/** What Codex says at the beginning of a call that it did not run or that somebody stopped, or whose patch did not fit: such an answer has no exit code. */
const NOT_DONE = /^\s*(?:Script failed\b|apply_patch verification failed|failed to parse function arguments|unsupported call\b|aborted (?:before dispatch|by user)|exec_command failed\b|(?:patch|exec(?:_command| command)?) rejected\b)/i;
/** Not run because a rule or a person refused it. */
const REFUSED = /\brejected(?:: blocked by| by user|: writing outside)|Rejected\([^)]{0,40}approval/i;

/** Whether a call that was not carried out was refused. What a script's commands wrote stands before its error and can quote anything. */
function refused(text) {
  if (!NOT_DONE.test(text)) return false;
  const said = /^\s*Script failed\b/i.test(text) ? text.slice(text.lastIndexOf('\nScript error:') >>> 0) : text;
  return REFUSED.test(said.slice(0, 4000));
}

/** A command that ended with a non-zero exit code, or a call that was not carried out. */
function failed(text) {
  if (NOT_DONE.test(text)) return true;
  const m = /Exit code:\s*(-?\d+)/.exec(text.slice(0, 600)) || /"exit_code"\s*:\s*(-?\d+)/.exec(text.slice(0, 600));
  return !!m && m[1] !== '0';
}

async function readSessionDeep(filePath, names, { timeline = false, terms = null, by = null } = {}) {
  const search = terms && terms.length ? newSearch(terms) : null;
  let stat;
  try { stat = fs.statSync(filePath); } catch { return null; }

  let meta = null, model = null, endTime = null;
  let totalLines = 0, userMessageCount = 0, assistantMessageCount = 0, compactionCount = 0, toolUseCount = 0, errorCount = 0;
  let usage = null;
  const typed = [];
  const userMessages = [];
  const toolCalls = [];
  const callIndex = new Map();
  const late = new Set();
  const byName = new Map();
  const messages = [];
  let turn = null;

  const closeTurn = () => {
    if (turn && turn.parts.length) messages.push(turn);
    turn = null;
  };
  const openTurn = (timestamp) => {
    if (!turn) turn = { role: 'assistant', timestamp, parts: [] };
    return turn;
  };

  for await (const line of linesOf(filePath)) {
    if (!line.trim()) continue;
    totalLines++;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    const p = obj.payload || {};
    const ts = obj.timestamp || null;
    if (ts) endTime = ts;

    if (obj.type === 'session_meta') {
      if (!meta) {
        meta = metaFields(p);
        // The search leaves a session it is not asked about here or at its first message, not at the end of the file.
        if (meta.startedBy && !wantedBy(meta.startedBy, by)) return null;
      }
      continue;
    }
    if (copied(obj, meta)) continue;
    if (obj.type === 'turn_context') {
      if (p.model) model = p.model;
      continue;
    }
    if (obj.type === 'compacted') {
      compactionCount++;
      if (timeline) { closeTurn(); messages.push({ role: 'compact', timestamp: ts }); }
      continue;
    }
    if (obj.type === 'event_msg') {
      if (p.type === 'token_count' && p.info && p.info.total_token_usage) usage = p.info.total_token_usage;
      else if (p.type === 'turn_aborted' && timeline) { closeTurn(); messages.push({ role: 'event', kind: 'interrupted', timestamp: ts }); }
      continue;
    }
    if (obj.type !== 'response_item') continue;

    if (p.type === 'message') {
      const text = messageText(p.content);
      if (p.role === 'user') {
        const t = codexTyped(text);
        if (t && meta && !meta.startedBy) {
          meta.startedBy = startedBy(text.trim());
          if (!wantedBy(meta.startedBy, by)) return null;
        }
        if (search && t) searchChunk(search, 'you', t);
        if (!t) {
          const note = /^<subagent_notification>([\s\S]*?)(?:<\/subagent_notification>|$)/i.exec(text.trim());
          if (note && timeline) {
            closeTurn();
            messages.push({ role: 'event', kind: 'task', timestamp: ts, taskType: 'subagent', summary: maskSecrets(note[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 400) });
          }
          continue;
        }
        userMessageCount++;
        typed.push(t);
        // Masked before its lines become one. Only --detail shows it.
        const shown = timeline ? maskSecrets(t) : t;
        userMessages.push({ timestamp: ts, content: shown.replace(/\s+/g, ' ').trim(), isMeta: false });
        if (timeline) { closeTurn(); messages.push({ role: 'user', timestamp: ts, ...cut(shown) }); }
      } else if (p.role === 'assistant') {
        assistantMessageCount++;
        if (search) searchChunk(search, 'codex', text);
        if (timeline && text.trim()) openTurn(ts).parts.push({ type: 'text', ...(opts.tree ? { timestamp: ts } : {}), ...spokenPart(text) });
      }
      continue;
    }

    if (p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'web_search_call' || p.type === 'tool_search_call') {
      toolUseCount++;
      const name = toolName(p);
      const input = toolInput(p);
      if (search) searchChunk(search, 'tool input', input);
      const t = byName.get(name) || { name, count: 0, errors: 0, blocked: 0 };
      t.count++;
      byName.set(name, t);
      const call = { id: p.call_id || p.id || `call-${toolUseCount}`, name, input, timestamp: ts, error: false, blocked: false };
      if (toolCalls.length < MAX_TOOL_CALLS) toolCalls.push(call);
      // Past the cap, a call is kept only if it fails (see the output below).
      else late.add(call);
      if (p.call_id) callIndex.set(p.call_id, call);
      if (timeline) {
        const tr = openTurn(ts);
        const last = tr.parts[tr.parts.length - 1];
        const run = last && last.type === 'tools' ? last : (tr.parts.push({ type: 'tools', calls: {} }), tr.parts[tr.parts.length - 1]);
        run.calls[name] = (run.calls[name] || 0) + 1;
        if (opts.tree) intoRun(run, call);
      }
      continue;
    }

    if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output' || p.type === 'tool_search_output') {
      const text = outputText(p.output);
      if (search) searchChunk(search, 'tool output', text);
      const call = callIndex.get(p.call_id);
      if (call && failed(text)) {
        errorCount++;
        call.error = true;
        call.blocked = refused(text);
        call.result = maskSecrets(text).replace(/\s+/g, ' ').trim().slice(0, 1200);
        const t = byName.get(call.name);
        if (t) t.errors++;
        if (late.has(call)) toolCalls.push(call);
      }
      callIndex.delete(p.call_id);
    }
  }
  closeTurn();
  if (!meta || !meta.sessionId) return null;

  const threadName = names.get(meta.sessionId) || null;
  const input = usage ? (usage.input_tokens || 0) : 0;
  const cached = usage ? (usage.cached_input_tokens || 0) : 0;
  const output = usage ? (usage.output_tokens || 0) : 0;
  const toolSummary = [...byName.values()].sort((a, b) => b.count - a.count);

  return rowBase(meta, filePath, stat, {
    ...(opts.tree ? { parent: meta.parent } : {}),
    job: null,
    endTime,
    totalLines,
    userMessageCount, assistantMessageCount, turnCount: userMessageCount,
    toolUseCount, errorCount, compactionCount,
    toolCalls, toolSummary,
    model,
    // Codex reports input with the cached part included.
    tokens: usage
      ? { input: Math.max(0, input - cached), output, cacheRead: cached, total: usage.total_tokens || input + output }
      : { input: 0, output: 0, cacheRead: 0, total: 0 },
    label: opts.tree ? subagentLabel(meta, pickLabel(threadName, typed)) : pickLabel(threadName, typed),
    isJunk: meta.subagent || (!threadName && !typed.some(isGenuine)),
    userMessages,
    ...(timeline ? { messages: capTimeline(messages) } : {}),
    ...(search ? { search: searchResult(search) } : {}),
  });
}

(async () => {
  const names = readIndex();
  if (opts.tree && !detailId) {
    process.stdout.write(JSON.stringify(readTree(names)) + '\n');
    return;
  }
  const files = listSessionFiles();

  if (detailId) {
    const copies = files.filter((f) => path.basename(f, '.jsonl').endsWith(`-${detailId}`));
    const match = opts.tree ? newestOf(copies) : copies[0];
    if (!match) {
      process.stderr.write(`Session ${detailId} not found under ${SESSIONS_DIR}\n`);
      process.exit(2);
    }
    const detail = await readSessionDeep(match, names, { timeline: true });
    if (!detail) {
      process.stderr.write(`Failed to read session ${detailId}\n`);
      process.exit(2);
    }
    const topics = topWords(detail.userMessages.map((m) => m.content));
    const userMessages = detail.userMessages.map((m) => {
      const isMatching = filterTerms.length ? filterTerms.every((t) => m.content.toLowerCase().includes(t)) : false;
      return { timestamp: m.timestamp, content: m.content.slice(0, isMatching ? 2000 : 500), isMeta: false, isMatching };
    });
    process.stdout.write(JSON.stringify({ ...detail, userMessages, topics }, null, 2) + '\n');
    return;
  }

  const sessions = filterTerms.length
    ? await processInChunks(files, opts.concurrency, (f) => readSessionDeep(f, names, { terms: filterTerms, by: opts.by }))
    : files.map((f) => readSessionFast(f, names));
  const out = finishList(sessions, opts, filterTerms.length > 0);

  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
})();
