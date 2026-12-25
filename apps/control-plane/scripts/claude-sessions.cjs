#!/usr/bin/env node
// Walks ~/.claude/projects/*/*.jsonl and emits session metadata as JSON.
// Used by the dashboard's Sessions page (app/api/sessions) and the Pulse usage
// panel (app/api/pulse), which spawn it as a child process so a deep scan of
// every transcript never runs inside the dashboard (and scheduler) process.
//
// Vendored 2026-10-21 from the list-sessions.js of the sessions skill the
// dashboard used to spawn from a sibling checkout, so the core no longer
// depends on that checkout. Same output; the one change is that
// CLAUDE_CONFIG_DIR, when set, replaces ~/.claude (Claude Code's own setting
// for where it keeps projects/).
//
// Modes:
//   (default)              FAST listing — first ~64KB per file. Smart label, no token totals.
//   --filter <text>        DEEP scan + multi-term AND search over your messages, Claude's
//                          replies, tool inputs and tool output. Sort by relevance.
//   --detail <id>          DEEP scan of one session — full timeline + tokens + cost + topics.
//   --detail <id> --filter <text>  matching messages full-length + isMatching flag.
//
// Scope flags (compose with any mode):
//   --project <name>       case-insensitive substring on basename(cwd)
//   --since <dur>          7d / 2w / 30d / 24h / 60m — filter by mtime
//   --all                  include junk sessions (default: hidden)
//   --by me|agents|all     who started the session (default: everything). A T3 thread or
//                          schedule marks its first message; see startedBy in sessions-shared.cjs
//   --tree                 for the list over all agents (lib/data/session-list.ts): every session,
//                          without a limit, each with its subagents and its file, as
//                          { rows, unreadable }. With --detail also a subagent opens (agent-<id>).
//
// Common:
//   --limit <n>            max results (default 50)
//   --concurrency <n>      parallel file reads in deep mode (default 16)

const fs = require('fs');
const path = require('path');
const os = require('os');

const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const PROJECTS_DIR = path.join(CLAUDE_DIR, 'projects');
const FAST_READ_BYTES = 65536;
// A long handover can push the first message past the fast read.
const FAR_READ_BYTES = 262144;
const {
  parseArgs, maskSecrets, newSearch, searchChunk, searchResult, spokenPart, capTimeline, intoRun, topWords, processInChunks, linesOf, readHead, linesAfter, readTail, newestOf, unreadable, treeRow, finishList,
  startedBy, wantedBy, withoutT3Note, titleOf, ranIn,
} = require('./sessions-shared.cjs');
const { INJECTED_BLOCKS, isLocalEcho, isCleanContent, textBlocks, claudeTyped } = require('./sessions-said.cjs');

const opts = parseArgs(process.argv.slice(2));
const { filterTerms, detailId } = opts;

const SKIPPED_TYPES = new Set([
  'progress', 'queue-operation', 'last-prompt', 'pr-link', 'file-history-snapshot',
]);
const SKIPPED_SYSTEM_SUBTYPES = new Set(['stop_hook_summary', 'turn_duration']);
const BAD_LABEL_PATTERNS = [
  /^Unknown skill[: ]/i,
  /^Error[: ]/i,
  /^Invalid /i,
  /^Cannot /i,
  /^Failed /i,
];
/** The parts of a message as one text. What is done to a part first: a mask looks at whole lines. */
function flattenContent(content, first = (part) => part) {
  if (typeof content === 'string') return first(content);
  if (Array.isArray(content)) {
    return content.map(c => first((typeof c === 'string' ? c : c && typeof c.text === 'string' && c.text) || '')).join(' ');
  }
  return '';
}

function isSlashOnly(s) {
  if (/<command-(?:name|message)>/.test(s)) return true;
  if (/^\/[a-zA-Z0-9_:-]+\s*$/.test(s)) return true;
  return false;
}

function isGenuineUser(msg) {
  if (msg.isMeta || msg.shell) return false;
  const c = msg.content || '';
  if (!c.trim()) return false;
  if (isLocalEcho(c)) return false;
  if (isSlashOnly(c)) return false;
  if (c.length < 4) return false;
  return true;
}

