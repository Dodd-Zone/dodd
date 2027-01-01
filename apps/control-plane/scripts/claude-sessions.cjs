#!/usr/bin/env node
// Reads the sessions that Claude Code writes to <home>/projects/<folder>/<id>.jsonl and prints JSON: the list, a search
// (--filter), all sessions with their subagents (--tree) or one in full (--detail <id>). The home is CLAUDE_CONFIG_DIR
// or ~/.claude. It only reads, and keeps nothing. lib/data/sessions.ts starts it.
//
// List and tree read the beginning of each file, and its end for a new name, so that they stay quick with a thousand
// sessions; the search and --detail go through a file line by line.

const fs = require('fs');
const os = require('os');
const path = require('path');
const shared = require('./sessions-shared.cjs');
const { INJECTED_BLOCKS, claudeTyped, isCleanContent, isLocalEcho, textBlocks } = require('./sessions-said.cjs');

const { maskSecrets, maskedByLine, maskedLines, maskedTogether, oneLine, withoutT3Note } = shared;

const PROJECTS = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
const HEAD_BYTES = 65_536;
/** For a session that begins with much text of the harness, or with a long first message. */
const LONG_HEAD_BYTES = 262_144;
/** The most that the list reads of a beginning: room for a first message with a large picture. */
const MOST_HEAD_BYTES = 8 * 1024 * 1024;
const NO_TITLE = '(empty session)';

/** An error that is an answer: one line on stderr and an exit code. */
class Refusal extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const textOr = (value, other) => (typeof value === 'string' && value ? value : other);

// ---- The files ----

/** The folders of `projects`: their session files, and the names of the folders in them. `count.unreadable` counts those that can't be opened. */
function projectFolders(count) {
  let folders;
  try {
    folders = fs.readdirSync(PROJECTS, { withFileTypes: true });
  } catch (error) {
    throw new Refusal(1, `Cannot read ${PROJECTS}: ${error.message}`);
  }
  return folders.filter((folder) => folder.isDirectory()).map((folder) => {
    const dir = path.join(PROJECTS, folder.name);
    const entries = entriesOf(dir, count);
    return {
      files: entries.filter((e) => e.isFile() && e.name.endsWith('.jsonl')).map((e) => ({ id: e.name.slice(0, -'.jsonl'.length), file: path.join(dir, e.name) })),
      sessionDirs: entries.filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name)),
    };
  });
}

function entriesOf(dir, count) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') count.unreadable++;
    return [];
  }
}

function isLink(at) {
  try {
    return fs.lstatSync(at).isSymbolicLink();
  } catch {
    return false;
  }
}

const SUBAGENT_FILE = /^agent-[\w-]+\.jsonl$/;
const SUBAGENT_DEPTH = 4;

/** The subagent files of a session: in its folder `subagents`, and up to four folders below. */
function subagentFiles(sessionDir, count) {
  const top = path.join(sessionDir, 'subagents');
  if (isLink(top)) return [];
  const below = (dir, depth) => entriesOf(dir, count).flatMap((entry) => {
    const at = path.join(dir, entry.name);
    if (entry.isFile()) return SUBAGENT_FILE.test(entry.name) ? [at] : [];
    // model-calls holds single requests to a model, no agents.
    return entry.isDirectory() && depth < SUBAGENT_DEPTH && entry.name !== 'model-calls' ? below(at, depth + 1) : [];
  });
  return below(top, 0);
}

/** The record on a line; undefined when it is no JSON or just `null`. */
function recordOn(line) {
  try {
    return JSON.parse(line) ?? undefined;
  } catch {
    return undefined;
  }
}

/** The records in the beginning of a file, and then, for as long as `goOn()` says so, those behind it. */
function* recordsFrom(file, size, goOn) {
  const head = shared.readHead(file, HEAD_BYTES);
  if (!head) throw new Error('unreadable');
  for (const line of head) {
    const record = recordOn(line);
    if (record !== undefined) yield record;
  }
  if (size < HEAD_BYTES || !goOn()) return;
  // A first line that is longer than the head was cut: it is read again.
  const done = head.length === 1 && recordOn(head[0]) === undefined ? 0 : head.length;
  for (const line of shared.linesAfter(file, done)) {
    const record = recordOn(line);
    if (record === undefined) continue;
    yield record;
    if (!goOn()) return;
  }
}

