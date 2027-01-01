#!/usr/bin/env node
// Reads the sessions that Codex writes to <home>/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl and prints JSON: the
// list, a search (--filter), all sessions with their subagents (--tree) or one in full (--detail <id>). The home is
// CODEX_HOME or ~/.codex. It only reads, and keeps nothing. lib/data/sessions.ts starts it.
//
// List and tree read the beginning and the end of each file, so that they stay quick with a thousand sessions; the
// search and --detail go through a file line by line.

const fs = require('fs');
const os = require('os');
const path = require('path');
const shared = require('./sessions-shared.cjs');
const { codexTyped, messageText } = require('./sessions-said.cjs');
const { linesFrom, recordOn, textOr, numberIn, wordFinder, newCalls, addCall, addFailure, summaryOf, addToRun, Refusal, run } = require('./sessions-calls.cjs');

const { maskSecrets, maskedData, maskedLines, oneLine, withoutT3Note } = shared;

const HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const SESSIONS = path.join(HOME, 'sessions');
const HEAD_BYTES = 262_144;
const TAIL_BYTES = 65_536;
const NO_TITLE = '(empty session)';

const objectOr = (value, other) => (value && typeof value === 'object' && !Array.isArray(value) ? value : other);

// ---- The files ----

const FOLDER_DEPTH = 4;

/** The files of all sessions. `count.unreadable` counts the folders that are there and can't be opened. */
function sessionFiles(count = { unreadable: 0 }) {
  if (!fs.existsSync(SESSIONS)) throw new Refusal(1, `Cannot read ${SESSIONS}: no such folder`);
  const below = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      if (error.code !== 'ENOENT') count.unreadable++;
      return [];
    }
    return entries.flatMap((entry) => {
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) return depth < FOLDER_DEPTH ? below(at, depth + 1) : [];
      return entry.isFile() && /^rollout-.*\.jsonl$/s.test(entry.name) ? [at] : [];
    });
  };
  return below(SESSIONS, 0);
}

/** The names that the threads got, by the id of their session. */
function threadNames() {
  let text = '';
  try {
    text = fs.readFileSync(path.join(HOME, 'session_index.jsonl'), 'utf8');
  } catch { /* no thread has a name */ }
  const names = new Map();
  for (const record of text.split('\n').map(recordOn)) {
    const name = textOr(record?.thread_name, '').trim();
    if (name) names.set(record.id, name);
  }
  return names;
}

/** The last bytes of a file, from its end to its beginning line by line. The first line may be cut. */
function lastLines(file, size) {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(Math.min(size, TAIL_BYTES));
    const filled = fs.readSync(fd, buffer, 0, buffer.length, size - buffer.length);
    return buffer.toString('utf8', 0, filled).split('\n').reverse();
  } finally {
    fs.closeSync(fd);
  }
}

// ---- What the records say ----

const CALLS = new Set(['function_call', 'custom_tool_call', 'web_search_call', 'tool_search_call']);
const ANSWERS = new Set(['function_call_output', 'custom_tool_call_output', 'tool_search_output']);

const payloadOf = (record) => objectOr(record.payload, {});

/** What the records of one file say together; take() reads them in order. `tree`: with --tree, where copied history doesn't count. */
const newSession = (tree) => ({ tree, meta: null, typed: [], opening: '', hasAssistant: false, firstModel: null, lastModel: null });

const idOf = ({ meta }) => textOr(meta?.id, textOr(meta?.session_id, ''));
const isSubagent = ({ meta }) => !!objectOr(meta?.source, {}).subagent;
/** What Codex noted about the start of a subagent. */
const spawnOf = ({ meta }) => objectOr(objectOr(objectOr(meta?.source, {}).subagent, {}).thread_spawn, {});
const parentOf = (session) => textOr(session.meta?.parent_thread_id, textOr(spawnOf(session).parent_thread_id, null));
const nicknameOf = (session) => (isSubagent(session) ? textOr(session.meta.agent_nickname, textOr(spawnOf(session).agent_nickname, '')) : '');