function isBadLabelCandidate(content) {
  if (!content) return true;
  for (const re of BAD_LABEL_PATTERNS) if (re.test(content)) return true;
  if (content.trim().length < 30) return true;
  if (content.trim().split(/\s+/).filter(Boolean).length < 2) return true;
  return false;
}

function shortModel(model) {
  if (!model) return null;
  const m = String(model).toLowerCase();
  if (m.includes('opus')) return 'opus';
  if (m.includes('sonnet')) return 'sonnet';
  if (m.includes('haiku')) return 'haiku';
  return m;
}

// A scheduled Dodd run starts with "Read the file <...>/prompt.md and follow
// all instructions in it". Three path shapes over time: services/jobs/
// definitions/<job>/prompt.md, <module>/jobs/<job>/prompt.md, and the per-run
// rendered .dodd/jobs/prompts/<job>.md. Returns the job name, or null.
function jobFromPrompt(content) {
  if (!content) return null;
  const m =
    content.match(/(?:services[/\\]jobs[/\\]definitions|[/\\]jobs)[/\\]([\w-]+)[/\\]prompt\.md/i) ||
    content.match(/\.dodd[/\\]jobs[/\\]prompts[/\\]([\w-]+)\.md/i);
  return m ? m[1] : null;
}

/** The job of the list over all agents: only when the first message is the scheduler's own line (claude-runner's
 *  build-args.ts), not when somebody names such a file. A run with another text is known by the run store. */
function scheduledJob(content) {
  const m = /^Read the file .*?jobs[/\\](?:prompts[/\\]([\w-]+)|(?:definitions[/\\])?([\w-]+)[/\\]prompt)\.md and follow all instructions in it exactly\. Today's date is \d{4}-\d\d-\d\d /i.exec(content || '');
  return m ? m[1] || m[2] : null;
}

