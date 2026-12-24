// What every session reader shares (claude-sessions.cjs, codex-sessions.cjs):
// the command line, secret masking, the deep search, the timeline cap and the
// topic words. Each reader keeps what is specific to its agent's transcripts.

const fs = require('fs');
const path = require('path');
const { StringDecoder } = require('string_decoder');
const { maskSecrets } = require('../lib/mask-secrets.mjs');

/** The readers' common flags (see claude-sessions.cjs for what each does). */
function parseArgs(argv) {
  const o = { limit: 50, filter: null, detailId: null, projectScope: null, sinceMs: null, by: null, includeJunk: false, tree: false, concurrency: 16 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--limit' && argv[i + 1]) {
      o.limit = parseInt(argv[++i], 10) || 50;
    } else if (argv[i] === '--filter' && argv[i + 1]) {
      o.filter = argv[++i];
    } else if (argv[i] === '--detail' && argv[i + 1]) {
      o.detailId = argv[++i];
    } else if (argv[i] === '--project' && argv[i + 1]) {
      o.projectScope = argv[++i].toLowerCase();
    } else if (argv[i] === '--since' && argv[i + 1]) {
      o.sinceMs = parseDuration(argv[++i]);
    } else if (argv[i] === '--by' && argv[i + 1]) {
      o.by = argv[++i];
    } else if (argv[i] === '--all') {
      o.includeJunk = true;
    } else if (argv[i] === '--tree') {
      o.tree = true;
    } else if (argv[i] === '--concurrency' && argv[i + 1]) {
      o.concurrency = parseInt(argv[++i], 10) || 16;
    }
  }
  o.filterTerms = o.filter ? o.filter.toLowerCase().split(/\s+/).filter(Boolean) : [];
  return o;
}

function parseDuration(s) {
  const m = String(s).match(/^(\d+)\s*([smhdw])$/i);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  const unit = m[2].toLowerCase();
  const mult = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[unit];
  return n * mult;
}