// ---- What the records say ----

const PASSED_OVER = new Set(['progress', 'queue-operation', 'last-prompt', 'pr-link', 'file-history-snapshot', 'custom-title']);
const PASSED_OVER_SYSTEM = new Set(['stop_hook_summary', 'turn_duration']);

/**
 * The name that a record gives the session; '' when it gives none. Claude Code writes a `custom-title` record, again and
 * again; an older one wrote a `system` record that begins with these words. Whichever stands last counts.
 */
function renamedTo(record) {
  if (record?.type === 'custom-title') return textOr(record.customTitle, '').trim();
  return (record?.type === 'system' && /^\s*(?:<local-command-stdout>\s*)?Session renamed to:\s*([^<\r\n]*)/i.exec(textOr(record.content, ''))?.[1].trim()) || '';
}

/** What the line of such a record holds, as written. The end of a file is searched as bytes, which costs little for each of many sessions. */
const NAME_MARKS = ['Title":', 'Session renamed to:'];
/** Longer than the beginning, so that a line across the middle of a file of twice that size is whole in one of them. */
const END = Buffer.allocUnsafe(HEAD_BYTES + 4096);
/** The last new name in the end of a file, which the beginning that list and tree read may not reach; '' without one. */
function nameAtEnd(fd, size) {
  if (size <= HEAD_BYTES) return '';
  const from = Math.max(0, size - END.length);
  let filled = 0;
  for (let n; filled < END.length && (n = fs.readSync(fd, END, filled, END.length - filled, from + filled)); ) filled += n;
  const end = END.subarray(0, filled);
  const marks = NAME_MARKS.filter((mark) => end.includes(mark));
  // From the last place backwards, and only that line is read: a tool result may hold the same words.
  for (let before = end.length; marks.length && before > 0; ) {
    const at = Math.max(...marks.map((mark) => end.lastIndexOf(mark, before - 1)));
    if (at < 0) break;
    before = end.lastIndexOf('\n', at) + 1;
    const to = end.indexOf('\n', at);
    const name = renamedTo(recordOn(end.toString('utf8', before, to < 0 ? end.length : to)));
    if (name) return name;
  }
  return '';
}

/** Opens a file once for all that is read of it: with many files, opening is a large part of the time. */
function withFile(file, read) {
  const fd = fs.openSync(file, 'r');
  try {
    return read(fd);
  } finally {
    fs.closeSync(fd);
  }
}

const isCompaction = (record) => record.type === 'system' && !!(record.compactMetadata || record.microcompactMetadata);

function modelName(model) {
  const name = textOr(model, '').toLowerCase();
  return /opus|sonnet|haiku/.exec(name)?.[0] ?? (name || null);
}

/** All texts in the content of a message or of a tool result. */
function textsIn(content) {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.map((block) => (typeof block === 'string' ? block : block?.text)).filter((text) => typeof text === 'string');
}

/**
 * The message on a user record, or null without a text. `text` is in one line; `raw` has the line breaks, for the mask.
 * A command keeps them in both: `shell` for one typed with "!", and with --tree a slash command as it was typed.
 */
function userMessage(record, tree) {
  const about = { timestamp: textOr(record.timestamp, null), isMeta: !!record.isMeta };
  const typed = claudeTyped({ message: record.message });
  if (typed?.shell || (typed?.command && tree)) return { ...about, raw: typed.text, text: typed.text, command: true, shell: !!typed.shell };
  const raw = textsIn(record.message.content).join('\n').replace(INJECTED_BLOCKS, '');
  const text = oneLine(raw);
  return text ? { ...about, raw, text, command: false, shell: false } : null;
}

/** A message as it may be shown. */
const shown = ({ command, raw }) => (command ? maskedByLine(raw) : maskedLines(raw));

/**
 * What the records of one file say together; take() reads them in order. `whole`: the file is read to its end, and then
 * the records of a compaction and all summaries tell nothing about folder and time.
 */
function newSession({ tree, whole }) {
  return { tree, whole, sessionId: '', cwd: '', program: '', startTime: null, endTime: null, model: null, newName: '', summary: '', messages: [] };
}

