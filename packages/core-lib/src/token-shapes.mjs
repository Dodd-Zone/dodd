// The JWT and GitHub token shapes, found in one pass over a text. Every mask and scan of Dodd that
// looks for them uses this file: outcomes.mjs, @dodd/lessons secrets.mjs, project-context's
// conversion-inputs.ts, and in ops/scripts lib/leak-rules.mjs, lib/service-supervisor.mjs and
// council-queue-reporter.mjs. Hooks and the leak scan load it without an install, so it imports nothing.
//
// A GitHub token is `gh?_` or `github_pat_` and a run of letters and digits, or an app token in the
// current format: `ghs_`, the app's number, `_` and a JWT. An app token may also be cut off anywhere
// after the number, since text is often shortened before it is masked.
//
// Two settings, because the callers differ in what a false match costs:
//   default   the lengths of real tokens: for scans that stop a commit and for text people read
//   loose     shorter runs count too: for logs and error lines
//
// token-shapes.selftest.mjs keeps the patterns the callers used before as a reference: whatever they
// matched is still found, and the cost is linear.

// A token starts at a word boundary, or right after an escape whose last character is a letter or
// digit, where there is none: a terminal code ([32m, [K; its escape character may be raw, written out
// or already stripped), a written-out \n, \r, \t or \u0022, or a percent-encoded character (%3D).
const ESCAPE = String.raw`(?<=\[[0-9;:]{0,20}[mK]|\\(?:[nrt]|u[0-9A-Fa-f]{4})|%[0-9A-Fa-f]{2})`;
const START = String.raw`(?:\b|${ESCAPE})`;

// The least characters in the three parts of a JWT, the first without its "eyJ".
const JWT_STRICT = [10, 10, 5];
const JWT_LOOSE = [4, 4, 0];
const JWT_RE = new RegExp(String.raw`${START}eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}`, "g");

// The value after the app's number: a JWT, whole or cut; any three dotted parts; or one long part.
const APP_VALUE = String.raw`(?:eyJ[\w-]*(?:\.[\w-]+){0,2}|[\w-]+(?:\.[\w-]+){2}|[\w-]{20,}(?:\.[\w-]+)?)`;
// It may start anywhere, even inside a word: the prefix with its number is specific enough.
const APP = String.raw`gh[pousr]_\d+_${APP_VALUE}`;
const PLAIN = String.raw`${START}(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{40,})\b`;
const PLAIN_LOOSE = String.raw`${START}(?:gh[pousr]|github_pat)_[\w-]{8,}`;
const APP_RE = new RegExp(APP, "g");
const PLAIN_RE = { strict: new RegExp(PLAIN, "g"), loose: new RegExp(PLAIN_LOOSE, "g") };

const RUN = /[\w-]*/y;
/** Where the run of [A-Za-z0-9_-] that starts at `from` ends. */
function runEnd(text, from) {
  RUN.lastIndex = from;
  RUN.test(text);
  return RUN.lastIndex;
}

const atBoundary = (text, at) => at === 0 || !/\w/.test(text[at - 1]);
const ESCAPE_AT = new RegExp(ESCAPE, "y");
function afterEscape(text, at) {
  ESCAPE_AT.lastIndex = at;
  return ESCAPE_AT.test(text);
}

/**
 * The JWTs whose start `startsAt` accepts. A run of token characters is read at most three times, as
 * the first, second or third part, however many starts it holds: when one start fails, every later
 * start in the same run fails too.
 */
function scanJwts(text, [head, body, tail], startsAt) {
  const out = [];
  let at = text.indexOf("eyJ");
  while (at !== -1) {
    if (!startsAt(text, at)) {
      at = text.indexOf("eyJ", at + 3);
      continue;
    }
    const first = runEnd(text, at);
    let next = first;
    if (first - at - 3 >= head && text[first] === ".") {
      const second = runEnd(text, first + 1);
      if (second - first - 1 >= body && text[second] === ".") {
        const third = runEnd(text, second + 1);
        if (third - second - 1 >= tail) {
          out.push({ id: "token-jwt", start: at, end: third });
          next = third;
        }
      }
    }
    at = text.indexOf("eyJ", next);
  }
  return out;
}

const spansOf = (text, re, id) => Array.from(text.matchAll(re), (m) => ({ id, start: m.index, end: m.index + m[0].length }));

/** The spans in order, overlapping ones joined under the id of the first. */
function joined(spans) {
  const out = [];
  for (const s of spans.sort((a, b) => a.start - b.start || b.end - a.end)) {
    const last = out.at(-1);
    if (last && s.start < last.end) last.end = Math.max(last.end, s.end);
    else out.push(s);
  }
  return out;
}

/**
 * Every JWT in the text, as JWT_RE matches it (or the same pattern with other least lengths):
 * [{ id, start, end }]. Two scans, so that a start after an escape never hides one at a boundary.
 */
export function findJwts(text, lengths = JWT_STRICT) {
  return joined([...scanJwts(text, lengths, atBoundary), ...scanJwts(text, lengths, afterEscape)]);
}

/** Every GitHub token in the text: [{ id, start, end }]. */
export function findGithubTokens(text, { loose = false } = {}) {
  if (!/gh[pousr]_|github_pat_/.test(text)) return [];
  return joined([...spansOf(text, APP_RE, "token-github"), ...spansOf(text, loose ? PLAIN_RE.loose : PLAIN_RE.strict, "token-github")]);
}

/**
 * Every token of both shapes, joined where they overlap. `also` adds a caller's own shapes
 * ([{ id, re }], global patterns) to the same pass, so that none of them cuts a token in two.
 */
export function tokenSpans(text, { loose = false, also = [] } = {}) {
  return joined([...findJwts(text, loose ? JWT_LOOSE : JWT_STRICT), ...findGithubTokens(text, { loose }), ...also.flatMap(({ id, re }) => spansOf(text, re, id))]);
}

/** The text with every token replaced by replace(id). */
export function replaceTokens(text, replace, options) {
  let out = "";
  let from = 0;
  for (const { id, start, end } of tokenSpans(text, options)) {
    out += text.slice(from, start) + replace(id);
    from = end;
  }
  return out + text.slice(from);
}

/**
 * The two shapes as entries for a rule table. `find` is the scan to use. `re` is the same shape as
 * one pattern, for readers of a table that build their own RegExp from `re.source` (a pack's commit
 * check does).
 */
export const TOKEN_RULES = Object.freeze([
  { id: "token-jwt", re: JWT_RE, find: (text) => findJwts(text) },
  { id: "token-github", re: new RegExp(`${APP}|${PLAIN}`, "g"), find: (text) => findGithubTokens(text) },
]);