// Who started a session. T3 Code puts a note before a message that did not come
// from the person: another thread sent it, a schedule did, or it came through
// T3 Code's tools from an agent it can't name. A child of a thread that goes on
// in a new session starts with a handover that names it, in one of T3 Code's
// forms (with its history, without it, or shortened for many handovers). A
// handover of any other thread does not say who started it, so it stays "me".
const NOTE_STARTS = ['[T3 Code: the agent in T3 thread "', '[T3 Code: scheduled task "', "[T3 Code: this message came through T3 Code's tools"];
const CHILD_HANDOVER = /^Context handoff \([^)]*\)(?::?\s*(?:Provider context handoff\.\s*Thread:|From thread|Thread:)\s*|\.\s*\d+ handoff records;[^{]*\{threadId:")thread:delegated-task:/;
// A thread's or a schedule's name can hold quotes and brackets, so the note ends after the words behind it.
const T3_NOTE = /^\s*\[T3 Code: (?:(?:the agent in T3 thread|scheduled task) ".*?" sent this |this message came through T3 Code's tools)[^\]]*\]\s*/;

/** "agent" or "me", from the first message of a session (without the blocks a harness adds). */
function startedBy(firstMessage) {
  const text = firstMessage || '';
  return NOTE_STARTS.some((start) => text.startsWith(start)) || CHILD_HANDOVER.test(text) ? 'agent' : 'me';
}

/** Whether --by asks for a session: "me", "agents", or everything ("all" and no --by). */
function wantedBy(who, by) {
  if (!by || by === 'all') return true;
  return by === 'agents' ? who === 'agent' : who !== 'agent';
}

/** A message without T3 Code's note. Nothing is left of a note that was cut off; any other text in brackets stays. */
function withoutT3Note(text) {
  const rest = text.replace(T3_NOTE, '');
  const lead = rest.trim().replace(/(?:…|\.{3})$/, '');
  const cut = NOTE_STARTS.some((start) => lead.startsWith(start) || (lead.startsWith('[T3 Code:') && start.startsWith(lead)));
  return cut ? '' : rest;
}

/** What Claude Code writes around a text that was pasted. */
const PASTED = /<\/?pasted_content\b[^>]*>/g;

/** A text as a title. Masked as a whole, so that the cut leaves no piece of a secret that the mask doesn't know. */
function titleOf(text) {
  return maskSecrets(text.replace(PASTED, '').trim() || text).slice(0, 240);
}

// Where a session ran, from what the harness writes about itself: Claude Code's
// `entrypoint`, Codex's `originator`.
const RAN_IN = new Map([
  ['t3-code', 't3'], ['cli', 'terminal'], ['sdk-cli', 'terminal'], ['claude-desktop', 'desktop'],
  ['T3 Code', 't3'], ['codex-tui', 'terminal'], ['codex_exec', 'terminal'], ['Codex Desktop', 'desktop'],
]);

/** "t3", "terminal", "desktop", "other" (a name not seen before), or null when the file does not say. */
function ranIn(value) {
  return value && typeof value === 'string' ? RAN_IN.get(value) || 'other' : null;
}

/** --project (substring of the folder name) and --since (by mtime). */
function passesScope(session, { projectScope, sinceMs }) {
  if (projectScope) {
    const base = path.basename(session.cwd || '').toLowerCase();
    if (!base.includes(projectScope)) return false;
  }
  if (sinceMs) {
    const cutoff = Date.now() - sinceMs;
    const t = session.mtime ? Date.parse(session.mtime) : 0;
    if (t < cutoff) return false;
  }
  return true;
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Search snippets and tool calls come from tool output too, so they are masked
// (lib/mask-secrets.mjs) before they reach the page.
function buildSnippet(content, terms, contextChars = 80) {
  content = maskSecrets(content);
  const lower = content.toLowerCase();
  let firstIdx = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx !== -1 && (firstIdx === -1 || idx < firstIdx)) firstIdx = idx;
  }
  if (firstIdx === -1) return null;
  const start = Math.max(0, firstIdx - contextChars);
  const end = Math.min(content.length, firstIdx + contextChars);
  let slice = content.slice(start, end);
  if (start > 0) slice = '…' + slice;
  if (end < content.length) slice = slice + '…';
  // Bold each term occurrence
  for (const term of terms) {
    const re = new RegExp(`(${escapeRegex(term)})`, 'gi');
    slice = slice.replace(re, '**$1**');
  }
  return slice;
}

// Deep search over the whole conversation, scored while the file streams in
// (no text is kept): what you typed counts most, then the agent's replies
// ("claude", "codex"), then tool inputs and tool output. Every term must
// appear somewhere in the session.
const SOURCE_WEIGHT = { you: 3, claude: 2, codex: 2, antigravity: 2, 'tool input': 1, 'tool output': 1 };

function newSearch(terms) {
  return { terms, matched: new Set(), hits: 0, score: 0, best: null, bestScore: 0 };
}

function searchChunk(search, source, text) {
  if (!text) return;
  const lower = text.toLowerCase();
  let hits = 0;
  for (const term of search.terms) {
    let i = lower.indexOf(term);
    if (i === -1) continue;
    search.matched.add(term);
    for (; i !== -1; i = lower.indexOf(term, i + term.length)) hits++;
  }
  if (!hits) return;
  search.hits += hits;
  const score = hits * (SOURCE_WEIGHT[source] || 1);
  search.score += score;
  if (score > search.bestScore) {
    search.bestScore = score;
    // Masked before its lines become one: a value behind some names goes on to the end of its line.
    search.best = { source, snippet: buildSnippet(maskSecrets(text).replace(/\s+/g, ' '), search.terms) };
  }
}

function searchResult(search) {
  if (!search || search.matched.size < search.terms.length) return null;
  return { matchCount: search.hits, matchScore: search.score, matchSnippet: search.best ? search.best.snippet : null, matchIn: search.best ? search.best.source : null };
}

// The conversation timeline (--detail only) keeps long parts and long
// sessions bounded.
const MAX_PART_CHARS = 6000;
const TIMELINE_HEAD = 60;
const TIMELINE_TAIL = 540;

/** A part of the conversation, as it was said. capTimeline() hides the secrets in it and cuts it, when the page shows it. */
const spokenPart = (text, own) => ({ said: [{ ...own, text }] });
/** A part as the page shows it. Texts that follow each other are one part, until it is cut: the next one begins a new part. */
function shownParts({ said, ...part }) {
  if (!said) return [part];
  const parts = [];
  for (const { text, ...own } of said) {
    // Each text by itself: a mask looks at whole lines, and what stands behind a name in one text is no value of the next.
    const shown = maskSecrets(text), last = parts.at(-1);
    if (last && !last.truncated) Object.assign(last, cut(`${last.text}\n\n${shown}`));
    else parts.push({ ...part, ...own, ...cut(shown) });
  }
  return parts;
}
const shownEntry = (entry) => (entry.parts ? { ...entry, parts: entry.parts.flatMap(shownParts) } : shownParts(entry)[0]);

/** A masked text as the timeline shows it. */
function cut(text) {
  const t = text.trim();
  return t.length > MAX_PART_CHARS ? { text: t.slice(0, MAX_PART_CHARS), truncated: true } : { text: t };
}

/** First TIMELINE_HEAD and last TIMELINE_TAIL entries, with a gap marker. */
function capTimeline(entries) {
  if (entries.length <= TIMELINE_HEAD + TIMELINE_TAIL) return shortRuns(entries.map(shownEntry));
  const omitted = entries.length - TIMELINE_HEAD - TIMELINE_TAIL;
  return shortRuns([...entries.slice(0, TIMELINE_HEAD).map(shownEntry), { role: 'gap', omitted }, ...entries.slice(-TIMELINE_TAIL).map(shownEntry)]);
}

/** So many calls of one run of tools say what they were, and as many later ones that failed or were refused; the run counts them all. */
const MAX_RUN_CALLS = 100;
/** A tool call goes to its run in the timeline. What became of it is written into the same object later, so shortRuns() comes at the end. */
function intoRun(run, call) {
  (run.list ??= []).push(call);
}
function shortRuns(entries) {
  for (const run of entries.flatMap((e) => e.parts || [])) {
    if (!run.list || run.list.length <= MAX_RUN_CALLS) continue;
    const late = run.list.slice(MAX_RUN_CALLS).filter((call) => call.error || call.blocked);
    run.list = [...run.list.slice(0, MAX_RUN_CALLS), ...late.slice(0, MAX_RUN_CALLS)];
  }
  return entries;
}

const STOPWORDS = new Set([
  'the','a','an','is','are','was','were','be','been','being','of','in','on','at','to','for','with',
  'by','from','this','that','these','those','it','its','as','and','or','but','not','no','if','do',
  'does','did','have','has','had','i','you','we','they','he','she','my','your','our','their','about',
  'what','when','where','how','why','which','who','can','should','would','could','will','just','also',
  'some','any','all','more','most','very','really','need','want','let','lets','like','okay','ok','yes',
  'please','help','check','run','make','get','see','show','tell','look','know','think','find','use',
  'using','set','etc','give','gave','put','take','here','there','then','than','only','even','still',
  'one','two','three','first','last','next','new','old','same','other','out','up','down','off','over',
  'into','onto','through','during','after','before','around','because','through',
  'claude','code','session','file','files','folder','project','script','user','message','messages',
  'tool','prompt','agent','data','time','case','way','thing','thanks','please',
]);

/** The n most frequent words of the given texts, without stopwords. */
function topWords(texts, n = 8) {
  const freq = new Map();
  for (const text of texts) {
    const words = (text.toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g) || []);
    for (const w of words) {
      if (STOPWORDS.has(w)) continue;
      if (w.length < 4) continue;
      freq.set(w, (freq.get(w) || 0) + 1);
    }
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([word, count]) => ({ word, count }));
}

async function processInChunks(items, n, fn) {
  const results = [];
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      try { results[idx] = await fn(items[idx]); }
      catch { results[idx] = null; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length || 1) }, worker));
  return results.filter(Boolean);
}

