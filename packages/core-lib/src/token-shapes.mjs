// The shapes of keys and tokens. SCAN_RULES, at the end, is the one list of every scan that stops a text: the leak
// scan with the git guard (ops/scripts/lib/leak-rules.mjs) and the session logs (@dodd/lessons secrets.mjs).
//
// The JWT and GitHub token shapes are found in one pass over a text. mask-secrets.mjs, the masker of all
// pages and reports, uses this file, and so do these scans and masks: @dodd/lessons secrets.mjs (findSecrets),
// project-context's conversion-inputs.ts, and in ops/scripts lib/leak-rules.mjs, lib/service-supervisor.mjs
// and council-queue-reporter.mjs. Hooks and the leak scan load it without an install, so it imports nothing.
//
// A GitHub token is `gh?_` or `github_pat_` and a run of letters and digits, or an app token in the
// current format: `ghs_`, the app's number, `_` and a JWT. A mask also finds an app token that was cut
// off anywhere after "eyJ", since text is often shortened before it is masked.
//
// Three settings, because the callers differ in what a false match costs:
//   default   the lengths of real tokens: for masks of text people read
//   report    the same, but an app token needs ten characters after "eyJ", so that a mention of the
//             format does not stop a commit: for scans (TOKEN_RULES)
//   loose     shorter runs count too, and any value after an app's number: for logs and error lines
//
// token-shapes.selftest.mjs keeps the patterns the callers used before as a reference: whatever they
// matched is still found, and the cost is linear.

// A token starts at a word boundary, or right after an escape whose last character is a letter or
// digit, where there is none: a written-out \n, \r, \t or \u0022, a percent-encoded character (%3D), or
// a terminal code ([32m, [K), whose escape character may be raw, written out or already stripped. The
// 60 characters of a code hold a 24-bit text and background colour.
const ESCAPE = String.raw`(?<=\[[0-9;:]{0,60}[mK]|\\(?:[nrt]|u[0-9A-Fa-f]{4})|%[0-9A-Fa-f]{2})`;
const START = String.raw`(?:\b|${ESCAPE})`;
/** Where a token may start, for the patterns of other shapes (`also` below). */
export const TOKEN_START = START;

// The least characters in the three parts of a JWT, the first without its "eyJ".
const JWT_STRICT = [10, 10, 5];
const JWT_LOOSE = [4, 4, 0];
// A JWT may also follow "_", as it does in an app token whose start was cut off.
const JWT_RE = new RegExp(String.raw`(?:\b|(?<=_)|${ESCAPE})eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}`, "g");

// An app token may start anywhere, even inside a word, because "eyJ" follows its number. Without "eyJ"
// it could be an ordinary name (highs_52_week.min.js), so only `loose` takes one, at a token's start.
const APP = String.raw`gh[pousr]_\d+_eyJ[\w-]*(?:\.[\w-]+){0,2}`;
const APP_REPORT = String.raw`gh[pousr]_\d+_eyJ[\w-]{10,}(?:\.[\w-]+){0,2}`;
const APP_LOOSE = String.raw`${START}gh[pousr]_\d+_[\w-]+(?:\.[\w-]+){0,2}`;
// Its end is open: `_` belongs to a word, so there is no word boundary between a key and `_old`.
const PLAIN = String.raw`${START}(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{40,})`;
const PLAIN_LOOSE = String.raw`${START}(?:gh[pousr]|github_pat)_[\w-]{8,}`;
const GITHUB_RES = {
  default: [APP, PLAIN].map((p) => new RegExp(p, "g")),
  report: [APP_REPORT, PLAIN].map((p) => new RegExp(p, "g")),
  loose: [APP, APP_LOOSE, PLAIN_LOOSE].map((p) => new RegExp(p, "g")),
};

const RUN = /[\w-]*/y;
/** Where the run of [A-Za-z0-9_-] that starts at `from` ends. */
function runEnd(text, from) {
  RUN.lastIndex = from;
  RUN.test(text);
  return RUN.lastIndex;
}

