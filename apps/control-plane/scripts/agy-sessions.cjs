#!/usr/bin/env node
// Reads the sessions that Antigravity writes to <home>/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl
// and prints JSON: the list, a search (--filter) or one in full (--detail <id>). The home is AGY_HOME, ANTIGRAVITY_HOME
// or ~/.gemini. It only reads, and keeps nothing. lib/data/sessions.ts starts it.

const fs = require('fs');
const os = require('os');
const path = require('path');
const shared = require('./sessions-shared.cjs');
const { linesFrom, recordOn, textOr, numberIn, wordFinder, newCalls, addCall, addFailure, summaryOf, addToRun, Refusal, run } = require('./sessions-calls.cjs');

const { maskSecrets, maskedIn, maskedLines } = shared;

const HOME = process.env.AGY_HOME || process.env.ANTIGRAVITY_HOME || path.join(os.homedir(), '.gemini');
const BRAIN = path.join(HOME, 'antigravity', 'brain');

/** At most `length` characters, the last of them "…" when something was cut. */
const clipped = (text, length) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);

// ---- The files ----

/** All sessions, as { id, file }: the folders with something in their transcript. */
function sessions() {
  if (!fs.existsSync(BRAIN)) throw new Refusal(1, `Antigravity brain folder not found: ${BRAIN}`);
  let entries;
  try {
    entries = fs.readdirSync(BRAIN, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.filter((entry) => entry.isDirectory()).flatMap(({ name }) => {
    const file = transcriptIn(path.join(BRAIN, name));
    return file ? [{ id: name, file }] : [];
  });
}

/** The transcript in the folder of a session, or null. No link is followed on the way to it. */
function transcriptIn(folder) {
  const logs = path.join(folder, '.system_generated', 'logs');
  const file = path.join(logs, 'transcript.jsonl');
  try {
    const areFolders = [path.dirname(logs), logs].every((at) => fs.lstatSync(at).isDirectory());
    const stat = fs.lstatSync(file);
    return areFolders && stat.isFile() && stat.size ? file : null;
  } catch {
    return null;
  }
}

// ---- What the person asked ----

const REQUEST = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i;
const ADDED_BLOCKS = /<(CONTEXT_SUMMARY|ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>[\s\S]*?<\/\1>/gi;

const askedIn = (content) => (REQUEST.exec(content)?.[1] ?? content.replace(ADDED_BLOCKS, '')).trim();

// ---- The folder of a session ----

const PROJECT_FILES = ['dodd.config.yaml', '.git', 'package.json'];

/** The folder that Dodd noted for a session. */
function notedFolder(id) {
  if (!process.env.DODD_HOME) return '';
  try {
    return textOr(recordOn(fs.readFileSync(path.join(process.env.DODD_HOME, '.dodd', 'presence', `${id}.json`), 'utf8'))?.cwd, '');
  } catch {
    return '';
  }
}

/** A path without the beginning of an address: file:///x is /x, file:///C:/x is C:/x, file://computer/x is //computer/x. */
function withoutScheme(text) {
  const rest = /^\s*file:\/\/([\s\S]*)$/i.exec(text)?.[1].trim();
  if (rest === undefined) return text.trim();
  if (/^\/?[A-Za-z]:(?:[\\/]|$)/.test(rest)) return rest.replace(/^\//, '');
  return !rest || /^[\\/]/.test(rest) ? rest : `//${rest}`;
}

/** A path on another computer. Only to look it up would connect to that computer. */
const isRemote = (at) => /^[\\/]{2}/.test(at);

function statOf(at) {
  try {
    return isRemote(at) ? null : fs.statSync(at);
  } catch {
    return null;
  }
}

/** The project folder around a path that a message or a call names, as { cwd, cwdExists }; null when it says nothing. */
function folderAround(text) {
  const at = withoutScheme(text);
  if (!at || /[\\/]\.gemini[\\/]antigravity[\\/]brain/i.test(at)) return null;
  const stat = statOf(at);
  if (!stat) {
    const looksLikeFile = /\.[A-Za-z0-9]{1,6}$/.test(at);
    const cwd = looksLikeFile ? withoutLastPart(at) : at;
    return { cwd, cwdExists: !!statOf(cwd) };
  }
  const folder = stat.isDirectory() ? at : path.dirname(at);
  for (let up = folder; ; up = path.dirname(up)) {
    if (PROJECT_FILES.some((name) => fs.existsSync(path.join(up, name)))) return { cwd: up, cwdExists: true };
    if (up === path.dirname(up)) return { cwd: folder, cwdExists: true };
  }
}

/** The folder of a path from any system, so at either kind of slash. The slash of a root stays. */
const withoutLastPart = (at) => at.replace(/[^\\/]*$/, '').replace(/(?<=[^\\/:])[\\/]+$/, '') || '.';

const folderInMessage = (text) => folderAround(/@\[\s*([^\s\]][^\]]*)\]/.exec(text)?.[1] ?? '');

function folderInCall(args) {
  const named = args.Path || args.file_path || args.SearchPath || args.SearchDirectory;
  if (named) return typeof named === 'string' ? folderAround(named) : null;
  const git = /\bgit\s+-C\s+(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(textOr(args.CommandLine, ''));
  return git && folderAround(git[1] ?? git[2] ?? git[3]);
}

// ---- Tool calls ----

const INPUT_CHARS = 220;
const RESULT_CHARS = 400;

/** The arguments of a call. Each comes as a text that holds JSON. */
function argumentsOf(call) {
  const args = call?.args;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return {};
  return Object.fromEntries(Object.entries(args).map(([name, value]) => {
    try {
      return [name, typeof value === 'string' ? JSON.parse(value) : value];
    } catch {
      return [name, value];
    }
  }));
}

/** The order of names in a dictionary, the same on every computer. */
const byName = new Intl.Collator('en').compare;

const nameOf = (call) => String(call?.name || '').replace(/^default_api:/, '') || 'unknown';

const first = (...values) => values.find(Boolean) ?? '';

/** What a call was asked to do. The arguments that are shown go in masked (inputOf). */
function rawInput(name, args) {
  const text = (value) => (typeof value === 'object' ? JSON.stringify(value) : String(value));
  switch (name) {
    case 'run_command':
      return text(first(args.CommandLine, args.command));
    case 'read_file': case 'edit_file': case 'write_file': case 'multi_edit_file':
      return text(first(args.Path, args.file_path));
    case 'grep_search': case 'find_by_name':
      return `${text(first(args.Query, args.Pattern))} ${text(first(args.SearchPath, args.SearchDirectory))}`;
    case 'call_mcp_tool':
      return `${text(first(args.ServerName))}:${text(first(args.ToolName))} ${JSON.stringify(args.Arguments ?? {})}`;
    case 'invoke_subagent':
      return `${text(first(args.TypeName))}: ${text(first(args.Role))}`;
    default:
      return Object.keys(args).length ? JSON.stringify(args) : '';
  }
}

const isFailure = (record, answer) => record.status === 'ERROR'
  || /Command exited with code [1-9]/.test(answer) || /^Encountered error in tool execution:/m.test(answer);

// ---- A transcript ----

/** Masked a second time, since in one line a value can come to stand behind its name. The title needs only the beginning. */
const titleOf = (text) => clipped(maskSecrets(maskedLines(text).slice(0, 1000)), 120);

/** The text of a record, also when it is none. */
const contentOf = (record) => (typeof record.content === 'string' ? record.content : String(record.content ?? ''));

/**
 * Reads a transcript to its end. Gives the fields that every row begins with, or null when nobody asked anything.
 * `each` gets every record with a time: { asked } what the person asked, { said, toolCalls } an answer, { answer } what
 * a tool gave back, none of them for another record.
 */
function readTranscript({ id, file }, each) {
  const noted = notedFolder(id);
  let folder = noted ? { cwd: noted, cwdExists: fs.existsSync(noted) } : null;
  let label = null;
  let startTime = null;
  let endTime = null;

  for (const line of linesFrom(file)) {
    const record = recordOn(line);
    if (!record) continue;
    const timestamp = textOr(record.created_at, null);
    startTime ??= timestamp;
    endTime = timestamp ?? endTime;
    const what = { record, timestamp };
    if (record.type === 'USER_INPUT') {
      what.asked = askedIn(contentOf(record));
      if (what.asked) {
        label ??= titleOf(what.asked);
        folder ??= folderInMessage(what.asked);
      }
    } else if (record.type === 'PLANNER_RESPONSE') {
      what.said = contentOf(record).trim();
      what.toolCalls = (Array.isArray(record.tool_calls) ? record.tool_calls : []).map((call) => ({ name: nameOf(call), args: argumentsOf(call) }));
      for (const { args } of what.toolCalls) folder ??= folderInCall(args);
    } else if (record.type === 'GENERIC') {
      what.answer = contentOf(record);
    }
    each?.(what);
  }
  if (label === null) return null;
  return { sessionId: id, label, ...folder, mtime: endTime ?? fs.statSync(file).mtime.toISOString(), startTime, endTime };
}

// ---- The search ----

function searchRow(session, terms) {
  const search = shared.newSearch(terms);
  const mayHold = wordFinder(terms);
  const look = (source, text) => {
    if (text && mayHold(text)) shared.searchChunk(search, source, maskSecrets(text));
  };
  const row = readTranscript(session, ({ asked, said, toolCalls = [], answer }) => {
    look('you', asked);
    look('antigravity', said);
    for (const { name, args } of toolCalls) {
      const raw = rawInput(name, args);
      if (!raw || !mayHold(`${name} ${raw}`)) continue;
      const input = inputOf(name, args);
      if (input) shared.searchChunk(search, 'tool input', `${maskSecrets(name)} ${input}`);
    }
    look('tool output', answer);
  });
  const result = row && shared.searchResult(search);
  return result ? { ...row, search: result } : null;
}

const inputOf = (name, args) => clipped(maskedLines(rawInput(name, maskedIn(args))), INPUT_CHARS);

// ---- One session in full ----

const MESSAGE_CHARS = 2000;

/** A text for capTimeline. `isCut`: Antigravity itself cut it. The keys stand in the order in which they are shown. */
const spoken = (text, isCut) => ({ text: '', truncated: isCut, ...shared.spokenPart(text) });

function detail(detailId) {
  const session = sessions().find(({ id }) => id.startsWith(detailId));
  if (!session) throw new Refusal(2, `Session not found: ${detailId}`);

  const userMessages = [];
  const timeline = [];
  const calls = newCalls();
  const sums = { input: 0, output: 0, cacheRead: 0 };
  let errorCount = 0;
  let compactionCount = 0;
  let open = []; // the calls of the latest answer that nothing came back for yet

  const each = ({ record, timestamp, asked, said, toolCalls, answer }) => {
    const cutFields = Array.isArray(record.truncated_fields) ? record.truncated_fields : [];
    if (typeof record.content === 'string' && record.content.includes('<CONTEXT_SUMMARY>')) {
      compactionCount++;
      timeline.push({ role: 'compact', timestamp });
    }
    if (asked) {
      userMessages.push({ timestamp, content: clipped(maskSecrets(asked), MESSAGE_CHARS) });
      timeline.push({ role: 'user', timestamp, ...spoken(asked, cutFields.length > 0) });
    }
    if (toolCalls) {
      sums.input += numberIn(record.input_tokens) ?? 0;
      sums.output += numberIn(record.output_tokens) ?? 0;
      sums.cacheRead += numberIn(record.cache_read_tokens) ?? 0;
      const parts = said ? [{ type: 'text', ...spoken(said, cutFields.includes('content')) }] : [];
      open = toolCalls.map(({ name, args }, place) => {
        const about = { id: `${record.step_index || calls.count + 1}-${place}`, input: inputOf(name, args), timestamp };
        const one = addCall(calls, name, about);
        addToRun(parts, one.call);
        return one;
      });
      if (parts.length) timeline.push({ role: 'assistant', timestamp, parts });
    }
    if (answer !== undefined) {
      const one = open.shift();
      if (!isFailure(record, answer)) return;
      errorCount++;
      if (one) addFailure(calls, one, { blocked: false, result: clipped(maskedLines(answer), RESULT_CHARS) });
    }
  };

  let row = null;
  try {
    row = readTranscript(session, each);
  } catch { /* it can't be opened, or it is gone since */ }
  if (!row) throw new Refusal(2, `Session is empty: ${detailId}`);
  return {
    ...row,
    userMessageCount: userMessages.length,
    turnCount: userMessages.length,
    toolUseCount: calls.count,
    errorCount,
    ...(compactionCount && { compactionCount }),
    tokens: { ...sums, cacheWrite: 0, total: sums.input + sums.output + sums.cacheRead },
    topics: shared.topWords(userMessages.map(({ content }) => content)),
    userMessages,
    toolCalls: calls.listed,
    toolSummary: summaryOf(calls).sort((a, b) => b.count - a.count || byName(a.name, b.name)),
    messages: shared.capTimeline(timeline),
  };
}

// ---- The program ----

async function answer(options) {
  if (options.detailId) return detail(options.detailId);
  const isSearch = options.filterTerms.length > 0;
  const rows = await shared.processInChunks(sessions(), 1, async (session) => (isSearch ? searchRow(session, options.filterTerms) : readTranscript(session)));
  return shared.finishList(rows, options, isSearch);
}

run(async () => JSON.stringify(await answer(shared.parseArgs(process.argv.slice(2)))));