/**
 * The lines of a file, one after the other. Only a line feed or a carriage
 * return ends one: readline also breaks at U+2028 and U+2029, which stand
 * unescaped in JSON, and a message that holds one was lost.
 */
async function* linesOf(filePath) {
  let rest = '';
  for await (const chunk of fs.createReadStream(filePath, { encoding: 'utf8' })) {
    const lines = chunk.split(/[\r\n]/);
    lines[0] = rest + lines[0];
    rest = lines.pop();
    yield* lines;
  }
  if (rest) yield rest;
}

/** The first `bytes` of a file as lines, without the last one (cut, or the empty one after the final newline). */
function readHead(filePath, bytes) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const lines = buf.slice(0, n).toString('utf8').split('\n');
    if (lines.length > 1 || n === bytes) lines.pop();
    return lines;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

/** The lines of a file after its first `skip` lines (split as in readHead), read piece by piece while they are asked for. */
function* linesAfter(filePath, skip) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(1 << 20);
    const decoder = new StringDecoder('utf8');
    let rest = '';
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) {
      const lines = decoder.write(buf.subarray(0, n)).split('\n');
      lines[0] = rest + lines[0];
      rest = lines.pop();
      for (const line of lines) if (skip-- <= 0) yield line;
    }
    if (rest && skip <= 0) yield rest;
  } finally {
    fs.closeSync(fd);
  }
}