// A tool result that says the call never ran because permission was refused:
// auto mode's classifier, a person declining the prompt, or a headless run
// whose allowlist did not grant the tool. A command that ran begins with its exit
// code, and what it printed can quote any of this.
const BLOCKED_RESULT = /^(?!Exit code \d)(?:PreToolUse:\S+ hook |Claude Code's [\w ]{0,60} denied this |.*(?:permission for this action was denied|doesn't want to proceed with this tool use|haven't granted|requested permissions to use))/i;

const MAX_TOOL_CALLS = 400;

/** One line describing what a tool call was asked to do. */
function toolInputSummary(name, input) {
  if (!input || typeof input !== 'object') return '';
  const pick = input.command || input.file_path || input.path || input.pattern || input.url || input.query ||
    input.description || input.prompt || Object.values(input).find((v) => typeof v === 'string') || '';
  // Masked before its lines become one: a value behind some names goes on to the end of its line.
  return maskSecrets(String(pick)).replace(/\s+/g, ' ').trim().slice(0, 1200);
}

// The conversation timeline (--detail only): what you typed and what Claude
// replied, in order. One assistant entry per turn: Claude Code writes every
// content block as its own line, so text blocks and tool calls are folded into
// the open turn until the next genuine user message. Subagent (sidechain)
// lines stay out; they would interleave with the main conversation.
/** A user line as the timeline shows it, or null when it is not something the
 *  person typed (tool results, meta lines, local command output). */
function userEntry(obj) {
  const typed = claudeTyped(obj);
  if (!typed) return null;
  return { role: 'user', timestamp: obj.timestamp || null, ...(typed.command ? { command: true } : {}), ...spokenPart(typed.text) };
}

function tagText(block, name) {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(block);
  return m ? m[1].trim() : undefined;
}

function tagNumber(block, name) {
  const v = tagText(block, name);
  const n = v === undefined ? NaN : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/** What the harness reported inside a user line, as timeline events: a
 *  background agent or task finishing, an interrupt, other notices. These are
 *  not the person's words, so they are shown as cards, not as "You". */
function userEvents(obj) {
  const raw = textBlocks(obj.message.content);
  const timestamp = obj.timestamp || null;
  const out = [];
  for (const m of raw.matchAll(/<task-notification\b[^>]*>([\s\S]*?)(?:<\/task-notification>|$)/g)) {
    const b = m[1];
    const summary = tagText(b, 'summary');
    out.push({
      role: 'event', kind: 'task', timestamp,
      summary: summary && maskSecrets(summary),
      status: tagText(b, 'status'),
      taskType: tagText(b, 'task-type'),
      toolUses: tagNumber(b, 'tool_uses'),
      tokens: tagNumber(b, 'subagent_tokens') ?? tagNumber(b, 'total_tokens'),
      durationMs: tagNumber(b, 'duration_ms'),
    });
  }
  for (const m of raw.matchAll(/<(ci-monitor-event|side-sessions-event)\b[^>]*>([\s\S]*?)(?:<\/\1>|$)/g)) {
    const text = maskSecrets(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    out.push({ role: 'event', kind: 'notice', timestamp, taskType: m[1], summary: text.slice(0, 400) });
  }
  if (/^\s*\[Request interrupted by user[^\]]*\]\s*$/.test(raw.replace(INJECTED_BLOCKS, ''))) {
    out.push({ role: 'event', kind: 'interrupted', timestamp });
  }
  return out;
}

function shouldSkip(obj) {
  if (SKIPPED_TYPES.has(obj.type)) return true;
  if (obj.type === 'system') {
    const sub = obj.subtype || obj.system_subtype;
    if (SKIPPED_SYSTEM_SUBTYPES.has(sub)) return true;
  }
  return false;
}

function detectRename(obj) {
  if (obj.type !== 'system' || typeof obj.content !== 'string') return null;
  const m = obj.content.match(/Session renamed to:\s*([^<\n]+)/i);
  return m ? m[1].trim() : null;
}

/** The first thing said to the session: it tells who started it. */
const firstMessage = (userMessages) => userMessages.find((m) => !m.isMeta);

function pickLabel({ renameLabel, summaryLabel, userMessages }) {
  for (const given of [renameLabel, summaryLabel]) {
    const name = given && withoutT3Note(given);
    if (name) return titleOf(name);
  }
  userMessages = userMessages.map((m) => ({ ...m, content: withoutT3Note(m.content) })).filter((m) => m.content);

  // Tier 1: among first 5 genuine candidates, prefer the most informative
  const genuineCandidates = userMessages.filter(isGenuineUser).slice(0, 5);
  const goodCandidates = genuineCandidates.filter(m => !isBadLabelCandidate(m.content));
  if (goodCandidates.length) {
    goodCandidates.sort((a, b) => b.content.length - a.content.length);
    return titleOf(goodCandidates[0].content);
  }

  // Fallbacks. What a shell command printed is never a title.
  userMessages = userMessages.filter((m) => !/^<bash-/i.test(m.content));
  if (genuineCandidates.length) return titleOf(genuineCandidates[0].content);
  if (userMessages.length) return titleOf((((opts.tree || userMessages.some((m) => m.shell)) && firstMessage(userMessages)) || userMessages[0]).content);
  return '(empty session)';
}

// Junk is decided by what was typed, never by transcript length: the list read
// (head of the file) and the search read (whole file) must agree, or a short
// conversation shows in the list yet vanishes from a transcript search.
function isJunkSession({ userMessages }) {
  const genuine = userMessages.filter(isGenuineUser);
  if (genuine.length === 0) return true;
  const allSlashOnly = genuine.every(m =>
    /^\/[a-zA-Z0-9_:-]+(\s.{0,80})?\s*$/.test(m.content) || m.content.length < 30
  );
  if (allSlashOnly) return true;
  return false;
}

function extractTopics(userMessages, n = 8) {
  return topWords(userMessages.filter((m) => isGenuineUser(m) && isCleanContent(m.content, m.isMeta)).map((m) => m.content), n);
}

function listProjectFiles() {
  let projectDirs;
  try {
    projectDirs = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true });
  } catch (e) {
    process.stderr.write(`Cannot read ${PROJECTS_DIR}: ${e.message}\n`);
    process.exit(1);
  }
  const files = [];
  for (const pd of projectDirs) {
    if (!pd.isDirectory()) continue;
    const projectPath = path.join(PROJECTS_DIR, pd.name);
    let entries;
    try { entries = fs.readdirSync(projectPath, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
      files.push(path.join(projectPath, e.name));
    }
  }
  return files;
}

/** The project folders, or the end of this run when there is no reading them. */
function projectFolders() {
  try {
    return fs.readdirSync(PROJECTS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(PROJECTS_DIR, d.name));
  } catch (e) {
    process.stderr.write(`Cannot read ${PROJECTS_DIR}: ${e.message}\n`);
    process.exit(1);
  }
}

/** The files of a session's subagents: agent-<id>.jsonl in any folder below <session>/subagents, next to the session's own file. */
function subagentFiles(sessionFolder, blocked = () => {}) {
  const out = [];
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') blocked(); return; }
    for (const e of entries) {
      // model-calls holds the requests of a workflow, not agents.
      if (e.isDirectory() && e.name !== 'model-calls' && depth < 4) walk(path.join(dir, e.name), depth + 1);
      else if (e.isFile() && /^agent-[\w-]+\.jsonl$/.test(e.name)) out.push(path.join(dir, e.name));
    }
  };
  walk(path.join(sessionFolder, 'subagents'), 0);
  return out;
}