/** Takes in one record. False for one that is passed over. */
function take(session, record) {
  session.newName = renamedTo(record) || session.newName;
  if (record.type === 'system') {
    if (PASSED_OVER_SYSTEM.has(record.subtype || record.system_subtype)) return false;
    if (session.whole && isCompaction(record)) return false;
  }
  if (PASSED_OVER.has(record.type)) return false;
  if (record.type === 'summary' && textOr(record.summary, '')) {
    const isFirst = !session.summary;
    session.summary ||= record.summary;
    if (isFirst || session.whole) return false;
  }
  session.sessionId ||= textOr(record.sessionId, '');
  session.cwd ||= textOr(record.cwd, '');
  session.program ||= textOr(record.entrypoint, '');
  session.startTime ??= textOr(record.timestamp, null);
  session.endTime = textOr(record.timestamp, session.endTime);
  if (record.type === 'assistant') session.model ??= modelName(record.message?.model);
  if (record.type === 'user' && record.message) {
    const message = userMessage(record, session.tree);
    if (message) session.messages.push(message);
  }
  return true;
}

/** The message that says who started the session. */
const opening = (session) => session.messages.find((m) => !m.isMeta);
const starterOf = (session) => shared.startedBy(opening(session)?.text);

/** Somebody asked something in it: no command alone and nothing the harness wrote. */
const isReal = ({ text, isMeta, shell }) => !isMeta && !shell && text.length >= 4 && !isLocalEcho(text)
  && !/<command-(?:name|message)>/.test(text) && !/^\/[\w:-]+$/.test(text);

const isGoodTitle = ({ text }) => text.length >= 30 && /\S\s+\S/.test(text)
  && !/^(?:(?:Unknown skill|Error)[: ]|(?:Invalid|Cannot|Failed) )/i.test(text);

function labelOf(session) {
  const given = [session.newName, session.summary].map((text) => withoutT3Note(text)).find((text) => text.trim());
  if (given) return shared.titleOf(given);

  const messages = session.messages.map((m) => ({ ...m, text: withoutT3Note(m.text) })).filter((m) => m.text);
  const real = messages.filter(isReal);
  const good = real.slice(0, 5).filter(isGoodTitle);
  const longest = good.find((m) => good.every((other) => other.text.length <= m.text.length));
  const printed = messages.filter((m) => !/^<bash-/i.test(m.text));
  const typedFirst = session.tree || messages.some((m) => m.shell);
  const chosen = longest ?? real[0] ?? (typedFirst ? printed.find((m) => !m.isMeta) : undefined) ?? printed[0];
  return chosen ? messageTitle(chosen) : NO_TITLE;
}
/** `raw` can hold a line break where a note has none; `text` has the note in its usual form. */
const messageTitle = ({ command, raw, text }) => (command ? shared.titleOf : shared.titleInOneLine)(withoutT3Note(raw) || withoutT3Note(text));

const JOB_NAMED = [/(?:services[\\/]jobs[\\/]definitions|[\\/]jobs)[\\/]([\w-]+)[\\/]prompt\.md/i, /\.dodd[\\/]jobs[\\/]prompts[\\/]([\w-]+)\.md/i];
const JOB_STARTED = /^Read the file .*?jobs[\\/](?:prompts[\\/]([\w-]+)\.md|(?:definitions[\\/])?([\w-]+)[\\/]prompt\.md) and follow all instructions in it exactly\. Today's date is \d{4}-\d\d-\d\d /i;

/** The job that the session is a run of. */
function jobOf(session) {
  if (!session.tree) return JOB_NAMED.map((re) => re.exec(session.messages[0]?.text)?.[1]).find(Boolean) ?? null;
  const found = JOB_STARTED.exec(opening(session)?.text);
  return found?.[1] ?? found?.[2] ?? null;
}

/** A session that lists leave out: no job, and nothing in it but commands and a few words. */
const isJunk = (session, job) => !job && session.messages.filter(isReal).every(({ text }) => text.length < 30 || /^\/[\w:-]+\s.{0,80}$/s.test(text));

const folderExists = new Map();
/** The folder a session worked in; the one of its file when no record names it. */
function folderOf(session, file) {
  const { cwd } = session;
  if (!cwd) return { cwd: path.dirname(file), cwdExists: false };
  if (!folderExists.has(cwd)) folderExists.set(cwd, fs.existsSync(cwd));
  return { cwd, cwdExists: folderExists.get(cwd) };
}

