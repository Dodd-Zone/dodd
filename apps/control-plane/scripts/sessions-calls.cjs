// What codex-sessions.cjs and agy-sessions.cjs share beside sessions-shared.cjs: the lines of a file, a line as a record,
// the calls of tools in a session, and how the program answers.

const { MAX_STRING_LENGTH } = require('buffer').constants;
const fs = require('fs');
const { StringDecoder } = require('string_decoder');
const { maskSecrets } = require('./sessions-shared.cjs');

const PIECE_BYTES = 1 << 16;
/** Stands for a line that is longer than a text can be (about 512 MB). It is no JSON, so it counts as a damaged line. */
const TOO_LONG = '(too long)';

/** The lines of a file, ended by "\n". Reads only as far as they are taken. */
function* linesFrom(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(PIECE_BYTES);
    const decoder = new StringDecoder('utf8');
    let open = ''; // the line that hasn't ended yet, or TOO_LONG
    const goOn = (piece) => {
      open = open === TOO_LONG || open.length + piece.length > MAX_STRING_LENGTH ? TOO_LONG : open + piece;
    };
    for (let n; (n = fs.readSync(fd, buffer, 0, buffer.length, null)); ) {
      const pieces = decoder.write(buffer.subarray(0, n)).split('\n');
      const next = pieces.pop();
      for (const piece of pieces) {
        goOn(piece);
        yield open;
        open = '';
      }
      goOn(next);
    }
    goOn(decoder.end());
    if (open) yield open;
  } finally {
    fs.closeSync(fd);
  }
}

/** The object on a line; null for anything else, also for JSON that is no object. */
function recordOn(line) {
  try {
    const record = JSON.parse(line);
    return record && typeof record === 'object' && !Array.isArray(record) ? record : null;
  } catch {
    return null;
  }
}

const textOr = (value, other) => (typeof value === 'string' && value ? value : other);

/** A count in a record: a finite number, also one written as a text; null for anything else. */
function numberIn(value) {
  const number = typeof value === 'string' && /^[+-]?\d+$/.test(value) ? Number(value) : value;
  return Number.isFinite(number) ? number : null;
}

/**
 * A quick look before a text is masked for the search: false when none of the words can be found in it. The masker only
 * puts "•••" in the place of something, and a cut only "…", so what is not in a text is not in its masked form either.
 */
function wordFinder(terms) {
  if (terms.some((term) => /[•…]/.test(term))) return () => true;
  return (text) => {
    const lower = text.toLowerCase();
    return terms.some((term) => lower.includes(term));
  };
}

// ---- Calls ----

const LISTED_CALLS = 400;

/** The calls of one session: all of them counted, and in full the first 400 and each later one that failed. */
const newCalls = () => ({ count: 0, errors: 0, listed: [], sums: new Map() });

/** Adds a call. Gives { call, sum, isListed }, which addFailure wants when its answer comes. */
function addCall(calls, name, { id, input, timestamp }) {
  // By the real name, so that two tools stay two when the masker leaves the same of their names.
  if (!calls.sums.has(name)) calls.sums.set(name, { name: maskSecrets(name), count: 0, errors: 0, blocked: 0 });
  const sum = calls.sums.get(name);
  const call = { id, name: sum.name, input, timestamp, error: false, blocked: false };
  const isListed = calls.count < LISTED_CALLS;
  if (isListed) calls.listed.push(call);
  calls.count++;
  sum.count++;
  return { call, sum, isListed };
}

function addFailure(calls, { call, sum, isListed }, { blocked, result }) {
  Object.assign(call, { error: true, blocked, result });
  calls.errors++;
  sum.errors++;
  if (blocked) sum.blocked++;
  if (!isListed) calls.listed.push(call);
}

/** The most frequent tool first, equals in the order of their first call. */
const summaryOf = (calls) => [...calls.sums.values()].sort((a, b) => b.count - a.count);

/** Counts a call in the run of tools at the end of `parts`, or in a new one. Gives the run. */
function addToRun(parts, call) {
  // Without a prototype, since a tool may be called "constructor".
  if (parts.at(-1)?.type !== 'tools') parts.push({ type: 'tools', calls: Object.create(null) });
  const run = parts.at(-1);
  run.calls[call.name] = (run.calls[call.name] ?? 0) + 1;
  return run;
}

// ---- The program ----

/** An error that is an answer: one line on stderr and an exit code. */
class Refusal extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** Prints the text that `answer` gives. The program ends by itself, so that a pipe gets all of it. */
async function run(answer) {
  try {
    process.stdout.write(`${await answer()}\n`);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    process.stderr.write(`${error.message}\n`);
    process.exitCode = error.code;
  }
}

module.exports = { linesFrom, recordOn, textOr, numberIn, wordFinder, newCalls, addCall, addFailure, summaryOf, addToRun, Refusal, run };
