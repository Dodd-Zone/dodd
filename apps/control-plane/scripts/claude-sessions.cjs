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
//
// Common:
//   --limit <n>            max results (default 50)
//   --concurrency <n>      parallel file reads in deep mode (default 16)

const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');

const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const PROJECTS_DIR = path.join(CLAUDE_DIR, 'projects');
const FAST_READ_BYTES = 65536;
// A long handover can push the first message past the fast read.
const FAR_READ_BYTES = 262144;
const {
  parseArgs, maskSecrets, newSearch, searchChunk, searchResult, clip, capTimeline, topWords, processInChunks, readHead, finishList,
  startedBy, wantedBy, withoutT3Note, ranIn,
} = require('./sessions-shared.cjs');

const opts = parseArgs(process.argv.slice(2));
const { filterTerms, detailId } = opts;

const SKIPPED_TYPES = new Set([
  'progress', 'queue-operation', 'last-prompt', 'pr-link', 'file-history-snapshot',
]);
const SKIPPED_SYSTEM_SUBTYPES = new Set(['stop_hook_summary', 'turn_duration']);
const NOISE_PREFIXES = [
  /^<task-notification\b/i,
  /^<local-command-(?:caveat|stdout|stderr)\b/i,
  /^<command-(?:name|message|args)>/i,
];
const BAD_LABEL_PATTERNS = [
  /^Unknown skill[: ]/i,
  /^Error[: ]/i,
  /^Invalid /i,
  /^Cannot /i,
  /^Failed /i,
];
function flattenContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(c => (typeof c === 'string' ? c : (c && c.text) || '')).join(' ');
  }
  return '';
}

function isLocalEcho(s) {
  return /^<(local-command-(?:caveat|stdout|stderr)|command-(?:name|message|args))\b/i.test(s);
}

function isSlashOnly(s) {
  if (/<command-(?:name|message)>/.test(s)) return true;
  if (/^\/[a-zA-Z0-9_:-]+\s*$/.test(s)) return true;
  return false;
}

function isGenuineUser(msg) {
  if (msg.isMeta) return false;
  const c = msg.content || '';
  if (!c.trim()) return false;
  if (isLocalEcho(c)) return false;
  if (isSlashOnly(c)) return false;
  if (c.length < 4) return false;
  return true;
}

