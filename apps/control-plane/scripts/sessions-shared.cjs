// What the session readers have in common: the command line, reading files piece by piece, titles, the search, the
// timeline and the finished list. claude-sessions.cjs, codex-sessions.cjs, agy-sessions.cjs, sessions-said.cjs and
// sessions-calls.cjs load it, so it can't load any of them.
//
// maskSecrets hides some values up to the end of their line, so a text is masked with its line breaks, and only then put
// in one line or cut. Titles and snippets are masked once more in one line: there a value may stand on the next line.

const fs = require('fs');
const { StringDecoder } = require('string_decoder');
const { maskSecrets } = require('../lib/mask-secrets.mjs');

const collapsed = (text) => text.replace(/\s+/g, ' ');
const oneLine = (text) => collapsed(text).trim();

/** Puts a masked text in one line, and masks what only now stands behind the name of a secret. */
function lineOf(masked) {
  const line = collapsed(masked);
  return line === masked ? line : collapsed(maskSecrets(line));
}

/** A blank for maskSecrets, and rare enough to be told from the blanks of a text. */
const GLUE = '\u205f';
const OPTION_AT_LINE_END = /(?<![\w.-])(--?[A-Za-z][\w.-]*)\s*[\r\n]\s*/g;
/**
 * Masks a text line by line. A sentence or a command below "password:" stays readable. Only an option at the end of a
 * line is read together with the next line.
 */
function maskedByLine(text) {
  const masked = maskSecrets(text);
  const joined = masked.replace(OPTION_AT_LINE_END, `$1${GLUE}`);
  return joined === masked ? masked : maskSecrets(joined).replaceAll(GLUE, '\n');
}
const maskedLines = (text) => oneLine(maskedByLine(text));