/** The records in the last 64 KB of a file, newest first. A torn or cut line is left out. */
function readTail(filePath, size) {
  const bytes = Math.min(size, 65536);
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(bytes);
    fs.readSync(fd, buf, 0, bytes, size - bytes);
    const out = [];
    for (const line of buf.toString('utf8').split('\n').reverse()) {
      try {
        const obj = JSON.parse(line);
        if (obj && typeof obj === 'object') out.push(obj);
      } catch { /* cut */ }
    }
    return out;
  } catch {
    return [];
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

/** The copy of a session that was written last, as the list over all agents shows it; the first of equals. */
function newestOf(files) {
  const time = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
  return files.reduce((best, file) => (best && time(best) >= time(file) ? best : file), null);
}

/** The file is there and this process may not read it. */
function unreadable(filePath) {
  try {
    fs.closeSync(fs.openSync(filePath, 'r'));
    return false;
  } catch (e) {
    return e.code !== 'ENOENT';
  }
}

/** One session of --tree: what the list over all agents needs of it, with its subagents, oldest first. */
function treeRow(row, id, file, children) {
  const { size: bytes, mtimeMs } = fs.statSync(file);
  return {
    sessionId: id, label: row.label, job: row.job, startedBy: row.startedBy, ranIn: row.ranIn, startTime: row.startTime, mtime: row.mtime,
    file, bytes, mtimeMs, children: children.sort((a, b) => (a.startedAt || '').localeCompare(b.startedAt || '')),
  };
}

/**
 * List mode for a reader: sort, scope, hide junk, cap, and drop the deep-only
 * fields. Deep-search rows are ranked by relevance, the plain list by mtime.
 */
function finishList(sessions, opts, deep) {
  if (deep) {
    const scored = [];
    for (const s of sessions) {
      if (!s || !s.sessionId) continue;
      const { search, ...rest } = s;
      if (!search) continue;
      scored.push({ ...rest, ...search });
    }
    sessions = scored;
    sessions.sort((a, b) => {
      // Weighted: a term you typed or the agent discussed outranks one buried in tool output.
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      return (b.mtime || '').localeCompare(a.mtime || '');
    });
  } else {
    sessions = sessions.filter(s => s && s.sessionId);
    sessions.sort((a, b) => (b.mtime || '').localeCompare(a.mtime || ''));
  }
  // Before the cap, so that newer sessions of the other kind take no place.
  sessions = sessions.filter((s) => wantedBy(s.startedBy, opts.by) && passesScope(s, opts));
  if (!opts.includeJunk) sessions = sessions.filter(s => !s.isJunk);
  sessions = sessions.slice(0, opts.limit);
  // Deep-scan fields stay out of a list: the detail call returns them.
  return sessions.map(({ userMessages, toolCalls, toolSummary, messages, ...rest }) => rest);
}

module.exports = {
  parseArgs,
  parseDuration,
  startedBy,
  wantedBy,
  withoutT3Note,
  titleOf,
  ranIn,
  passesScope,
  maskSecrets,
  buildSnippet,
  newSearch,
  searchChunk,
  searchResult,
  MAX_PART_CHARS,
  spokenPart,
  cut,
  capTimeline,
  intoRun,
  topWords,
  processInChunks,
  linesOf,
  readHead,
  linesAfter,
  readTail,
  newestOf,
  unreadable,
  treeRow,
  finishList,
};