/** Takes in one record. False for one that is a copy of the parent's. */
function take(session, record) {
  if (session.tree && typeof record.ordinal === 'number' && record.ordinal < (numberIn(session.meta?.subagent_history_start_ordinal) ?? -Infinity)) return false;
  const payload = payloadOf(record);
  if (record.type === 'session_meta') session.meta ??= payload;
  if (record.type === 'turn_context') {
    if (textOr(payload.model, '')) session.lastModel = maskSecrets(payload.model);
    session.firstModel ??= session.lastModel;
  }
  if (record.type !== 'response_item') return true;
  if (payload.type === 'message' && payload.role === 'user') {
    const whole = messageText(payload.content);
    const text = codexTyped(whole);
    if (text !== null) {
      if (!session.typed.length) session.opening = whole.trim();
      session.typed.push({ timestamp: textOr(record.timestamp, null), text });
    }
  }
  session.hasAssistant ||= /_call$/.test(payload.type) || payload.type === 'reasoning' || (payload.type === 'message' && payload.role === 'assistant');
  return true;
}

const starterOf = (session) => (isSubagent(session) || session.meta.thread_source === 'subagent' ? 'agent' : shared.startedBy(session.opening));

function labelOf(session, name) {
  const given = withoutT3Note(shared.maskedWithoutTags(name ?? '', /<\/?[\w-]+>/g)).trim();
  if (given) return shared.titleOf(given);
  const texts = session.typed.map(({ text }) => withoutT3Note(text).trim()).filter(Boolean);
  const good = texts.filter((text) => text.length >= 4).slice(0, 5).filter((text) => text.length >= 30 && /\s/.test(text));
  const chosen = good.find((text) => good.every((other) => other.length <= text.length)) ?? texts[0];
  if (chosen) return shared.titleInOneLine(chosen);
  return (session.tree && shared.titleOf(nicknameOf(session))) || NO_TITLE;
}

/** A session that lists leave out. */
const isJunk = (session, name) => isSubagent(session) || (!name && session.typed.every(({ text }) => text.length < 4));

const folderExists = new Map();
/** The folder a session worked in; the one of its file when no record names it. */
function folderOf({ meta }, file) {
  const cwd = textOr(meta.cwd, '');
  if (!cwd) return { cwd: path.dirname(file), cwdExists: false };
  if (!folderExists.has(cwd)) folderExists.set(cwd, fs.existsSync(cwd));
  return { cwd, cwdExists: folderExists.get(cwd) };
}

/** The fields that every row begins with. */
function firstFields(session, file, mtime, sizeBytes) {
  const { originator, timestamp } = session.meta;
  const nickname = nicknameOf(session);
  return {
    sessionId: idOf(session),
    ...folderOf(session, file),
    originator: typeof originator === 'string' ? maskSecrets(originator) : null,
    startedBy: starterOf(session),
    ranIn: shared.ranIn(originator),
    ...(isSubagent(session) && { subagent: true }),
    ...(nickname && { agentNickname: maskSecrets(nickname) }),
    startTime: textOr(timestamp, null),
    mtime,
    sizeBytes,
  };
}

// ---- The quick list and the tree ----

/** The beginning of a line with the answer of a tool. It is most of a file and tells the list nothing, so it is not parsed. */
const TOOL_ANSWER = /^\{"timestamp":"[^"]*",(?:"ordinal":\d+,)?"type":"response_item","payload":\{"type":"\w+_output"/;

/** The session as far as the beginning of its file tells it. Null when that names no session. */
function readBeginning(file, size, tree) {
  const head = shared.readHead(file, HEAD_BYTES);
  if (!head) throw new Error('unreadable');
  const session = newSession(tree);
  const takeLine = (line) => {
    try {
      const record = TOOL_ANSWER.test(line) ? null : recordOn(line);
      if (record) take(session, record);
    } catch { /* one odd line must not cost the session */ }
  };
  head.forEach(takeLine);
  if (!idOf(session)) return null;
  const hasBegun = () => session.typed.length > 0 || session.hasAssistant;
  if (size < HEAD_BYTES || isSubagent(session) || hasBegun()) return session;
  let place = 0;
  for (const line of linesFrom(file)) {
    if (place++ < head.length) continue;
    takeLine(line);
    if (hasBegun()) break;
  }
  return session;
}