/** The same data with every text in it masked. In JSON a line break is written out, and the masker would not see it as one. */
function maskedIn(value, depth = 0) {
  if (typeof value === 'string') return maskedByLine(maskedData(value));
  // Nobody reads so deep, and each level takes room on the stack.
  if (depth > 200) return '…';
  if (Array.isArray(value)) return value.map((inside) => maskedIn(inside, depth + 1));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([name, inside]) => [name, maskedIn(inside, depth + 1)]));
}
/** A text that may be JSON: then the texts in it are masked. The names in it still have to be looked at. */
function maskedData(text) {
  if (!/^\s*[{[]/.test(text)) return text;
  try {
    const data = JSON.parse(text);
    const masked = JSON.stringify(maskedIn(data));
    return masked === JSON.stringify(data) ? text : masked;
  } catch {
    return text;
  }
}

/** Masks a text that is shown without its tags: as it was written, and again as it is shown. */
const maskedWithoutTags = (text, tag) => maskedLines(maskedByLine(maskedData(text)).replace(tag, ' '));

/** Masks pieces that are shown side by side as if they were one line, and then each by itself. Between them stands a line break. */
function maskedTogether(pieces) {
  const masked = maskSecrets(pieces.join(GLUE));
  return pieces.length > 1 ? maskSecrets(masked.replaceAll(GLUE, '\n')) : masked;
}

// ---- The command line ----

const WITH_VALUE = new Set(['--filter', '--detail', '--project', '--since', '--by', '--limit', '--concurrency']);
const UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

/** "7d" in milliseconds; 0 for anything that is no such time. */
function duration(text = '') {
  const [, count, unit] = /^(\d+)\s*([smhdw])$/i.exec(text) ?? [];
  return count ? Number(count) * UNIT_MS[unit.toLowerCase()] : 0;
}

/** The options of a reader. All but filterTerms, detailId, tree, by and concurrency are only for finishList. */
function parseArgs(words) {
  const given = {};
  for (let i = 0; i < words.length; i++) {
    if (!WITH_VALUE.has(words[i])) given[words[i]] = true;
    else if (words[i + 1]) given[words[i]] = words[++i];
  }
  return {
    filterTerms: [...new Set((given['--filter'] ?? '').toLowerCase().split(/\s+/).filter(Boolean))],
    detailId: given['--detail'] ?? null,
    tree: !!given['--tree'],
    by: given['--by'] ?? null,
    concurrency: parseInt(given['--concurrency'], 10) || 16,
    all: !!given['--all'],
    project: (given['--project'] ?? '').toLowerCase(),
    sinceMs: duration(given['--since']),
    limit: parseInt(given['--limit'], 10) || 50,
  };
}

// ---- Who started a session, and where ----

/** How a message begins that an agent, a schedule or a tool of T3 Code sent. */
const NOTE_STARTS = ['[T3 Code: the agent in T3 thread "', '[T3 Code: scheduled task "', "[T3 Code: this message came through T3 Code's tools"];
const WHOLE_NOTE = /^\s*\[T3 Code: (?:(?:the agent in T3 thread|scheduled task) "[\s\S]*?" sent this |this message came through T3 Code's tools)[^\]]*\]\s*/;
/** How Codex begins the thread of a child that got a task handed over. */
const HANDOVERS = [
  /^Context handoff \([^)]*\)\s*(?::\s*)?(?:Provider context handoff\.\s*Thread:|From thread|Thread:)\s*thread:delegated-task:/,
  /^Context handoff \([^)]*\)\.\s*\d+\s*handoff records;[^{]*\{threadId:"thread:delegated-task:/,
];

/** The text without T3 Code's note; '' when the note was cut off, since nothing behind it is left then. */
function withoutT3Note(text) {
  const rest = text.replace(WHOLE_NOTE, '');
  const start = rest.trim().replace(/(?:…|\.\.\.)$/, '');
  const cutNote = NOTE_STARTS.some((s) => start.startsWith(s) || (start.startsWith('[T3 Code:') && s.startsWith(start)));
  return cutNote ? '' : rest;
}

/** 'agent' when the first message says that no person typed it. */
function startedBy(text) {
  const first = text ?? '';
  return NOTE_STARTS.some((s) => first.startsWith(s)) || HANDOVERS.some((re) => re.test(first)) ? 'agent' : 'me';
}

const wantedBy = (starter, by) => by === null || by === 'all' || (starter === 'agent') === (by === 'agents');

const PLACES = new Map([
  ['t3-code', 't3'], ['cli', 'terminal'], ['sdk-cli', 'terminal'], ['claude-desktop', 'desktop'],
  ['T3 Code', 't3'], ['codex-tui', 'terminal'], ['codex_exec', 'terminal'], ['Codex Desktop', 'desktop'],
]);
const ranIn = (program) => (typeof program === 'string' && program ? PLACES.get(program) ?? 'other' : null);

// ---- Titles and topics ----

const TITLE_CHARS = 240;
/** So much of a text is looked at for broken lines: far more than a title shows. */
const WHOLE_TITLE = 4000;

/** A line that holds only the sign of a line that goes on, and a break inside a long word, as a terminal makes it. In a title both are none, the break only behind a value that is hidden. */
const ONLY_A_SIGN = /(?<=\n)[ \t]*[\\^][ \t]*\r?\n/g;
const BREAK_IN_WORD = /(?<=^.{40,}[\w+/=.-]{20})\r?\n[ \t]*(?!-{0,2}[A-Za-z_][\w.-]*=(?!=))(?![\w./-]*\.[a-z][a-z0-9]{0,4}[ \t]*(?:\r?\n|$))(?=[\w+/=.-]*[\d=][\w+/=.-]*[ \t]*(?:\r?\n|$))/gm;
const joined = (lineBreak, at, text) => (/•••$/.test(maskSecrets(text.slice(text.lastIndexOf('\n', at - 1) + 1, at))) ? '' : lineBreak);

function maskedTitle(text) {
  const plain = text.replace(/<\/?pasted_content\b[^<>]*>/g, '').trim() || text;
  return maskedTogether(plain.slice(0, WHOLE_TITLE).replace(ONLY_A_SIGN, '').replace(BREAK_IN_WORD, joined).concat(plain.slice(WHOLE_TITLE)).split(/\r?\n/));
}
/** A title with the line breaks of its text. */
const titleOf = (text) => maskedTitle(text).slice(0, TITLE_CHARS);
const titleInOneLine = (text) => lineOf(maskedTitle(text)).trim().slice(0, TITLE_CHARS);

/** Words that say nothing about what a session was about: frequent English ones, and those of nearly every session with a coding agent. */
const NO_TOPIC = new Set(`
  about after again also always another because been before being between both cannot come could does doing done down
  each else even every first from gets give good have here into just keep know last less like long look made make
  many maybe more most much must need never next nothing once only other over please really same should show since some
  something still such sure take than thank thanks that their them then there these they thing things think this those
  through time under until used using very want wants well were what when where whether which while will with without
  work works would yeah your yourself
  agent change changes claude code codex command create edit error file files fix fixed folder issue line lines message
  output path problem project read repo result run running session task test tests text tool tools update user write`
  .split(/\s+/));

/** The `n` most frequent words of the texts, equals by first use. */
function topWords(texts, n = 8) {
  const counts = new Map();
  for (const text of texts) {
    for (const [word] of text.toLowerCase().matchAll(/[a-z][a-z0-9_-]{3,}/g)) if (!NO_TOPIC.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts].map(([word, count]) => ({ word, count })).sort((a, b) => b.count - a.count).slice(0, n);
}

// ---- The search ----

const WEIGHTS = { you: 3, claude: 2, codex: 2, antigravity: 2 };
const SNIPPET_CHARS = 80;

/** The place of the first term with `around` characters on each side; null when no term is there. `text` is masked. */
function snippetOf(text, terms, around) {
  const lower = text.toLowerCase();
  const places = terms.map((t) => lower.indexOf(t)).filter((at) => at >= 0);
  if (!places.length) return null;
  const at = Math.min(...places);
  const [from, to] = [Math.max(0, at - around), at + around];
  let piece = text.slice(from, to);
  for (const term of terms) piece = piece.replace(new RegExp(term.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), 'gi'), '**$&**');
  return (from > 0 ? '…' : '') + piece + (to < text.length ? '…' : '');
}
const buildSnippet = (text, terms, around = SNIPPET_CHARS) => snippetOf(maskSecrets(text), terms, around);

/** A search through the texts of one session: searchChunk takes them one by one, searchResult gives the answer. */
const newSearch = (terms) => ({ hits: new Map(terms.map((t) => [t, 0])), score: 0, best: null, bestScore: 0 });

/** `safe` gives the text to show, when it has to be masked before it became this one. */
function searchChunk(search, source, text, safe = () => text) {
  if (!text) return;
  const lower = text.toLowerCase();
  let found = 0;
  for (const [term, before] of search.hits) {
    let hits = 0;
    for (let at = lower.indexOf(term); at >= 0; at = lower.indexOf(term, at + term.length)) hits++;
    if (hits) search.hits.set(term, before + hits);
    found += hits;
  }
  const score = found * (WEIGHTS[source] ?? 1);
  search.score += score;
  if (score <= search.bestScore) return;
  search.bestScore = score;
  search.best = { source, snippet: snippetOf(lineOf(maskSecrets(safe())), [...search.hits.keys()], SNIPPET_CHARS) };
}

function searchResult(search) {
  const hits = search ? [...search.hits.values()] : [0];
  if (hits.includes(0)) return null;
  return {
    matchCount: hits.reduce((sum, n) => sum + n, 0),
    matchScore: search.score,
    matchSnippet: search.best?.snippet ?? null,
    matchIn: search.best?.source ?? null,
  };
}

// ---- The timeline ----

const TEXT_CHARS = 6000;
const MAX_ENTRIES = 600;
const FIRST_ENTRIES = 60;
const RUN_CALLS = 100;

function cut(text) {
  const t = text.trim();
  return t.length > TEXT_CHARS ? { text: t.slice(0, TEXT_CHARS), truncated: true } : { text: t };
}

/** A text for an entry or a part that capTimeline masks and cuts, so that nothing is masked in vain. `joins`: it goes on
 *  with the text part before it, until that one is full. */
const spokenPart = (text, joins = false) => ({ spoken: { text, joins } });

/** Adds a call to a run. The object itself: its result is not known yet. */
function intoRun(part, call) {
  (part.list ??= []).push(call);
}

const wentWrong = (call) => call.error || call.blocked;

const finished = ({ spoken, ...rest }) => (spoken ? { ...rest, ...cut(maskSecrets(spoken.text)) } : rest);

function finishedParts(parts) {
  const out = [];
  for (const part of parts) {
    if (part.list) {
      out.push({ ...part, list: [...part.list.slice(0, RUN_CALLS), ...part.list.slice(RUN_CALLS).filter(wentWrong).slice(0, RUN_CALLS)] });
      continue;
    }
    const next = finished(part);
    const last = out.at(-1);
    if (part.spoken?.joins && last?.type === 'text' && !last.truncated) Object.assign(last, cut(maskSecrets(`${last.text}\n\n${next.text}`)));
    else out.push(next);
  }
  return out;
}

function capTimeline(entries) {
  const omitted = entries.length - MAX_ENTRIES;
  const kept = omitted > 0
    ? [...entries.slice(0, FIRST_ENTRIES), { role: 'gap', omitted }, ...entries.slice(FIRST_ENTRIES + omitted)]
    : entries;
  return kept.map((entry) => (entry.parts ? { ...entry, parts: finishedParts(entry.parts) } : finished(entry)));
}

// ---- Files ----

const PIECE_BYTES = 1 << 16;
const TAIL_BYTES = 65_536;

/** Splits the pieces of a file at "\n": the lines that a piece ends, and what is left when no piece comes any more. */
function newSplitter() {
  const decoder = new StringDecoder('utf8');
  let rest = '';
  return {
    lines(bytes) {
      const lines = decoder.write(bytes).split('\n');
      lines[0] = rest + lines[0];
      rest = lines.pop();
      return lines;
    },
    rest: () => rest + decoder.end(),
  };
}

const atReturns = (line) => (line.includes('\r') ? line.replace(/\r$/, '').split('\r') : [line]);

/** Every line of a file, ended by "\n", "\r\n" or "\r". (readline would end one at U+2028, too, which JSON may hold.) */
async function* linesOf(file) {
  const handle = await fs.promises.open(file);
  try {
    const buffer = Buffer.allocUnsafe(PIECE_BYTES);
    const splitter = newSplitter();
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      for (const line of splitter.lines(buffer.subarray(0, bytesRead))) yield* atReturns(line);
    }
    const rest = splitter.rest();
    if (rest) yield* atReturns(rest);
  } finally {
    await handle.close();
  }
}

/** The lines behind the first `skip` ones, split as readHead does. Reads only as far as they are taken. */
function* linesAfter(file, skip) {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(PIECE_BYTES);
    const splitter = newSplitter();
    let place = 0;
    for (let n; (n = fs.readSync(fd, buffer, 0, buffer.length, null)); ) {
      for (const line of splitter.lines(buffer.subarray(0, n))) if (place++ >= skip) yield line;
    }
    const rest = splitter.rest();
    if (rest && place >= skip) yield rest;
  } finally {
    fs.closeSync(fd);
  }
}

/** For the pieces that the lists read of each of many files: a new one for every file costs more than the reading. */
const PIECE = Buffer.allocUnsafe(PIECE_BYTES);

/** The bytes of a file from `from` on, at most `length`. `file`: its path, or a number that openSync gave for it. */
function readPiece(file, from, length) {
  const fd = typeof file === 'number' ? file : fs.openSync(file, 'r');
  try {
    const buffer = length <= PIECE.length ? PIECE : Buffer.allocUnsafe(length);
    let filled = 0;
    for (let n; filled < length && (n = fs.readSync(fd, buffer, filled, length - filled, from + filled)); ) filled += n;
    return buffer.toString('utf8', 0, filled);
  } finally {
    if (fd !== file) fs.closeSync(fd);
  }
}

/** The lines in the first `bytes` of a file, without the last one, which may be cut; null when it can't be read. */
function readHead(file, bytes) {
  try {
    const lines = readPiece(file, 0, bytes).split('\n');
    return lines.length > 1 ? lines.slice(0, -1) : lines;
  } catch {
    return null;
  }
}

/** The records at the end of a file of `size` bytes, newest first. */
function readTail(file, size) {
  let lines;
  try {
    const from = Math.max(0, size - TAIL_BYTES);
    lines = readPiece(file, from, size - from).split('\n');
  } catch {
    return [];
  }
  return lines.reverse().flatMap((line) => {
    try {
      const record = JSON.parse(line);
      return record && typeof record === 'object' ? [record] : [];
    } catch {
      return [];
    }
  });
}

function writtenAt(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return -Infinity;
  }
}

/** The file that was written last, the first of equals. */
function newestOf(files) {
  let newest = null;
  let newestTime;
  for (const file of files) {
    const time = writtenAt(file);
    if (newest === null || time > newestTime) [newest, newestTime] = [file, time];
  }
  return newest;
}

/** There, but it can't be opened. */
function unreadable(file) {
  try {
    fs.closeSync(fs.openSync(file, 'r'));
    return false;
  } catch (error) {
    return error.code !== 'ENOENT';
  }
}

/** Runs `work` on every item, at most `n` at once. What fails or gives nothing is left out. */
async function processInChunks(items, n, work) {
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const place = next++;
      try {
        results[place] = await work(items[place]);
      } catch { /* a session that can't be read must not stop the others */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return results.filter((r) => r !== undefined && r !== null);
}

// ---- The answers ----

const ascending = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function treeRow({ label, job, startedBy: starter, ranIn: place, startTime, mtime }, id, file, children) {
  const { size, mtimeMs } = fs.statSync(file);
  return {
    sessionId: id, label, job, startedBy: starter, ranIn: place, startTime, mtime, file, bytes: size, mtimeMs,
    children: children.toSorted((a, b) => ascending(a.startedAt ?? '', b.startedAt ?? '')),
  };
}

const lastPart = (folder) => (folder ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';

/** The rows that were asked for, sorted. `searched`: there was a term, so only sessions that hold all terms stay. */
function finishList(rows, options, searched) {
  const since = options.sinceMs ? Date.now() - options.sinceMs : null;
  return rows
    .filter((row) => row?.sessionId && (row.search || !searched))
    .filter((row) => wantedBy(row.startedBy, options.by)
      && (!options.project || lastPart(row.cwd).toLowerCase().includes(options.project))
      && (since === null || Date.parse(row.mtime) >= since)
      && (options.all || !row.isJunk))
    .map(({ search, userMessages, toolCalls, toolSummary, messages, ...row }) => (searched ? { ...row, ...search } : row))
    .sort((a, b) => (searched ? b.matchScore - a.matchScore : 0) || ascending(b.mtime, a.mtime))
    .slice(0, options.limit);
}

module.exports = {
  parseArgs, maskSecrets, maskedByLine, maskedData, maskedIn, maskedLines, maskedTogether, maskedWithoutTags, oneLine, startedBy, wantedBy, withoutT3Note, ranIn, titleOf, titleInOneLine, topWords,
  buildSnippet, newSearch, searchChunk, searchResult, cut, spokenPart, intoRun, capTimeline, wentWrong,
  linesOf, linesAfter, readHead, readTail, newestOf, unreadable, processInChunks, treeRow, finishList,
};