const atBoundary = (text, at) => at === 0 || !/\w/.test(text[at - 1]);
const afterUnderscore = (text, at) => text[at - 1] === "_";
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
 * [{ id, start, end }]. One scan per kind of start, so that none hides a token of another kind.
 */
export function findJwts(text, lengths = JWT_STRICT) {
  return joined([atBoundary, afterUnderscore, afterEscape].flatMap((startsAt) => scanJwts(text, lengths, startsAt)));
}

const GITHUB_STARTS = ["ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_"];
/** Every GitHub token in the text: [{ id, start, end }]. */
export function findGithubTokens(text, { loose = false, report = false } = {}) {
  if (!GITHUB_STARTS.some((start) => text.includes(start))) return [];
  return joined(GITHUB_RES[loose ? "loose" : report ? "report" : "default"].flatMap((re) => spansOf(text, re, "token-github")));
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

/** What a scan reports under one id. The JWT inside an app token is part of that token, not a second finding. */
const reported = (id) => (text) => joined([...findJwts(text), ...findGithubTokens(text, { report: true })]).filter((s) => s.id === id);

/**
 * The two shapes as entries for a rule table. `find` is the scan to use. `re` is the same shape as
 * one pattern, for readers of a table that build their own RegExp from `re.source` (a pack's commit
 * check does).
 */
export const TOKEN_RULES = Object.freeze([
  { id: "token-jwt", re: JWT_RE, find: reported("token-jwt") },
  { id: "token-github", re: new RegExp(`${APP_REPORT}|${PLAIN}`, "g"), find: reported("token-github") },
]);

const shape = (id, body) => ({ id, re: new RegExp(`${START}${body}`, "g") });

/**
 * Every shape that is a secret whatever stands around it, for scans that stop a push, a post or a session log. A match
 * has to be a key and not a word that starts like one, so these are narrower than the masker's: random text holds digits
 * and capitals, and a name such as sk-loading-spinner-for-the-page or pk_test_customers does not. Each look ahead is
 * bounded, so the cost stays linear. A new kind of key goes here; its made-up example goes in fixtures/key-samples.mjs.
 */
export const SCAN_RULES = Object.freeze([
  ...TOKEN_RULES,
  shape("token-slack", "xox[abprs]-[A-Za-z0-9-]{10,}"),
  shape("token-aws", "AKIA[0-9A-Z]{16}(?![0-9A-Za-z])"),
  // OpenAI, Anthropic and the services that write their keys the same way: a digit, and a capital, 16 signs in a row or
  // the parts of a UUID (Langfuse).
  shape("token-openai-anthropic", "sk-(?=[\\w-]{0,80}\\d)(?=[\\w-]{0,80}(?:[A-Z]|[a-z0-9]{16}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-))[\\w-]{24,}"),
  { id: "private-key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  shape("token-gitlab", "glpat-(?=[\\w-]{0,80}[\\dA-Z])[\\w-]{16,}"),
  shape("token-npm", "npm_[A-Za-z0-9]{30,}"),
  // A webhook secret is base64 at Svix and the services that follow Standard Webhooks.
  shape("token-stripe", "(?:(?:sk|pk|rk)_(?:live|test)_(?=[A-Za-z0-9]{0,80}[\\dA-Z])[A-Za-z0-9]{16,}|whsec_(?=[A-Za-z0-9+/]{0,80}[\\dA-Z])[A-Za-z0-9+/]{16,}={0,2})"),
  shape("token-google", "AIza[\\w-]{30,}"),
  // The part behind the number is about 35 signs and starts with an A; a time and a commit id ("1735250400:9f8e…") is no
  // token. Its end is open, since text may stand right behind it ("__<token>__") or it may be cut.
  { id: "token-telegram", re: /(?<!\d)\d{8,10}:A[\w-]{29,}/g },
]);

/**
 * Whether a value is nothing but a mark a mask left ("[redacted]", "[redacted:token-jwt]") and closing
 * punctuation. A value with more text behind the mark is not: that text may be part of a secret.
 */
export const isRedactionMark = (value) => /^\[redacted(?:$|[^\]]*\](?:[)\]>.:!?*_~`|\u2026]|\\[nrt]?)*$)/i.test(value);