function isCleanContent(content, isMeta) {
  if (isMeta) return false;
  if (!content) return false;
  for (const re of NOISE_PREFIXES) if (re.test(content)) return false;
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

// A tool result that says the call never ran because permission was refused:
// auto mode's classifier, a person declining the prompt, or a headless run
// whose allowlist did not grant the tool.
const BLOCKED_RESULT = /permission for this action was denied|doesn't want to proceed with this tool use|haven't granted|requested permissions to use/i;

const MAX_TOOL_CALLS = 400;

/** One line describing what a tool call was asked to do. */
function toolInputSummary(name, input) {
  if (!input || typeof input !== 'object') return '';
  const pick = input.command || input.file_path || input.path || input.pattern || input.url || input.query ||
    input.description || input.prompt || Object.values(input).find((v) => typeof v === 'string') || '';
  return maskSecrets(String(pick).replace(/\s+/g, ' ').trim()).slice(0, 1200);
}

// The conversation timeline (--detail only): what you typed and what Claude
// replied, in order. One assistant entry per turn: Claude Code writes every
// content block as its own line, so text blocks and tool calls are folded into
// the open turn until the next genuine user message. Subagent (sidechain)
// lines stay out; they would interleave with the main conversation.
/** Text blocks of a message, newlines kept (flattenContent collapses them). */
function textBlocks(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((c) => typeof c === 'string' || (c && c.type === 'text' && typeof c.text === 'string'))
    .map((c) => (typeof c === 'string' ? c : c.text))
    .join('\n\n');
}

/** A user line as the timeline shows it, or null when it is not something the
 *  person typed (tool results, meta lines, local command output). */
// Blocks the harness adds to a user line; what is left is what the person typed.
const INJECTED_BLOCKS = /<(system-reminder|task-notification|artifact-view-context|ci-monitor-event|side-sessions-event)\b[^>]*>[\s\S]*?(<\/\1>|$)/g;

function userEntry(obj) {
  if (obj.isMeta) return null;
  const raw = textBlocks(obj.message.content).replace(INJECTED_BLOCKS, '').trim();
  if (!raw) return null;
  if (/^\[Request interrupted by user[^\]]*\]$/.test(raw)) return null;
  // A slash command the person ran shows as the command, before the noise
  // check (whose prefixes include the command tags).
  const cmd = raw.match(/<command-name>\s*([^<]+?)\s*<\/command-name>/);
  if (cmd) {
    const argsM = raw.match(/<command-args>([\s\S]*?)<\/command-args>/);
    const a = argsM ? argsM[1].trim() : '';
    return { role: 'user', timestamp: obj.timestamp || null, command: true, ...clip(a ? `${cmd[1]} ${a}` : cmd[1]) };
  }
  if (isLocalEcho(raw) || !isCleanContent(raw, false)) return null;
  return { role: 'user', timestamp: obj.timestamp || null, ...clip(raw) };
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
    out.push({
      role: 'event', kind: 'task', timestamp,
      summary: tagText(b, 'summary'),
      status: tagText(b, 'status'),
      taskType: tagText(b, 'task-type'),
      toolUses: tagNumber(b, 'tool_uses'),
      tokens: tagNumber(b, 'subagent_tokens') ?? tagNumber(b, 'total_tokens'),
      durationMs: tagNumber(b, 'duration_ms'),
    });
  }
  for (const m of raw.matchAll(/<(ci-monitor-event|side-sessions-event)\b[^>]*>([\s\S]*?)(?:<\/\1>|$)/g)) {
    const text = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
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
    if (name) return name.slice(0, 240);
  }
  userMessages = userMessages.map((m) => ({ ...m, content: withoutT3Note(m.content) })).filter((m) => m.content);

  // Tier 1: among first 5 genuine candidates, prefer the most informative
  const genuineCandidates = userMessages.filter(isGenuineUser).slice(0, 5);
  const goodCandidates = genuineCandidates.filter(m => !isBadLabelCandidate(m.content));
  if (goodCandidates.length) {
    goodCandidates.sort((a, b) => b.content.length - a.content.length);
    return goodCandidates[0].content.slice(0, 240);
  }

  // Fallbacks
  if (genuineCandidates.length) return genuineCandidates[0].content.slice(0, 240);
  if (userMessages.length) return userMessages[0].content.slice(0, 240);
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

function readSessionFast(filePath, bytes = FAST_READ_BYTES) {
  let stat;
  try { stat = fs.statSync(filePath); } catch { return null; }

  const lines = readHead(filePath, bytes);
  if (!lines) return null;

  let sessionId = null, cwd = null, startTime = null, entrypoint = null;
  let firstAssistantModel = null;
  let renameLabel = null, summaryLabel = null;
  const userMessages = [];


  for (const line of lines) {
    if (!line.trim()) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }

    const r = detectRename(obj);
    if (r && !renameLabel) renameLabel = r;

    if (obj.type === 'summary' && obj.summary && !summaryLabel) {
      summaryLabel = String(obj.summary);
      continue;
    }
    if (shouldSkip(obj)) continue;

    if (!sessionId && obj.sessionId) sessionId = obj.sessionId;
    if (!cwd && obj.cwd) cwd = obj.cwd;
    if (!startTime && obj.timestamp) startTime = obj.timestamp;
    if (!entrypoint && obj.entrypoint) entrypoint = obj.entrypoint;

    if (obj.type === 'user' && obj.message) {
      // Without the blocks the harness injects (a linked session's first message
      // starts with a system-reminder, which became its title).
      const c = flattenContent(obj.message.content).replace(INJECTED_BLOCKS, '').replace(/\s+/g, ' ').trim();
      if (c) userMessages.push({ timestamp: obj.timestamp || null, content: c, isMeta: !!obj.isMeta });
    } else if (obj.type === 'assistant' && obj.message && !firstAssistantModel) {
      if (obj.message.model) firstAssistantModel = obj.message.model;
    }
  }

  const first = firstMessage(userMessages);
  // Who started it needs the first message. The plain list hides a session
  // without one in the fast read, as it always did.
  if (!first && (opts.by || opts.includeJunk) && bytes < FAR_READ_BYTES && stat.size > bytes) return readSessionFast(filePath, FAR_READ_BYTES);
  if (!sessionId) return null;

  const label = pickLabel({ renameLabel, summaryLabel, userMessages });
  const job = jobFromPrompt(userMessages[0] && userMessages[0].content);
  // A scheduled run's prompt is one line, which the junk heuristic would hide.
  const isJunk = job ? false : isJunkSession({ userMessages });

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
  };
}