/** What Claude Code wrote beside a subagent's file (its task in a few words, whether it ended), or {}. */
function subagentMeta(file) {
  try { return JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')) || {}; } catch { return {}; }
}

/** One subagent of --tree, or null for an empty file and one that can't be read. `broken` is told of a file without a readable line. */
function readSubagent(file, broken) {
  let stat;
  try { stat = fs.statSync(file); } catch { return null; }
  const meta = subagentMeta(file);
  let startedAt = null, asked = '', records = 0, answered = false;
  const take = (line) => {
    let obj;
    try { obj = JSON.parse(line); } catch { return; }
    records++;
    if (obj.type === 'assistant') answered = true;
    if (!startedAt && obj.timestamp) startedAt = obj.timestamp;
    if (!asked && obj.type === 'user' && obj.message && !obj.isMeta) asked = flattenContent(obj.message.content).replace(INJECTED_BLOCKS, '').replace(/\s+/g, ' ').trim();
  };
  const lines = readHead(file, FAST_READ_BYTES);
  if (!lines || !stat.size) return null;
  lines.forEach(take);
  // The task can be longer than the fast read.
  readOn(file, stat.size, lines, take, () => asked || answered);
  if (!records) broken();
  const last = readTail(file, stat.size).find((o) => o.type === 'user' || o.type === 'assistant');
  // Claude Code marks an agent that ended. How: its last reply is an error, or a finished turn.
  let outcome = null;
  if (meta.finished === true && last) {
    if (last.isApiErrorMessage) outcome = 'failed';
    else if (last.type === 'assistant' && last.message && last.message.stop_reason === 'end_turn') outcome = 'done';
  }
  return {
    id: path.basename(file, '.jsonl'),
    title: subagentTitle(meta, asked),
    startedAt,
    lastAt: (last && last.timestamp) || stat.mtime.toISOString(),
    outcome,
    file, bytes: stat.size, mtimeMs: stat.mtimeMs,
  };
}

const subagentTitle = (meta, asked) => titleOf(withoutT3Note(String(meta.description || '')) || withoutT3Note(asked) || String(meta.agentType || '') || '(empty session)');

/** After the fast read: the lines behind it, until `enough` says so. */
function readOn(file, size, lines, take, enough) {
  if (enough() || size < FAST_READ_BYTES) return;
  try {
    for (const line of linesAfter(file, lines.length)) {
      take(line);
      if (enough()) return;
    }
  } catch { /* gone in the meantime */ }
}

function readTree() {
  let blocked = 0, broken = 0;
  const block = () => { blocked++; };
  const spoil = () => { broken++; };
  const rows = [];
  for (const folder of projectFolders()) {
    let entries;
    try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { block(); continue; }
    for (const e of entries) {
      // An older Claude Code kept subagents beside the sessions, without a way to tell whose they are.
      // A name that is no id is a copy somebody made ("<id> - Copy.jsonl"): it has no address.
      if (!e.isFile() || !/^[\w-]+\.jsonl$/.test(e.name) || e.name.startsWith('agent-')) continue;
      const file = path.join(folder, e.name);
      const row = readSessionFast(file);
      if (!row) {
        if (unreadable(file)) block();
        continue;
      }
      // The file's name is the session's id. A resumed session can begin with records of the one before it.
      const id = path.basename(e.name, '.jsonl');
      const children = subagentFiles(path.join(folder, id), block).map((f) => readSubagent(f, spoil) || (unreadable(f) ? block() : null)).filter(Boolean);
      if (row.broken) spoil();
      // A command alone is no conversation, unless somebody worked on it.
      if (row.isJunk && !children.length) continue;
      try { rows.push(treeRow(row, id, file, children)); } catch { /* gone in the meantime */ }
    }
  }
  return { rows, unreadable: blocked, broken };
}

/** A user line, for titles: its text without the blocks the harness injects (a linked session's first message
 *  starts with a system-reminder, which became its title). The list over all agents shows a command as it was typed, and every list one of the shell. */
const oneLine = (text) => text.replace(/\s+/g, ' ').trim();
/** A user line in one line. `shown`, for --detail only, is the same with its secrets hidden. */
function userMessage(obj, detail = false) {
  const typed = claudeTyped(obj);
  const shell = !!(typed && typed.shell);
  const command = typed && typed.command && (opts.tree || shell) ? typed.text : null;
  const content = command ?? oneLine(flattenContent(obj.message.content).replace(INJECTED_BLOCKS, ''));
  const shown = detail && content ? (command === null ? oneLine(flattenContent(obj.message.content, (part) => maskSecrets(part.replace(INJECTED_BLOCKS, '')))) : maskSecrets(command)) : undefined;
  return { timestamp: obj.timestamp || null, content, shown, isMeta: !!obj.isMeta, shell };
}

function readSessionFast(filePath, bytes = FAST_READ_BYTES) {
  let stat;
  try { stat = fs.statSync(filePath); } catch { return null; }

  const lines = readHead(filePath, bytes);
  if (!lines) return null;

  let sessionId = null, cwd = null, startTime = null, entrypoint = null;
  let firstAssistantModel = null;
  let renameLabel = null, summaryLabel = null;
  const userMessages = [];
  // For --tree: whether somebody typed a message, and whether Claude answered.
  let typed = false, answered = false, records = 0;

  const take = (line) => {
    if (!line.trim()) return;
    let obj;
    try { obj = JSON.parse(line); } catch { return; }
    records++;

    const r = detectRename(obj);
    if (r && !renameLabel) renameLabel = r;

    if (obj.type === 'summary' && obj.summary && !summaryLabel) {
      summaryLabel = String(obj.summary);
      return;
    }
    if (shouldSkip(obj)) return;

    if (!sessionId && obj.sessionId) sessionId = obj.sessionId;
    if (!cwd && obj.cwd) cwd = obj.cwd;
    if (!startTime && obj.timestamp) startTime = obj.timestamp;
    if (!entrypoint && obj.entrypoint) entrypoint = obj.entrypoint;

    if (obj.type === 'user' && obj.message) {
      const said = userMessage(obj);
      if (said.content) userMessages.push(said);
      const own = obj.isSidechain === true || obj.isCompactSummary ? null : claudeTyped(obj);
      if (own && !own.command) typed = true;
    } else if (obj.type === 'assistant' && obj.message) {
      if (!firstAssistantModel && obj.message.model) firstAssistantModel = obj.message.model;
      if (obj.isSidechain !== true && !obj.isApiErrorMessage && obj.message.model !== '<synthetic>') answered = true;
    }
  };
  lines.forEach(take);
  // The first message can be longer than the fast read (a picture stands in it as text).
  if (opts.tree) readOn(filePath, stat.size, lines, take, () => typed || answered);

  const first = firstMessage(userMessages);
  // Who started it needs the first message. The plain list hides a session
  // without one in the fast read, as it always did.
  if (!first && (opts.by || opts.includeJunk) && !opts.tree && bytes < FAR_READ_BYTES && stat.size > bytes) return readSessionFast(filePath, FAR_READ_BYTES);
  // --tree knows a session by the name of its file.
  if (!sessionId && !opts.tree) return null;

  const label = pickLabel({ renameLabel, summaryLabel, userMessages });
  const job = opts.tree ? scheduledJob(first && first.content) : jobFromPrompt(userMessages[0] && userMessages[0].content);
  // A scheduled run's prompt is one line, which the junk heuristic would hide. --tree leaves out only a file in which nobody said anything.
  const isJunk = opts.tree ? !typed && !answered : job ? false : isJunkSession({ userMessages });

  return {
    sessionId,
    cwd: cwd || path.dirname(filePath),
    // --resume needs the project folder; a removed worktree cannot be resumed.
    cwdExists: !!cwd && fs.existsSync(cwd),
    startTime: startTime || null,
    mtime: stat.mtime.toISOString(),
    sizeBytes: stat.size,
    model: shortModel(firstAssistantModel),
    startedBy: startedBy(first && first.content),
    ranIn: ranIn(entrypoint),
    label,
    job,
    isJunk,
    ...(opts.tree ? { broken: !records && stat.size > 0 } : {}),
  };
}

/** `child`: the file of a subagent, whose lines are all sidechain lines. */
async function readSessionDeep(filePath, { timeline = false, terms = null, by = null, child = false } = {}) {
  const search = terms && terms.length ? newSearch(terms) : null;
  let stat;
  try { stat = fs.statSync(filePath); } catch { return null; }

  let sessionId = null, cwd = null, startTime = null, endTime = null, entrypoint = null;
  let who = null;
  let firstAssistantModel = null;
  let renameLabel = null, summaryLabel = null;
  const userMessages = [];

  let totalLines = 0;
  let userMessageCount = 0;
  let assistantMessageCount = 0;
  let toolUseCount = 0;
  let errorCount = 0;
  let sidechainCount = 0;
  let compactionCount = 0;

  let inputTokens = 0, outputTokens = 0;
  let cacheCreationTokens = 0, cacheReadTokens = 0;
  let costUSD = 0;

  // Tool calls in order, joined to their results by tool_use_id.
  const toolCalls = [];
  const callById = new Map();
  /** With --tree: the run of the timeline that a call belongs to. */
  const runOf = new Map();

  // Conversation timeline, built only for --detail.
  const messages = [];
  let turn = null;
  let turnCount = 0;

  for await (const line of linesOf(filePath)) {
    if (!line.trim()) continue;
    totalLines++;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }

    const r = detectRename(obj);
    if (r && !renameLabel) renameLabel = r;

    if (obj.type === 'summary' && obj.summary) {
      if (!summaryLabel) summaryLabel = String(obj.summary);
      continue;
    }
    if (obj.type === 'system' && (obj.compactMetadata || obj.microcompactMetadata)) {
      compactionCount++;
      continue;
    }
    if (shouldSkip(obj)) continue;

    if (obj.timestamp) {
      if (!startTime) startTime = obj.timestamp;
      endTime = obj.timestamp;
    }
    if (!sessionId && obj.sessionId) sessionId = obj.sessionId;
    if (!cwd && obj.cwd) cwd = obj.cwd;
    if (!entrypoint && obj.entrypoint) entrypoint = obj.entrypoint;

    if (obj.isSidechain === true) sidechainCount++;
    if (typeof obj.costUSD === 'number') costUSD += obj.costUSD;

    if (obj.type === 'user' && obj.message) {
      userMessageCount++;
      const said = userMessage(obj, timeline), c = said.content;
      if (c) userMessages.push(said);
      if (who === null && c && !obj.isMeta) {
        who = startedBy(c);
        // The search leaves a session it is not asked about here, not at the end of the file.
        if (!wantedBy(who, by)) return null;
      }
      if (search) {
        const words = said.shell ? c : textBlocks(obj.message.content).replace(INJECTED_BLOCKS, '');
        if (!obj.isMeta && !/^\s*<bash-/i.test(words)) searchChunk(search, 'you', words);
        if (Array.isArray(obj.message.content)) {
          for (const b of obj.message.content) if (b && b.type === 'tool_result') searchChunk(search, 'tool output', flattenContent(b.content));
        }
      }
      // Timeline (and the turn count) only for --detail: a --filter search
      // reads every transcript and needs neither.
      if (timeline && (child || obj.isSidechain !== true)) {
        if (obj.isCompactSummary) {
          messages.push({ role: 'compact', timestamp: obj.timestamp || null });
          turn = null;
        } else {
          const events = userEvents(obj);
          if (events.length) {
            messages.push(...events);
            turn = null;
          }
          const entry = userEntry(obj);
          if (entry) {
            turnCount++;
            messages.push(entry);
            turn = null;
          }
        }
      }
      const tr = obj.toolUseResult;
      if (tr && (tr.is_error || (typeof tr.stderr === 'string' && tr.stderr.trim()))) errorCount++;
      if (Array.isArray(obj.message.content)) {
        for (const c of obj.message.content) {
          if (!c || c.type !== 'tool_result') continue;
          const call = callById.get(c.tool_use_id);
          if (!call) continue;
          const said = flattenContent(c.content);
          call.error = c.is_error === true;
          call.blocked = call.error && BLOCKED_RESULT.test(said.replace(/\s+/g, ' ').trim());
          if (call.error) call.result = maskSecrets(said).replace(/\s+/g, ' ').trim().slice(0, 8000);
        }
      }
    } else if (obj.type === 'assistant' && obj.message) {
      assistantMessageCount++;
      if (!firstAssistantModel && obj.message.model) firstAssistantModel = obj.message.model;
      const content = obj.message.content;
      if (search && Array.isArray(content)) {
        for (const b of content) {
          if (b && b.type === 'text') searchChunk(search, 'claude', b.text);
          else if (b && b.type === 'tool_use') searchChunk(search, 'tool input', JSON.stringify(b.input || {}));
        }
      }
      if (timeline && (child || obj.isSidechain !== true) && Array.isArray(content)) {
        for (const c of content) {
          if (!c) continue;
          const isText = c.type === 'text' && typeof c.text === 'string' && c.text.trim();
          if (!isText && c.type !== 'tool_use') continue;
          if (!turn) {
            turn = { role: 'assistant', timestamp: obj.timestamp || null, parts: [] };
            messages.push(turn);
          }
          const last = turn.parts[turn.parts.length - 1];
          if (isText) {
            const part = spokenPart(c.text, opts.tree ? { timestamp: obj.timestamp || null } : {});
            if (last && last.type === 'text') last.said.push(...part.said);
            else turn.parts.push({ type: 'text', ...part });
          } else {
            const tools = last && last.type === 'tools' ? last : turn.parts[turn.parts.push({ type: 'tools', calls: {} }) - 1];
            const name = c.name || '?';
            tools.calls[name] = (tools.calls[name] || 0) + 1;
            if (opts.tree) runOf.set(c.id, tools);
          }
        }
      }
      if (Array.isArray(content)) {
        for (const c of content) {
          if (!c || c.type !== 'tool_use') continue;
          toolUseCount++;
          const call = {
            id: c.id,
            name: c.name || '?',
            input: toolInputSummary(c.name, c.input),
            timestamp: obj.timestamp || null,
            sidechain: obj.isSidechain === true,
            error: false,
            blocked: false,
          };
          callById.set(c.id, call);
          if (runOf.has(c.id)) intoRun(runOf.get(c.id), call);
          if (toolCalls.length < MAX_TOOL_CALLS) toolCalls.push(call);
        }
      }
      const u = obj.message.usage;
      if (u) {
        inputTokens += u.input_tokens || 0;
        outputTokens += u.output_tokens || 0;
        cacheCreationTokens += u.cache_creation_input_tokens || 0;
        cacheReadTokens += u.cache_read_input_tokens || 0;
      }
    }
  }

  if (!sessionId) return null;

  const label = pickLabel({ renameLabel, summaryLabel, userMessages });
  const job = opts.tree ? scheduledJob((firstMessage(userMessages) || {}).content) : jobFromPrompt(userMessages[0] && userMessages[0].content);
  const isJunk = job ? false : isJunkSession({ userMessages });

  // toolCalls keeps the first MAX_TOOL_CALLS calls; the failed and blocked ones
  // after that are added too, so the errors and blocked filters list every one
  // (a long session showed "24 errors" in its stats but "errors ×1" on the chip).
  const listed = new Set(toolCalls.map((c) => c.id));
  for (const call of callById.values()) {
    if ((call.error || call.blocked) && !listed.has(call.id)) toolCalls.push(call);
  }

  // Per-tool rollup over EVERY call (toolCalls itself is capped).
  const byName = new Map();
  for (const call of callById.values()) {
    const t = byName.get(call.name) || { name: call.name, count: 0, errors: 0, blocked: 0 };
    t.count++;
    if (call.error) t.errors++;
    if (call.blocked) t.blocked++;
    byName.set(call.name, t);
  }
  const toolSummary = [...byName.values()].sort((a, b) => b.blocked - a.blocked || b.count - a.count);
  const blockedCount = toolSummary.reduce((n, t) => n + t.blocked, 0);

  return {
    sessionId,
    cwd: cwd || path.dirname(filePath),
    // --resume needs the project folder; a removed worktree cannot be resumed.
    cwdExists: !!cwd && fs.existsSync(cwd),
    job,
    toolCalls,
    toolSummary,
    blockedCount,
    startTime, endTime,
    mtime: stat.mtime.toISOString(),
    sizeBytes: stat.size,
    totalLines,
    userMessageCount, assistantMessageCount, turnCount,
    toolUseCount, errorCount, sidechainCount, compactionCount,
    model: shortModel(firstAssistantModel),
    tokens: {
      input: inputTokens, output: outputTokens,
      cacheCreation: cacheCreationTokens, cacheRead: cacheReadTokens,
      total: inputTokens + outputTokens + cacheCreationTokens + cacheReadTokens,
    },
    costUSD,
    startedBy: who || 'me',
    ranIn: ranIn(entrypoint),
    label,
    isJunk,
    userMessages,
    ...(timeline ? { messages: capTimeline(messages) } : {}),
    ...(search ? { search: searchResult(search) } : {}),
  };
}