// ---- The quick list ----

function readBeginning(file, bytes) {
  const session = newSession({ tree: false, whole: false });
  for (const line of shared.readHead(file, bytes) ?? []) {
    const record = recordOn(line);
    if (record !== undefined) take(session, record);
  }
  return session;
}

/** The beginning of a file up to its first message, read in larger pieces while there is none. */
function readToOpening(file, size) {
  let session;
  for (const bytes of [HEAD_BYTES, LONG_HEAD_BYTES, MOST_HEAD_BYTES]) {
    session = readBeginning(file, Math.min(bytes, size));
    if (opening(session) || bytes >= size) break;
  }
  return session;
}

function listRow(file) {
  const stat = fs.statSync(file);
  const session = withFile(file, (fd) => {
    const beginning = readToOpening(fd, stat.size);
    if (beginning.sessionId) beginning.newName = nameAtEnd(fd, stat.size) || beginning.newName;
    return beginning;
  });
  if (!session.sessionId) return null;
  const job = jobOf(session);
  return {
    sessionId: session.sessionId,
    ...folderOf(session, file),
    startTime: session.startTime,
    mtime: stat.mtime.toISOString(),
    sizeBytes: stat.size,
    model: session.model,
    startedBy: starterOf(session),
    ranIn: shared.ranIn(session.program),
    label: labelOf(session),
    job,
    isJunk: isJunk(session, job),
  };
}

// ---- The tree ----

/** Runs `read` for a file and counts it when it is there and can't be opened. Null for a file that is gone. */
function countingUnreadable(file, count, read) {
  try {
    return read();
  } catch {
    if (shared.unreadable(file)) count.unreadable++;
    return null;
  }
}

const isAnswer = (record) => record.type === 'assistant' && !record.isApiErrorMessage && record.message?.model !== '<synthetic>';
const isTyped = (record) => {
  if (record.type !== 'user' || record.isCompactSummary || !record.message) return false;
  const typed = claudeTyped(record);
  return !!typed && !typed.command;
};

function sessionInTree({ id, file }, children, count) {
  const stat = fs.statSync(file);
  const session = newSession({ tree: true, whole: false });
  let isReadable = false;
  let hasBegun = false;
  for (const record of recordsFrom(file, stat.size, () => !hasBegun)) {
    isReadable = true;
    take(session, record);
    hasBegun ||= !record.isSidechain && (isAnswer(record) || isTyped(record));
  }
  if (!isReadable && stat.size) count.broken++;
  if (!hasBegun && !children.length) return null;
  session.newName = withFile(file, (fd) => nameAtEnd(fd, stat.size)) || session.newName;
  const row = {
    label: labelOf(session), job: jobOf(session), startedBy: starterOf(session), ranIn: shared.ranIn(session.program),
    startTime: session.startTime, mtime: stat.mtime.toISOString(),
  };
  return shared.treeRow(row, id, file, children);
}

/** What the harness wrote beside the file of a subagent. */
function metaOf(file) {
  try {
    return JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')) ?? {};
  } catch {
    return {};
  }
}

function subagentTitle(meta, task) {
  const description = withoutT3Note(textOr(meta.description, ''));
  if (description.trim()) return shared.titleOf(description);
  if (task && withoutT3Note(task.text)) return messageTitle(task);
  return shared.titleOf(textOr(meta.agentType, NO_TITLE));
}

function outcomeOf(meta, last) {
  if (meta.finished !== true || !last) return null;
  if (last.isApiErrorMessage) return 'failed';
  return last.type === 'assistant' && last.message?.stop_reason === 'end_turn' ? 'done' : null;
}