const isTime = (text) => !Number.isNaN(Date.parse(text));
const inUsualForm = (time) => new Date(time).toISOString();

/** The last time that a record says, or else that of the file: moving a workspace writes every file anew. */
function lastActivity(lines, stat) {
  for (const line of lines) {
    const own = /^\s*\{\s*"timestamp"\s*:\s*"([^"]*)"/.exec(line)?.[1];
    const time = isTime(own) ? own : /"timestamp"\s*:\s*"(\d{4}-\d\d-\d\dT[^"]*)"/.exec(line)?.[1];
    if (isTime(time)) return inUsualForm(time);
  }
  return stat.mtime.toISOString();
}

function listRow(file, names) {
  const stat = fs.statSync(file);
  const session = readBeginning(file, stat.size, false);
  if (!session) return null;
  const name = names.get(idOf(session));
  return {
    ...firstFields(session, file, lastActivity(lastLines(file, stat.size), stat), stat.size),
    model: session.firstModel,
    label: labelOf(session, name),
    job: null,
    isJunk: isJunk(session, name) && (isSubagent(session) || stat.size <= HEAD_BYTES),
  };
}

const TURN_EVENTS = new Set(['task_started', 'task_complete', 'turn_aborted']);

/** How the last turn of a session ended. */
function outcomeOf(lines) {
  for (const line of lines) {
    if (!line.includes('"event_msg"')) continue;
    const record = recordOn(line);
    const { type, error } = record?.type === 'event_msg' ? payloadOf(record) : {};
    if (TURN_EVENTS.has(type)) return type !== 'task_complete' ? null : error ? 'failed' : 'done';
  }
  return null;
}

/** The same text, without the long one that it was cut from: V8 keeps that for as long as the piece is there. */
const unshared = (text) => Buffer.from(text, 'utf16le').toString('utf16le');

/** What the tree has to know of a file, and nothing more, since it holds this of every session at once. Null for one that holds no session that can be told; `count` says why. */
function sessionInTree(file, names, count) {
  try {
    const stat = fs.statSync(file);
    if (!stat.size) return null;
    const session = readBeginning(file, stat.size, true);
    if (!session) {
      count.broken++;
      return null;
    }
    const lines = lastLines(file, stat.size);
    const name = names.get(idOf(session));
    return {
      id: idOf(session), file, bytes: stat.size, mtimeMs: stat.mtimeMs, parent: parentOf(session), isSubagent: isSubagent(session),
      isGuardian: session.meta.thread_source === 'guardian_review', outcome: outcomeOf(lines),
      about: {
        label: unshared(labelOf(session, name)), job: null, startedBy: starterOf(session), ranIn: shared.ranIn(session.meta.originator),
        startTime: textOr(session.meta.timestamp, null), mtime: lastActivity(lines, stat),
      },
      isWorthARow: !!name || session.typed.length > 0 || session.hasAssistant || stat.size > HEAD_BYTES,
    };
  } catch {
    if (shared.unreadable(file)) count.unreadable++;
    return null;
  }
}

/** The session at the top of the line of parents, or null: a parent is missing, or the line is a ring. */
function topOf(one, byId) {
  const seen = new Set();
  let at = one;
  while (at?.parent && !seen.has(at)) {
    seen.add(at);
    at = byId.get(at.parent);
  }
  return at && !at.parent && !at.isSubagent ? at : null;
}

const childRow = ({ id, file, bytes, mtimeMs, outcome, about }) => ({
  id, title: about.label, startedAt: about.startTime, lastAt: about.mtime, outcome, file, bytes, mtimeMs,
});