/** The file of a subagent by its id, in all sessions; of several copies the newest. */
function findSubagent(id) {
  const parents = new Map();
  for (const folder of projectFolders()) {
    let entries;
    try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const found = e.isDirectory() && subagentFiles(path.join(folder, e.name)).find((f) => path.basename(f, '.jsonl') === id);
      if (found) parents.set(found, e.name);
    }
  }
  const file = newestOf([...parents.keys()]);
  return file && { file, parent: parents.get(file) };
}

(async () => {
  if (opts.tree && !detailId) {
    process.stdout.write(JSON.stringify(readTree()) + '\n');
    return;
  }
  const files = listProjectFiles();

  if (detailId) {
    const sub = opts.tree && detailId.startsWith('agent-') ? findSubagent(detailId) : null;
    const copies = files.filter(f => path.basename(f, '.jsonl') === detailId);
    const match = sub ? sub.file : opts.tree ? newestOf(copies) : copies[0];
    if (!match) {
      process.stderr.write(`Session ${detailId} not found under ${PROJECTS_DIR}\n`);
      process.exit(2);
    }
    const detail = await readSessionDeep(match, { timeline: true, child: !!sub });
    if (!detail) {
      process.stderr.write(`Failed to read session ${detailId}\n`);
      process.exit(2);
    }
    if (opts.tree) {
      Object.assign(detail, { sessionId: detailId, parent: sub ? sub.parent : null });
      if (sub) Object.assign(detail, { startedBy: 'agent', label: subagentTitle(subagentMeta(match), (firstMessage(detail.userMessages) || { content: '' }).content) });
    }
    const shown = detail.userMessages.map((m) => ({ ...m, content: m.shown }));
    const topics = extractTopics(shown);
    const messages = shown.map(m => {
      const isMatching = filterTerms.length
        ? filterTerms.every(t => m.content.toLowerCase().includes(t)) &&
          isCleanContent(m.content, m.isMeta)
        : false;
      const truncLen = isMatching ? 2000 : 500;
      return {
        timestamp: m.timestamp,
        content: m.content.slice(0, truncLen),
        isMeta: m.isMeta,
        isMatching,
      };
    });
    const out = { ...detail, userMessages: messages, topics };
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    return;
  }

  const sessions = filterTerms.length
    ? await processInChunks(files, opts.concurrency, (f) => readSessionDeep(f, { terms: filterTerms, by: opts.by }))
    : files.map((f) => readSessionFast(f));
  const out = finishList(sessions, opts, filterTerms.length > 0);

  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
})();