function subagentInTree(file, count) {
  const stat = fs.statSync(file);
  if (!stat.size) return null;
  let startedAt = null;
  let task = null;
  let isAnswered = false;
  let isReadable = false;
  for (const record of recordsFrom(file, stat.size, () => !task && !isAnswered)) {
    isReadable = true;
    if (record.type !== 'custom-title') startedAt ??= textOr(record.timestamp, null);
    if (record.type === 'user' && !record.isMeta && record.message) task ??= userMessage(record, true);
    isAnswered ||= record.type === 'assistant';
  }
  if (!isReadable) count.broken++;
  const meta = metaOf(file);
  const last = shared.readTail(file, stat.size).find((record) => record.type === 'user' || record.type === 'assistant');
  return {
    id: path.basename(file, '.jsonl'),
    title: subagentTitle(meta, task),
    startedAt,
    lastAt: textOr(last?.timestamp, stat.mtime.toISOString()),
    outcome: outcomeOf(meta, last),
    file,
    bytes: stat.size,
    mtimeMs: stat.mtimeMs,
  };
}

function tree() {
  const count = { unreadable: 0, broken: 0 };
  const rows = [];
  for (const { files, sessionDirs } of projectFolders(count)) {
    for (const session of files) {
      if (!/^(?!agent-)[\w-]+$/.test(session.id)) continue;
      const dir = session.file.slice(0, -'.jsonl'.length);
      const children = !sessionDirs.includes(dir) ? [] : subagentFiles(dir, count)
        .map((file) => countingUnreadable(file, count, () => subagentInTree(file, count))).filter(Boolean);
      const row = countingUnreadable(session.file, count, () => sessionInTree(session, children, count));
      if (row) rows.push(row);
    }
  }
  return { rows, ...count };
}

// ---- A whole file, for the search and --detail ----

/** Reads a file to its end, or until `each` answers false; `each` gets every record that is not passed over, and what is known so far. */
async function readWhole(file, options, each) {
  const session = newSession({ tree: options.tree, whole: true });
  const counts = {
    totalLines: 0, userMessageCount: 0, assistantMessageCount: 0, turnCount: 0, toolUseCount: 0, errorCount: 0, sidechainCount: 0, compactionCount: 0,
  };
  const replies = new Map();
  let costUSD = 0;
  for await (const line of shared.linesOf(file)) {
    if (!/\S/.test(line)) continue;
    counts.totalLines++;
    const record = recordOn(line);
    if (record === undefined) continue;
    if (isCompaction(record)) counts.compactionCount++;
    if (!take(session, record)) continue;

    if (record.isSidechain) counts.sidechainCount++;
    if (typeof record.costUSD === 'number') costUSD += record.costUSD;
    if (record.type === 'user' && record.message) counts.userMessageCount++;
    if (record.type === 'user' && (record.toolUseResult?.is_error || textOr(record.toolUseResult?.stderr, '').trim())) counts.errorCount++;
    if (record.type === 'assistant' && record.message) {
      counts.assistantMessageCount++;
      counts.toolUseCount += blocksOf(record, 'tool_use').length;
      noteUsage(replies, record);
    }
    if (each(record, session) === false) break;
  }
  return { session, counts, tokens: tokensOf(replies), costUSD };
}

const blocksOf = (record, type) => (Array.isArray(record.message?.content) ? record.message.content.filter((block) => block?.type === type) : []);

/**
 * Keeps the token use of a reply. Claude Code writes one record for each block of a reply, all with the id of the
 * message (else of the request), and a later one holds the newer counts. A record with neither id counts by itself.
 */
function noteUsage(replies, record) {
  const id = record.message.id || record.requestId || Symbol('no id');
  let use = replies.get(id);
  if (!use) replies.set(id, (use = { input: 0, output: 0, cacheCreation: 0, cacheRead: 0 }));
  const usage = record.message.usage;
  if (!usage) return;
  if (typeof usage.input_tokens === 'number') use.input = usage.input_tokens;
  if (typeof usage.output_tokens === 'number') use.output = usage.output_tokens;
  if (typeof usage.cache_creation_input_tokens === 'number') use.cacheCreation = usage.cache_creation_input_tokens;
  if (typeof usage.cache_read_input_tokens === 'number') use.cacheRead = usage.cache_read_input_tokens;
}

function tokensOf(replies) {
  const tokens = { input: 0, output: 0, cacheCreation: 0, cacheRead: 0, total: 0 };
  for (const { input, output, cacheCreation, cacheRead } of replies.values()) {
    tokens.input += input;
    tokens.output += output;
    tokens.cacheCreation += cacheCreation;
    tokens.cacheRead += cacheRead;
    tokens.total += input + output + cacheCreation + cacheRead;
  }
  return tokens;
}