function tree() {
  const count = { unreadable: 0, broken: 0 };
  const names = threadNames();
  const byId = new Map();
  for (const file of sessionFiles(count)) {
    const one = sessionInTree(file, names, count);
    if (one && !(byId.get(one.id)?.mtimeMs >= one.mtimeMs)) byId.set(one.id, one);
  }

  const childrenOf = new Map();
  for (const one of byId.values()) {
    const top = topOf(one, byId);
    // Codex's own check of a command is no work of the session.
    if (top && top !== one && !one.isGuardian) childrenOf.set(top, [...(childrenOf.get(top) ?? []), childRow(one)]);
  }
  const rows = [...byId.values()].flatMap((one) => {
    const children = childrenOf.get(one) ?? [];
    if (topOf(one, byId) !== one || !(one.isWorthARow || children.length)) return [];
    try {
      return [shared.treeRow(one.about, one.id, one.file, children)];
    } catch {
      return []; // the file is gone since
    }
  });
  return { rows, ...count };
}

// ---- Tool calls ----

const INPUT_CHARS = 1200;
const RESULT_CHARS = 1200;
const MAIN_ARGUMENTS = ['command', 'cmd', 'path', 'query', 'expr', 'url'];

/** What a value says in words: a text, or a list joined by blanks. */
const wordsOf = (value) => (Array.isArray(value) ? value.join(' ') : textOr(value, ''));

/** What a call was asked to do, as it stands in the record. */
function rawInput(payload) {
  if (payload.type === 'web_search_call') {
    const { query, queries, url } = objectOr(payload.action, {});
    return textOr(query, '') || (Array.isArray(queries) ? queries.join(' | ') : '') || textOr(url, '');
  }
  if (typeof payload.input === 'string') return payload.input;
  if (typeof payload.arguments !== 'string') return '';
  const given = recordOn(payload.arguments) ?? {};
  return MAIN_ARGUMENTS.map((name) => wordsOf(given[name])).find(Boolean)
    ?? Object.values(given).find((value) => textOr(value, '')) ?? payload.arguments;
}

function toolName({ type, name, namespace }) {
  if (type === 'web_search_call') return 'web_search';
  const own = textOr(name, '').replace(/^_+/, '') || type;
  return textOr(namespace, '') ? `${namespace}__${own}` : own;
}

function answerText(output) {
  if (typeof output === 'string') return output;
  if (Array.isArray(output)) return output.map((part) => part?.text).filter((text) => typeof text === 'string').join('\n');
  return output ? JSON.stringify(output) : '';
}

/** How an answer begins when Codex did not carry a call out. Such an answer has no exit code. */
const NOT_RUN = /^\s*(?:Script failed|apply_patch verification failed|failed to parse function arguments|unsupported call|aborted before dispatch|aborted by user|exec_command failed|(?:patch|exec|exec_command|exec command) rejected)\b/i;
const REFUSED = /rejected by user|rejected: blocked by|rejected: writing outside|rejected\([^)]{0,40}approval/i;
const EXIT_CODES = [/Exit code:\s*(-?\d+)/, /"exit_code"\s*:\s*(-?\d+)/];
const EXIT_CODE_WITHIN = 600;
const REFUSAL_WITHIN = 4000;

function exitCode(text) {
  for (const pattern of EXIT_CODES) {
    const found = pattern.exec(text.slice(0, 2 * EXIT_CODE_WITHIN));
    if (found && found.index + found[0].length <= EXIT_CODE_WITHIN) return found[1];
  }
  return '0';
}

/** A rule or a person refused the call. What a script printed before its error can quote anything, so it is not looked at. */
function isRefused(text) {
  if (!/^\s*Script failed/i.test(text)) return REFUSED.test(text.slice(0, REFUSAL_WITHIN));
  const from = text.lastIndexOf('\nScript error:') + 1;
  return from > 0 && REFUSED.test(text.slice(from, from + REFUSAL_WITHIN));
}

/** What an answer says about a call that went wrong; null when it went well. */
function failureIn(text) {
  const isNotRun = NOT_RUN.test(text);
  if (!isNotRun && exitCode(text) === '0') return null;
  return { blocked: isNotRun && isRefused(text), result: maskedLines(maskedData(text)).slice(0, RESULT_CHARS) };
}

// ---- A whole file, for the search and --detail ----

function tokensIn(usage) {
  const count = (name) => numberIn(usage?.[name]) ?? 0;
  const [input, cached, output] = [count('input_tokens'), count('cached_input_tokens'), count('output_tokens')];
  return { input: Math.max(0, input - cached), output, cacheRead: cached, total: count('total_tokens') || input + output };
}