async function readSessionDeep(filePath, { timeline = false, terms = null, by = null } = {}) {
  const search = terms && terms.length ? newSearch(terms) : null;
  let stat;
  try { stat = fs.statSync(filePath); } catch { return null; }

  const fileStream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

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

  // Conversation timeline, built only for --detail.
  const messages = [];
  let turn = null;
  let turnCount = 0;

  for await (const line of rl) {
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
      // Without the blocks the harness injects (a linked session's first message
      // starts with a system-reminder, which became its title).
      const c = flattenContent(obj.message.content).replace(INJECTED_BLOCKS, '').replace(/\s+/g, ' ').trim();
      if (c) userMessages.push({ timestamp: obj.timestamp || null, content: c, isMeta: !!obj.isMeta });
      if (who === null && c && !obj.isMeta) {
        who = startedBy(c);
        // The search leaves a session it is not asked about here, not at the end of the file.
        if (!wantedBy(who, by)) { fileStream.destroy(); return null; }
      }
      if (search) {
        if (!obj.isMeta) searchChunk(search, 'you', textBlocks(obj.message.content).replace(INJECTED_BLOCKS, ''));
        if (Array.isArray(obj.message.content)) {
          for (const b of obj.message.content) if (b && b.type === 'tool_result') searchChunk(search, 'tool output', flattenContent(b.content));
        }
      }
      // Timeline (and the turn count) only for --detail: a --filter search
      // reads every transcript and needs neither.
      if (timeline && obj.isSidechain !== true) {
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
          const text = flattenContent(c.content).replace(/\s+/g, ' ').trim();
          call.error = c.is_error === true;
          call.blocked = call.error && BLOCKED_RESULT.test(text);
          if (call.error) call.result = maskSecrets(text).slice(0, 8000);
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
      if (timeline && obj.isSidechain !== true && Array.isArray(content)) {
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
            if (last && last.type === 'text' && !last.truncated) {
              Object.assign(last, clip(`${last.text}\n\n${c.text}`));
            } else {
              turn.parts.push({ type: 'text', ...clip(c.text) });
            }
          } else {
            const tools = last && last.type === 'tools' ? last : turn.parts[turn.parts.push({ type: 'tools', calls: {} }) - 1];
            const name = c.name || '?';
            tools.calls[name] = (tools.calls[name] || 0) + 1;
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
  const job = jobFromPrompt(userMessages[0] && userMessages[0].content);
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

(async () => {
  const files = listProjectFiles();

  if (detailId) {
    const match = files.find(f => path.basename(f, '.jsonl') === detailId);
    if (!match) {
      process.stderr.write(`Session ${detailId} not found under ${PROJECTS_DIR}\n`);
      process.exit(2);
    }
    const detail = await readSessionDeep(match, { timeline: true });
    if (!detail) {
      process.stderr.write(`Failed to read session ${detailId}\n`);
      process.exit(2);
    }
    const topics = extractTopics(detail.userMessages);
    const messages = detail.userMessages.map(m => {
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