/** The fields that a row of the search and --detail share. `calls`: toolCalls and toolSummary, for --detail. */
function wholeRow(file, stat, { session, counts, tokens, costUSD }, latestCalls, calls = {}) {
  const job = jobOf(session);
  return {
    sessionId: session.sessionId,
    ...folderOf(session, file),
    job,
    ...calls,
    blockedCount: [...latestCalls.values()].filter((call) => call.blocked).length,
    startTime: session.startTime,
    endTime: session.endTime,
    mtime: stat.mtime.toISOString(),
    sizeBytes: stat.size,
    ...counts,
    model: session.model,
    tokens,
    costUSD,
    startedBy: starterOf(session),
    ranIn: shared.ranIn(session.program),
    label: labelOf(session),
    isJunk: isJunk(session, job),
  };
}

// ---- Tool calls ----

const MAIN_INPUTS = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt'];
const INPUT_CHARS = 1200;
const RESULT_CHARS = 8000;
const LISTED_CALLS = 400;

/** What a call was asked to do, in one line. */
function inputText(input) {
  if (!input || typeof input !== 'object') return '';
  const main = MAIN_INPUTS.map((name) => input[name]).find((value) => value && String(value));
  const text = String(main ?? Object.values(input).find((value) => textOr(value, '')) ?? '');
  return maskedLines(shared.maskedData(text)).slice(0, INPUT_CHARS);
}

const REFUSED = [
  /^PreToolUse:\S+ hook /i,
  /^Claude Code's [\w\s]{1,60} denied this /i,
  /permission for this action was denied|doesn't want to proceed with this tool use|haven't granted|requested permissions to use/i,
];
/** Somebody or a rule did not let the call run. The output of a command that ran may hold the same words. */
const isRefusal = (text) => !/^Exit code \d/i.test(text) && REFUSED.some((re) => re.test(text));

/** Every call of a session, and the latest one of each id: a result belongs to that one. Calls without an id count as one. */
const newCalls = () => ({ all: [], latest: new Map() });

function addCall(calls, block, about) {
  const call = { id: block.id, name: textOr(block.name, '?'), ...about, error: false, blocked: false };
  calls.all.push(call);
  calls.latest.set(block.id, call);
  return call;
}

function addResult(calls, block, withText) {
  const call = calls.latest.get(block.tool_use_id);
  if (!call) return;
  call.error = block.is_error === true;
  const texts = call.error ? textsIn(block.content) : [];
  call.blocked = call.error && isRefusal(oneLine(texts.join(' ')));
  if (call.error && withText) call.result = oneLine(maskedTogether(texts)).slice(0, RESULT_CHARS);
}

function listedCalls({ all, latest }) {
  const later = new Set(all.slice(LISTED_CALLS));
  return [...all.slice(0, LISTED_CALLS), ...[...latest.values()].filter((call) => later.has(call) && shared.wentWrong(call))];
}

function summaryOf({ latest }) {
  const byName = new Map();
  for (const { name, error, blocked } of latest.values()) {
    if (!byName.has(name)) byName.set(name, { name, count: 0, errors: 0, blocked: 0 });
    const sum = byName.get(name);
    sum.count++;
    if (error) sum.errors++;
    if (blocked) sum.blocked++;
  }
  return [...byName.values()].sort((a, b) => b.blocked - a.blocked || b.count - a.count);
}

// ---- The search ----

/** What of a user record is searched: more than a person typed, but not what a shell printed. */
function searchedText(record) {
  if (record.isMeta) return '';
  const typed = claudeTyped(record);
  if (typed?.shell) return typed.text;
  const text = textBlocks(record.message.content).replace(INJECTED_BLOCKS, '');
  return /^\s*<bash-/i.test(text) ? '' : text;
}

function searchRecord(search, record) {
  if (record.type === 'user' && record.message) {
    shared.searchChunk(search, 'you', searchedText(record));
    for (const block of blocksOf(record, 'tool_result')) shared.searchChunk(search, 'tool output', textsIn(block.content).join(' '));
  }
  if (record.type !== 'assistant' || !Array.isArray(record.message?.content)) return;
  for (const block of record.message.content) {
    if (block?.type === 'text') shared.searchChunk(search, 'claude', textOr(block.text, ''));
    if (block?.type === 'tool_use') shared.searchChunk(search, 'tool input', JSON.stringify(block.input), () => JSON.stringify(shared.maskedIn(block.input)));
  }
}