/**
 * Reads a file to its end. `each` gets what a record adds: { typed } a message of the person, { said } a text of the
 * assistant, { call }, { answer } the text of a tool, { added } what Codex added as a message of the person,
 * { compacted } or { interrupted }. It ends the reading with false. `isNeeded`: whether the input of a call is.
 */
async function readWhole(file, { tree }, each, isNeeded = () => true) {
  const session = newSession(tree);
  const calls = newCalls();
  const open = new Map();
  const counts = { endTime: null, totalLines: 0, assistantMessageCount: 0, compactionCount: 0 };
  let usage = null;

  const added = (record) => {
    const payload = payloadOf(record);
    const timestamp = textOr(record.timestamp, null);
    if (record.type === 'compacted') {
      counts.compactionCount++;
      return { compacted: true, timestamp };
    }
    if (record.type === 'event_msg') {
      if (payload.type === 'token_count') usage = objectOr(payload.info?.total_token_usage, usage);
      return payload.type === 'turn_aborted' ? { interrupted: true, timestamp } : null;
    }
    if (record.type !== 'response_item') return null;
    if (payload.type === 'message' && payload.role === 'assistant') {
      counts.assistantMessageCount++;
      return { said: messageText(payload.content), timestamp };
    }
    if (CALLS.has(payload.type)) {
      const id = textOr(payload.call_id, textOr(payload.id, `call-${calls.count + 1}`));
      const raw = rawInput(payload);
      const input = isNeeded(raw) ? maskedLines(maskedData(raw)).slice(0, INPUT_CHARS) : '';
      const one = addCall(calls, toolName(payload), { id, input, timestamp });
      if (textOr(payload.call_id, '')) open.set(payload.call_id, one);
      return { call: one.call, timestamp };
    }
    if (ANSWERS.has(payload.type)) {
      const answer = answerText(payload.output);
      const one = open.get(payload.call_id);
      open.delete(payload.call_id); // only the first answer counts
      const failure = one && failureIn(answer);
      if (failure) addFailure(calls, one, failure);
      return { answer, timestamp };
    }
    return payload.type === 'message' && payload.role === 'user' ? { added: messageText(payload.content), timestamp } : null;
  };

  for await (const line of shared.linesOf(file)) {
    if (!/\S/.test(line)) continue;
    counts.totalLines++;
    const record = recordOn(line);
    if (!record) continue;
    counts.endTime = textOr(record.timestamp, counts.endTime);
    const typedBefore = session.typed.length;
    if (!take(session, record)) continue;
    const what = session.typed.length > typedBefore ? { typed: session.typed.at(-1).text, timestamp: session.typed.at(-1).timestamp } : added(record);
    if (what && each(what, session) === false) return null;
  }
  return idOf(session) ? { session, calls, counts, tokens: tokensIn(usage) } : null;
}

/** The fields that a row of the search and --detail share. `parent` and `calls` are only for --detail. */
function wholeRow(file, stat, { session, calls, counts, tokens }, name, { parent, details } = {}) {
  const { endTime, totalLines, assistantMessageCount, compactionCount } = counts;
  return {
    ...firstFields(session, file, endTime ?? lastActivity(lastLines(file, stat.size), stat), stat.size),
    ...parent,
    job: null,
    endTime,
    totalLines,
    userMessageCount: session.typed.length,
    assistantMessageCount,
    turnCount: session.typed.length,
    toolUseCount: calls.count,
    errorCount: calls.errors,
    compactionCount,
    ...details,
    model: session.lastModel,
    tokens,
    label: labelOf(session, name),
    isJunk: isJunk(session, name),
  };
}

// ---- The search ----