async function searchRow(file, options) {
  const stat = await fs.promises.stat(file);
  const search = shared.newSearch(options.filterTerms);
  const calls = newCalls();
  let isWanted = null; // not known before the first message
  const whole = await readWhole(file, options, (record, session) => {
    if (isWanted === null && opening(session)) isWanted = shared.wantedBy(starterOf(session), options.by);
    if (isWanted === false) return false;
    for (const block of blocksOf(record, 'tool_use')) if (record.type === 'assistant') addCall(calls, block);
    for (const block of blocksOf(record, 'tool_result')) if (record.type === 'user') addResult(calls, block, false);
    searchRecord(search, record);
    return true;
  });
  const result = shared.searchResult(search);
  return isWanted === false || !result ? null : { ...wholeRow(file, stat, whole, calls.latest), search: result };
}

// ---- One session in full ----

const EVENT_CHARS = 400;
const MESSAGE_CHARS = 500;
const MATCH_CHARS = 2000;

/** The events on a user record: ended tasks, notices of the harness, and an interrupt. */
function eventsIn(text, timestamp) {
  const events = [];
  for (const [, inside] of text.matchAll(/<task-notification\b[^>]*>([\s\S]*?)(?:<\/task-notification>|$)/g)) {
    const field = (name) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(inside)?.[1].trim();
    const masked = (name) => (field(name) === undefined ? undefined : maskSecrets(field(name)));
    const number = (name) => (field(name) && Number.isFinite(Number(field(name))) ? Number(field(name)) : undefined);
    events.push({
      role: 'event', kind: 'task', timestamp, summary: masked('summary'), status: masked('status'), taskType: masked('task-type'),
      toolUses: number('tool_uses'), tokens: number('subagent_tokens') ?? number('total_tokens'), durationMs: number('duration_ms'),
    });
  }
  for (const [, taskType, inside] of text.matchAll(/<(ci-monitor-event|side-sessions-event)\b[^>]*>([\s\S]*?)(?:<\/\1>|$)/g)) {
    const summary = shared.maskedWithoutTags(inside, /<[^<>]*>/g).slice(0, EVENT_CHARS);
    events.push({ role: 'event', kind: 'notice', timestamp, taskType, summary });
  }
  if (/^\[Request interrupted by user[^\]]*\]$/.test(text.replace(INJECTED_BLOCKS, '').trim())) events.push({ role: 'event', kind: 'interrupted', timestamp });
  return events;
}

/** What a user record adds to the timeline; everything it adds ends the reply before it. */
function userEntries(record) {
  const timestamp = textOr(record.timestamp, null);
  if (record.isCompactSummary) return [{ role: 'compact', timestamp }];
  if (!record.message) return [];
  const entries = eventsIn(textBlocks(record.message.content), timestamp);
  const typed = claudeTyped(record);
  if (typed) entries.push({ role: 'user', timestamp, ...(typed.command && { command: true }), ...shared.spokenPart(typed.text) });
  return entries;
}

/** Adds the texts and calls of an assistant record to the reply at the end of the timeline, or to a new one. */
function addToReply(timeline, record, callOf, tree) {
  const timestamp = textOr(record.timestamp, null);
  const partsOfReply = () => {
    if (timeline.at(-1)?.role !== 'assistant') timeline.push({ role: 'assistant', timestamp, parts: [] });
    return timeline.at(-1).parts;
  };
  for (const block of Array.isArray(record.message?.content) ? record.message.content : []) {
    if (block?.type === 'text' && textOr(block.text, '').trim()) {
      partsOfReply().push({ type: 'text', ...(tree && { timestamp }), ...shared.spokenPart(block.text, true) });
    } else if (block?.type === 'tool_use') {
      const parts = partsOfReply();
      // Without a prototype, since a tool may be called "constructor".
      if (parts.at(-1)?.type !== 'tools') parts.push({ type: 'tools', calls: Object.create(null) });
      const [run, call] = [parts.at(-1), callOf.get(block)];
      run.calls[call.name] = (run.calls[call.name] ?? 0) + 1;
      if (tree) shared.intoRun(run, call);
    }
  }
}

function shownMessages(messages, terms) {
  return messages.map((message) => {
    const content = shown(message);
    const lower = content.toLowerCase();
    const isMatching = terms.length > 0 && terms.every((term) => lower.includes(term)) && isCleanContent(message.text, message.isMeta);
    return { timestamp: message.timestamp, content, isMeta: message.isMeta, isMatching };
  });
}

/** The file of `--detail <id>`, and for a subagent the id of its session. */
function findSession({ detailId, tree }) {
  const count = { unreadable: 0 };
  const folders = projectFolders(count);
  if (tree && detailId.startsWith('agent-')) {
    const parents = new Map();
    for (const dir of folders.flatMap((folder) => folder.sessionDirs)) {
      for (const file of subagentFiles(dir, count)) if (path.basename(file, '.jsonl') === detailId) parents.set(file, path.basename(dir));
    }
    const file = shared.newestOf([...parents.keys()]);
    if (file) return { file, parent: parents.get(file) };
  }
  const files = folders.flatMap((folder) => folder.files).filter(({ id }) => id === detailId).map(({ file }) => file);
  const file = tree ? shared.newestOf(files) : files[0];
  if (!file) throw new Refusal(2, `Session ${detailId} not found under ${PROJECTS}`);
  return { file, parent: null };
}

async function detail(options) {
  const { detailId, tree, filterTerms } = options;
  const { file, parent } = findSession(options);
  const stat = fs.statSync(file);
  const calls = newCalls();
  const timeline = [];
  const whole = await readWhole(file, options, (record) => {
    const callOf = new Map();
    if (record.type === 'assistant') {
      const about = { timestamp: textOr(record.timestamp, null), sidechain: !!record.isSidechain };
      for (const block of blocksOf(record, 'tool_use')) callOf.set(block, addCall(calls, block, { input: inputText(block.input), ...about }));
    }
    if (record.type === 'user') for (const block of blocksOf(record, 'tool_result')) addResult(calls, block, true);
    // The lines of its subagents stand in an old session's own file; they are no part of the talk.
    if (record.isSidechain && !parent) return;
    if (record.type === 'user') timeline.push(...userEntries(record));
    if (record.type === 'assistant') addToReply(timeline, record, callOf, tree);
  });
  const { session, counts } = whole;
  if (!session.sessionId) throw new Refusal(2, `Failed to read session ${detailId}`);
  counts.turnCount = timeline.filter((entry) => entry.role === 'user').length;

  const row = wholeRow(file, stat, whole, calls.latest, { toolCalls: listedCalls(calls), toolSummary: summaryOf(calls) });
  if (tree) row.sessionId = detailId;
  if (parent) Object.assign(row, { startedBy: 'agent', label: subagentTitle(metaOf(file), opening(session)) });
  const userMessages = shownMessages(session.messages, filterTerms);
  const topics = shared.topWords(session.messages.flatMap((message, i) => (isReal(message) ? [withoutT3Note(userMessages[i].content)] : [])));
  return {
    ...row,
    userMessages: userMessages.map((message) => ({ ...message, content: message.content.slice(0, message.isMatching ? MATCH_CHARS : MESSAGE_CHARS) })),
    messages: shared.capTimeline(timeline),
    ...(tree && { parent }),
    topics,
  };
}

// ---- The program ----

async function answer(options) {
  if (options.detailId) return detail(options);
  if (options.tree) return tree();
  const files = projectFolders({ unreadable: 0 }).flatMap((folder) => folder.files).map(({ file }) => file);
  const isSearch = options.filterTerms.length > 0;
  const rows = isSearch
    ? await shared.processInChunks(files, options.concurrency, (file) => searchRow(file, options))
    : await shared.processInChunks(files, 1, async (file) => listRow(file));
  return shared.finishList(rows, options, isSearch);
}

async function main() {
  const options = shared.parseArgs(process.argv.slice(2));
  try {
    const found = await answer(options);
    process.stdout.write(`${JSON.stringify(found, null, options.tree && !options.detailId ? 0 : 2)}\n`);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    process.stderr.write(`${error.message}\n`);
    process.exitCode = error.code;
  }
}

main();