async function searchRow(file, options, names) {
  const stat = await fs.promises.stat(file);
  const search = shared.newSearch(options.filterTerms);
  const isWanted = (session) => shared.wantedBy(starterOf(session), options.by);
  const whole = await readWhole(file, options, ({ typed, said, call, answer }, session) => {
    if (typed && session.typed.length === 1 && session.meta && !isWanted(session)) return false;
    shared.searchChunk(search, 'you', typed);
    shared.searchChunk(search, 'codex', said);
    shared.searchChunk(search, 'tool input', call?.input);
    shared.searchChunk(search, 'tool output', answer);
    return true;
  }, wordFinder(options.filterTerms));
  const result = whole && shared.searchResult(search);
  return result ? { ...wholeRow(file, stat, whole, names.get(idOf(whole.session))), search: result } : null;
}

// ---- One session in full ----

const EVENT_CHARS = 400;
const MESSAGE_CHARS = 500;
const MATCH_CHARS = 2000;

/** Adds to the timeline what a record adds. Everything the assistant does between two other entries is one entry. */
function addToTimeline(timeline, { typed, said, call, added, compacted, interrupted, timestamp }, tree) {
  const partsOfReply = () => {
    if (timeline.at(-1)?.role !== 'assistant') timeline.push({ role: 'assistant', timestamp, parts: [] });
    return timeline.at(-1).parts;
  };
  if (typed) timeline.push({ role: 'user', timestamp, ...shared.spokenPart(typed) });
  if (said?.trim()) partsOfReply().push({ type: 'text', ...(tree && { timestamp }), ...shared.spokenPart(said) });
  if (call) {
    const run = addToRun(partsOfReply(), call);
    if (tree) shared.intoRun(run, call);
  }
  if (compacted) timeline.push({ role: 'compact', timestamp });
  if (interrupted) timeline.push({ role: 'event', kind: 'interrupted', timestamp });
  const notice = /^\s*<subagent_notification>([\s\S]*?)(?:<\/subagent_notification>|$)/i.exec(added ?? '');
  if (notice) {
    const summary = shared.maskedWithoutTags(notice[1], /<[^<>]*>/g).slice(0, EVENT_CHARS);
    timeline.push({ role: 'event', kind: 'task', timestamp, taskType: 'subagent', summary });
  }
}

function findFile({ detailId, tree }) {
  const files = sessionFiles().filter((file) => path.basename(file).endsWith(`-${detailId}.jsonl`));
  const file = tree ? shared.newestOf(files) : files[0];
  if (!file) throw new Refusal(2, `Session ${detailId} not found under ${SESSIONS}`);
  return file;
}

async function detail(options) {
  const { detailId, tree, filterTerms } = options;
  const file = findFile(options);
  const stat = fs.statSync(file);
  const timeline = [];
  const whole = await readWhole(file, options, (what) => { addToTimeline(timeline, what, tree); });
  if (!whole) throw new Refusal(2, `Failed to read session ${detailId}`);

  const { session, calls } = whole;
  const contents = session.typed.map(({ text }) => maskedLines(text));
  const userMessages = session.typed.map(({ timestamp }, i) => {
    const lower = contents[i].toLowerCase();
    const isMatching = filterTerms.length > 0 && filterTerms.every((term) => lower.includes(term));
    return { timestamp, content: contents[i].slice(0, isMatching ? MATCH_CHARS : MESSAGE_CHARS), isMeta: false, isMatching };
  });
  return {
    ...wholeRow(file, stat, whole, threadNames().get(idOf(session)), {
      parent: tree && { parent: parentOf(session) },
      details: { toolCalls: calls.listed, toolSummary: summaryOf(calls) },
    }),
    userMessages,
    messages: shared.capTimeline(timeline),
    topics: shared.topWords(contents),
  };
}

// ---- The program ----

async function answer(options) {
  if (options.detailId) return detail(options);
  if (options.tree) return tree();
  const files = sessionFiles();
  const names = threadNames();
  const isSearch = options.filterTerms.length > 0;
  const rows = isSearch
    ? await shared.processInChunks(files, options.concurrency, (file) => searchRow(file, options, names))
    : await shared.processInChunks(files, 1, async (file) => listRow(file, names));
  return shared.finishList(rows, options, isSearch);
}

const options = shared.parseArgs(process.argv.slice(2));
run(async () => JSON.stringify(await answer(options), null, options.tree && !options.detailId ? 0 : 2));
