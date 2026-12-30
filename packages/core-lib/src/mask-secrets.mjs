// The one masker: takes secrets out of a text that a page, a report or a kept file shows. The dashboard
// (lib/mask-secrets.mjs), outcomes.mjs, @dodd/lessons secrets.mjs, and in ops/scripts lib/service-supervisor.mjs,
// lib/log-mask.mjs and council-queue-reporter.mjs use it, each with its own mark. Hooks load it without an install, so
// it imports only token-shapes.mjs.
//
//   maskSecrets(text)                          "•••" for each secret
//   maskSecrets(text, (id) => `[${id}]`)       a mark of your own; id is null for a value found by its name
//   maskSecrets(text, mark, { ids: true })     for a log of work: a commit id behind "at" and a thread's id stay
//
// Only the secrets change. The patterns read a plain form of the text (no colour codes, "ﬁ" as two letters), and the
// places they find are put back into the text as it was written.
//
// In order: private key blocks, sign-in data in an address, values behind a name that says they are secret,
// values given to a command or said in a sentence, known shapes (a GitHub token, a JWT, sk-…), and long runs
// of letters and digits. When it is unsure, it masks. What it hides without need: the rest of a line behind
// "password:", "secret:", "Authorization:" or "Cookie:", a word of eight letters behind "Basic" or "Bearer", a long
// hash, and a full commit id with no word of Git before it. fixtures/secret-texts.mjs holds examples of both, what goes
// and what stays; fixtures/former-masks.mjs compares it with the maskers it took the place of.
//
// Most texts hold no secret, so each step first looks for what it needs (a piece of a name, a known beginning, 32 signs
// in a row) and starts there. The cost grows with the text and not faster: every repeat in a
// pattern is bounded or runs once to where the search goes on, and what is looked at without being taken is at most AHEAD characters.

import { isRedactionMark, TOKEN_START, tokenSpans } from "./token-shapes.mjs";

const DOTS = "•••";
const AHEAD = 300;

// ---- names -------------------------------------------------------------------------------
/** A name that says its value is secret. Not: tokenizer, secretary, author, authentic. */
const SECRET_NAME = /token(?!i[sz])|secret(?!ar)|passw(?!ordless)|passphrase|pwd|cookie(?!cutter)|(?:api|access|private|signing|encryption|master|client|ssh|licen[cs]e|recovery|deploy|account)[_-]?key|auth(?!or(?!i[sz])|entic(?!at))|bearer|credential|passcode|[_-]pass$|^-{0,2}pass$|^(?:pw|pin|otp)$|[_-](?:pw|otp)$/i;
/** A piece of every such name. Most texts hold few of them, so only the names around one are looked at. */
const PIECE = /token|secret|pass|pwd|cookie|key|auth|bearer|credential|phrase|sess|pin|otp|pw/gi;
/** The names that servers give the cookie of a session. "sessionId" is a session of an agent, and no secret. */
const SESSION_COOKIE = /^(?:JSESSIONID|PHPSESSID|sessionid)$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?!\w)/i;
const ENV_KEY = /[A-Z0-9]_KEY$/;
/** "API key", "private key": the word before says it. */
const KEY_WORD = /^(?:keys?|phrase)$/i;
const BEFORE_KEY = /(?:^|[^A-Za-z])(?:api|access|secret|private|signing|encryption|auth|ssh|licen[cs]e|recovery|master|client|pass) $/i;
/** secrets.mjs:33 is a place in a file. Anything else behind its colon can be what stands in the file. */
const FILE_NAME = /\.(?:[cm]?[jt]sx?|mdx?|jsonl?|ya?ml|py|rb|go|rs|sh|ps1|css|html?|txt|log|toml|sql|java|cs|php|svg|png|lock)$/i;
/** Their value can be words with blanks between them, so it goes on to the end of the line. */
const PHRASE_NAME = /passw|passphrase|passcode|pwd|secret|credential|(?:^|[_-])pass$|^phrase$/i;
const HEADER_NAME = /(?:^|[-_.])(?:authorization|cookies?)$/i;
const COOKIE_NAME = /cookies?$/i;
/** Names that start an ordinary sentence too: "auth: keep the session", "Tokens: how they are counted". */
const BARE_NAME = /^(?:o?auth|authentication|tokens|cookies)$/i;
/** A line of a shell: the value ends at the first blank, and a command may follow. */
const SHELL_NAME = /^[A-Z][A-Z0-9_]*$/;
/** What goes on behind the words of a password: another name and value, another command, a flag. */
const GOES_ON = /\s(?:[\w.-]{1,40}=|&&|\||--?[A-Za-z])/;
const COUNT_NAME = /tokens(?:[_-]?(?:used|in|out|left|total|count|limit|max|min))?$|token[_-]?(?:count|limit|usage|budget|total|max|min)$|tokens?[_-]?per[_-]?\w+$/i;
/** A flag that names a file, a number or a switch, not the secret. */
const PLAIN_FLAG = /^-+(?:no|with|without|skip|require)-|[_-](?:stdin|file|path|dir|name|id|url|type|env|ttl|count|limit)$/i;

// ---- values ------------------------------------------------------------------------------
/**
 * Where a word that is no value has to end: at a blank, with only closing signs before it, or where the next pair
 * begins. In "password=yes.ab12" and "password=<a>b12" more follows, and then it is a value.
 */
const END = "(?=[)\\]}>.,;:!?|\"'`*\\\\]{0,12}(?:\\s|$)|[)\\]}>\"'`\\\\]{0,8}[,;&][{\\[\"'`\\\\]{0,8}[\\w.-]{1,40}\\\\{0,8}[\"'`]?\\s{0,3}[=:])";
const COUNT = new RegExp(`^[~≈]?\\d[\\d.,_]*(?:/\\d+)?(?:[kKmM%]|ms|s)?${END}`);
const VERSION = new RegExp(`^\\d+(?:\\.\\d+)+${END}`);
/** What a type, a check or a form says where the value would stand. */
const STATE = "(?:string|number|boolean|unknown|any|null|undefined|none|true|false|yes|no|required|optional|missing|empty|unset|invalid|expired|read|write)(?:\\[\\])?";
const NOT_A_VALUE = new RegExp(`^${STATE}(?:\\s{0,9}\\|\\s{0,9}${STATE}){0,6}${END}`, "i");
/** A declared type, and the value behind it: string = "…", string | undefined = "…", Buffer = "…". */
const TYPED = new RegExp(`^(?:${STATE}|[A-Z][\\w.]{0,40}|str|bytes|text)(?:<[^\\n"'\`=]{0,40}>|\\[\\]|[?!]|\\s{0,3}[|&]\\s{0,3}[\\w.]{1,40}(?:\\[\\])?){0,6}\\s{0,9}=\\s{0,9}(?=\\\\{0,8}["'\`])`);
/** What stands between a variable and the value that counts when it isn't set. */
const OTHERWISE = /^[\])}!\s]{0,6}(?:\|\||\?\?|or(?=\s))\s{0,9}(?=\\{0,8}["'`])/i;
/** config.token || "…": what counts when the variable in front has no value. */
const FALLBACK = /^[ \t]{0,3}(?:\|\||\?\?)[ \t]{0,3}(?=\\{0,8}["'`])/;
/** env("API_TOKEN", "…"), environ["API_TOKEN"] or "…": the last one is the value. */
const DEFAULT_OF = /^(?:await\s{1,3})?[\w$.?!]{0,60}(?:env\w{0,10}!?|\.get|config|default)\s?[([]\s{0,3}(["'`])([\w.:-]{1,80})\1\s{0,3}(?:,|[)\]]!?\s{0,3}(?:\|\||\?\?|or(?=\s)))\s{0,3}(?=["'`])/i;
const ENV_CALL = /(?:env|environ|get|config|default)\w{0,10}\s?\(\s?\\*["'`]$/i;
/** await getToken(): a function by its name, and nothing in quotes. */
const AWAITED = /^await\s{1,3}[\w$.?]{1,80}\([\w$.,\s]{0,100}\)/;
/** The name of a variable, by its words: DB_PASSWORD, TOKEN. Capitals and digits mixed can be a value. */
const VARIABLE = "(?:[A-Z]{1,30}(?:_[A-Z]{1,30}){1,6}|[A-Z]{0,30}(?:TOKEN|SECRET|PASSWORD|PASS|KEY|COOKIE|AUTH)[A-Z]{0,10})";
/** A name in the place of a value: <token>, $TOKEN, ${TOKEN}, %TOKEN%, {{token}}, process.env.TOKEN, a mark. */
const PLACEHOLDER = new RegExp(`^(?:<[A-Za-z][A-Za-z .…_-]{0,60}>|\\$\\{[\\w.$()[\\]-]{1,80}\\}|\\$\\{\\{\\s{0,3}[\\w.-]{1,80}\\s{0,3}\\}\\}|\\$(?:env:)?${VARIABLE}|%${VARIABLE}%|\\{\\{\\s{0,3}[\\w.$-]{1,60}\\s{0,3}\\}\\}|process\\.env\\.[A-Z0-9_]{1,60}|•••|\\.{3}|…)${END}`);
/** Words of a sentence. The first one has small letters only (a capital may begin it): anything else can be a value. */
const SENTENCE = /^[A-Za-z][a-z]{0,19}[ \t]+[A-Za-z][A-Za-z'-]{0,19}[ \t]+[A-Za-z][A-Za-z'-]{0,19}(?=[\s.,;:!?)]|$)/;
const SCHEME = /^(?:Bearer|Basic|Token|Digest|ApiKey|Negotiate)[ \t]+(?=\S{3})/i;
/** [STORE_USER, STORE_KEY]: names of variables, not their values. */
const EMPTY_LIST = new RegExp(`^\\[\\s*\\]${END}`);
const NAME_LIST = /^\[ {0,9}[A-Z]{1,40}_[A-Z_]{1,40}(?:, {0,9}[A-Z]{1,40}_[A-Z_]{1,40}){0,20} {0,9}\]/;
const FOLDER = /^(?:~(?=[\\/\s]|$)|\/|[A-Za-z]:[\\/])[\w./\\:@+-]*(?=\s|$)/;
const PLAIN_WORD = /^[A-Za-z]?[a-z]*[.,;:!?)]*$/;
const TASK_ID = /^[A-Z]{1,6}-\d{1,6}\W{0,3}$/;

const Q = "\\\\{0,8}[\"'`]"; // a quote, also escaped, in JSON inside JSON
const OPENS = new RegExp(`\\\\{0,8}["'\`]`, "y");
const B = "\\s{0,200}";
/**
 * A name and the sign after it: "=", ":", "=>", a comparison, an encoded "=", the end of an XML tag, or, behind
 * a closing quote, a comma. In a list of names and values the word "value" stands between them. YAML's block
 * sign ("|") or a sign at the end of the line behind which a shell reads on may follow, and Markdown's stars may stand around it. An arrow
 * and the line of a table count only for a value that is made like a secret.
 */
const NAMED = new RegExp(
  `(?<![\\w.-])([\\w.-]+)(?:(${Q})[\\])]{0,2}|\\}(?<=\\$\\{env:[\\w.]{1,80}\\}))?((?:\\?|\\*{1,3}|\\\\{1,8}|${B})(?:[-=]>|→|:=|[!=]?={1,2}|:|\\|\\||\\?\\?|(?<!\\w)or(?=\\s)|\\|)(?:\\*{1,3}(?=\\s))?${B}(?:[|>][+-]?[ \\t]{0,9}\\r?\\n${B}|\\\\{3,40}(?:r\\\\{1,20})?n[ \\t]{0,40}|(?:[\\\\^](?:[ \\t]{0,20}\\r?\\n|[ \\t])[ \\t]{0,40}){1,3}|\`(?:[ \\t]{0,20}\\r?\\n[ \\t]{0,40}|[ \\t]{1,40}(?=["'$])))?|%3[AD]|>|[\\s,]{1,40}(?:${Q})?value(?:${Q})?${B}[:=]${B}|${B},${B}(?=${Q}))`,
  "iy",
);
const IN_NAME = signs(/[\w.-]/);
/** A shell reads on in the next line behind such a sign. A page may show both lines in one: then only a blank follows the sign. */
const READS_ON = /(?:[\\`^](?:[ \t]*\r?\n|[ \t])[ \t]*)+$/;
/** Only behind a variable of PowerShell, a place in a table or a key of one: elsewhere a backtick at the end of a line closes code in a text, or opens a text in JavaScript. */
const BACKTICK = /`(?:[ \t]*\r?\n|[ \t])[ \t]*$/;
const POWERSHELL = /(?:\$\{?(?:\w{1,10}:)?|\$[\w.:]{1,40}\[["']|@\{[^}]{0,60})$/;
/** One line of a list: its sign or number, behind lines that hold only a comment, the first word, the rest. And the same when all lines stand in one. */
const ITEM = /((?:[ \t\r\n]{0,40}#[^\n]{0,300}\n){0,20}[ \t\r\n]{0,40}(?:[-*+]|\d{1,3}[.)])[ \t]{1,9})(\S{1,300})([^\n]{0,300})/y;
const ITEM_IN_LINE = /([ \t]{0,40}(?:#[ \t][^\n]{0,80}?[ \t])?(?:[-*+]|\d{1,3}[.)])[ \t]{1,9})(\S{1,300})/y;
/** Where a list begins, or a comment above its first line. */
const LIST = /^(?:#[^\n]{0,300}\n[ \t\r\n]{0,40}){0,20}(?:[-*+]|\d{1,3}[.)])[ \t]/;
const LIST_IN_LINE = /^(?:#[ \t][^\n]{0,80}?[ \t])?(?:[-*+]|\d{1,3}[.)])[ \t]/;

/** Whether all parts of a run are words or numbers, as in a path or a long name. Random text changes between letters and digits, small and capital, far more often. */
function isWords(run) {
  return run.split(/[-/_=.:]+/).every((part) => {
    if (part.length > 60) return false;
    const pieces = part.match(/[A-Z]?[a-z]+|[A-Z]+|\d+/g) ?? [];
    const digits = pieces.filter((p) => /\d/.test(p));
    const letters = pieces.length - digits.length;
    if (part.length <= 4 || /^[0-9a-f]{7,12}$/.test(part)) return true;
    return digits.length <= 1 && (!letters || (part.length - (digits[0]?.length ?? 0)) / letters >= (part.length > 16 ? 4 : 3));
  });
}

/** Whether a word is made like a password or a token: letters and digits mixed, and no path, version, date or id. */
function isOpaque(word) {
  const w = word.replace(/^[(["'`{<]+/, "").replace(/[.,;:!?)\]}"'`]+$/, "");
  if (/\s/.test(w) || !/\d/.test(w) || !/[A-Za-z]/.test(w) || TASK_ID.test(w) || /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(w)) return false;
  return !w.split(/[-/_.:\\]+/).every((part) => part.length <= 2 || /^(?:[A-Za-z]*\d{0,4}|\d+[a-z]?)$/.test(part));
}
const hasOpaque = (words) => words.split(/\s+/).some(isOpaque);

/** How many characters at the start of a text are a name in the place of a value, or 0. */
function placeholder(ahead) {
  const found = PLACEHOLDER.exec(ahead)?.[0];
  return found && !found.split(/\W+/).some(isOpaque) ? found.length : 0;
}
/** How many characters at the start of a text say "none", "string" and the like, or 0, also when something behind it looks like the value after all. */
function state(ahead) {
  const found = NOT_A_VALUE.exec(ahead)?.[0];
  return found !== undefined && !hasOpaque(/^[^\n,;)}\]|"'`=:]{0,200}/.exec(ahead.slice(found.length))[0]) ? found.length : 0;
}

const isBlank = (c) => c === undefined || ((c <= " " || c > "~") && /\s/.test(c));
const isQuote = (c) => c === '"' || c === "'" || c === "`";

// Of the text that is looked at now: the last line that was measured, the next double quote, and for each quote the stretch
// in which none closes. Without them many names in a long text would each walk to its end.
let line = [0, -1];
let double = [0, -1];
const unclosed = new Map();
/** So many more lines without a value are read on in all lists of a text together. */
const SPARE_LINES = 2000;
let spare = SPARE_LINES;
function newText() {
  line = [0, -1];
  double = [0, -1];
  unclosed.clear();
  spare = SPARE_LINES;
}

/** Where a value in quotes ends (the place of its closing quote), or -1. The quote closes with as many backslashes as it opened with. */
function closing(text, from, quote, limit = text.length) {
  const none = unclosed.get(quote);
  if (none && from >= none[0] && from <= none[1] && (limit <= none[1] || none[2])) return -1;
  const sign = quote.at(-1);
  const depth = quote.length - 1;
  let i = from;
  for (; i < limit && text[i] !== "\n"; i++) {
    if (text[i] !== sign) continue;
    let slashes = 0;
    while (i - slashes - 1 >= from && text[i - slashes - 1] === "\\") slashes++;
    const closes = depth ? slashes === depth : slashes % 2 === 0;
    // The apostrophe in 'it's here' closes nothing.
    if (closes && !(sign === "'" && /\w/.test(text[i + 1] ?? ""))) return i - (depth ? slashes : 0);
  }
  unclosed.set(quote, [from, i, i === text.length || text[i] === "\n"]);
  return -1;
}

function lineEnd(text, from) {
  if (from < line[0] || from > line[1]) {
    const end = text.indexOf("\n", from);
    line = [from, end === -1 ? text.length : end];
  }
  const stop = line[1];
  return text[stop - 1] === "\r" && stop > from ? stop - 1 : stop;
}

function nextDouble(text, from) {
  if (from < double[0] || from > double[1]) {
    const at = text.indexOf('"', from);
    double = [from, at === -1 ? text.length : at];
  }
  return double[1];
}

/** Where the rest of a line ends: at the quote that opened before the name, at the end of a JSON string, or at `stop`. */
function restEnd(text, from, quoteBefore, stop = lineEnd(text, from)) {
  if (quoteBefore) {
    const end = closing(text, from, quoteBefore, stop);
    if (end !== -1) return end;
  }
  if (quoteBefore) return stop;
  // Quotes come in pairs. One without a partner closes a string that began before the name.
  let open = false;
  for (let i = nextDouble(text, from); i < stop; i = nextDouble(text, i + 1)) {
    if (text[i - 1] === "\\") continue;
    if (!open && /^"\s{0,40}[,}\]]/.test(text.slice(i, i + 42))) return i;
    open = !open;
  }
  return stop;
}

/** Where a value without quotes ends: at a blank, or at a quote, comma or semicolon that something other than a value follows. */
function wordEnd(text, from, inQuery, limit = text.length) {
  let i = from;
  for (; i < limit && !isBlank(text[i]); i++) {
    const c = text[i];
    if (inQuery && c === "&") break;
    if ((c === "," || c === ";") && (isBlank(text[i + 1]) || isQuote(text[i + 1]))) break;
    if (isQuote(c) && (isBlank(text[i + 1]) || /[,;:.)}\]|&<>]/.test(text[i + 1]))) break;
  }
  while (i > from && text[i - 1] === "\\" && /["'`]/.test(text[i] ?? "")) i--;
  return i;
}

/** So many lines without a value are read on in each list, and then the spare ones. Else many names above one long list would each walk through all of it. */
const HARMLESS_LINES = 20;
/** Another secret name with a sign, or another option for a secret: it stands for a value of its own and is none itself. */
const NEXT_NAME = /^(?:\$?\{?env:|\$\{?|\$[\w.:]{1,40}\[)?["'`]?([\w.-]{1,80})["'`]?[\]})]{0,2}[ \t]{0,20}[:=]/;
const NEXT_FLAG = /^--?[A-Za-z][\w.-]{0,80}(?=[\s=])/;
function startsWithName(text, at) {
  const ahead = text.slice(at, at + 200);
  return isSecretName(NEXT_NAME.exec(ahead)?.[1] ?? "") || SECRET_NAME.test(NEXT_FLAG.exec(ahead)?.[0] ?? "");
}
/** In one line only a name that goes on itself: its value stands behind it. */
const NAME_GOES_ON = /^\S{1,90}[ \t]{0,20}[:=]?[ \t]{0,20}[\\^][ \t]/;
/** The name of a variable, a version or a path: no value, also when it holds a digit. */
const NO_ITEM = /^["'`]?(?:[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|v\d+(?:\.\d+)+|[\w.~-]*\/[\w./~-]*)["'`,.;]*$/;
/**
 * The values in a list: words made like a secret, or alone in their line and with a digit. A comment may stand beside
 * them or between them. The list ends at a line with ":" or "=" that holds no value, and at an option. A pair with a secret name is none of both.
 */
function listAt(text, at, item = ITEM) {
  const spans = [];
  let harmless = 0;
  item.lastIndex = at;
  for (let m = item.exec(text); m && (harmless < HARMLESS_LINES || spare-- > 0); m = item.exec(text)) {
    const [all, lead, word, rest = ""] = m;
    const alone = /^\s*(?:#|$)/.test(rest) && /\d/.test(word) && /[^\W\d]/.test(word) && !TASK_ID.test(word) && !COUNT.test(word) && !VERSION.test(word) && !NO_ITEM.test(word);
    const from = m.index + lead.length + (isQuote(word[0]) ? 1 : 0);
    const named = startsWithName(text, m.index + lead.length);
    if (!/:$/.test(word) && !named && !placeholder(word) && (alone || isOpaque(word))) {
      spans.push([from, wordEnd(text, from, false)]);
      item.lastIndex = Math.max(m.index + all.length, spans.at(-1)[1]);
    } else if (!named && (/^--?[A-Za-z]/.test(word) || /[:=]/.test((word + rest).split(/\s#/)[0]))) break;
    else harmless++;
  }
  return spans.length ? [spans[0][0], spans.at(-1)[1], spans] : null;
}

/**
 * Where a value in quotes ends that a line end cut in two: at the first such quote in the next three lines, when it closes
 * something there. -1 when it opens a text of its own.
 */
function closingBelow(text, end, quote) {
  if (quote !== '"' && quote !== "'") return -1;
  const below = text.slice(end, end + AHEAD);
  for (let i = below.indexOf(quote); i !== -1; i = below.indexOf(quote, i + 1)) {
    const lines = below.slice(0, i).split("\n");
    if (lines.length > 4) return -1;
    if (/\w/.test(below[i + 1] ?? "") && quote === "'" && /\w/.test(below[i - 1])) continue;
    const behind = below.slice(i + 1, i + 40);
    // Alone at the beginning of a line it closes only when nothing but signs follow.
    const closes = lines.at(-1).trim() ? /[^\s=:([{,]/.test(below[i - 1]) && /^(?:[\s,;:.)\]}|&]|$)/.test(behind) : /^[,;)\]}]{0,8}[ \t]*(?:\r?\n|$)/.test(behind);
    return closes ? end + i : -1;
  }
  return -1;
}

/** A line with a name of its own, as in a list of settings: it is no piece of the value above it. */
const OWN_NAME = /^-{0,2}([A-Za-z_][\w.-]*)=(?!=)(.?)/;
/** Alone in its line, and yet no piece of a broken value: a date, an empty setting, a file or a path. */
const NO_PIECE = /^\d{4}-\d\d-\d\d|^[A-Z]{2,}(?:_[A-Z0-9]+)+=$/;
const isNoPiece = (word) => NO_PIECE.test(word) || FILE_NAME.test(word) || (/^(?:\.{0,2}\/)?[a-z-]{3,}\/.*[^=]$/.test(word) && isWords(word));
const WRAPPED = /\r?\n[ \t]{0,40}([\w+/=.-]{2,400})[ \t]*(?=\r?\n|$)/y;
/** The end of a long value that goes on, alone in the next lines, because a terminal or a file breaks its lines at some width. */
function wrappedEnd(text, from, end) {
  if (end < text.length && !/^\r?\n/.test(text.slice(end, end + 2))) return end;
  const last = text.slice(Math.max(from, end - 60), end);
  if (/\n/.test(text.slice(Math.max(0, end - 60), end)) || end < 60 || !isOpaque(/[\w+/=.-]{20,}$/.exec(last)?.[0] ?? "")) return end;
  for (let i = 0; i < 40; i++) {
    WRAPPED.lastIndex = end;
    const m = WRAPPED.exec(text);
    const own = OWN_NAME.exec(m?.[1] ?? "");
    if (own && (own[2] || isSecretName(own[1]))) break;
    if (!m || isNoPiece(m[1]) || !/\d|[a-z][A-Z]|=$/.test(m[1]) || TASK_ID.test(m[1]) || VERSION.test(m[1]) || COUNT.test(m[1])) break;
    end = m.index + m[0].length;
    if (m[1].length < 40) break;
  }
  return end;
}

/** What is hidden behind a name: [start, end], for a list also the places of its values, or null when nothing there is a secret. */
function valueAt(text, { name, start, quoteAfter, sign, at, file = false }) {
  const ahead = text.slice(at, at + AHEAD);
  if (!ahead) return null;
  const header = HEADER_NAME.test(name);
  const cookie = header && COOKIE_NAME.test(name);

  if (sign === ">") {
    const end = text.slice(at, at + 1000).toLowerCase().indexOf(`</${name.toLowerCase()}`);
    return end === -1 ? null : [at, at + end];
  }
  const comma = /^\s*,\s*$/.test(sign);
  if (comma && !quoteAfter) return null;

  OPENS.lastIndex = at;
  const quote = OPENS.exec(text)?.[0];
  // "pass" is a result far more often: a check that passed, a count, a function.
  if (/^pass$/i.test(name)) {
    // cmdkey /pass:…, a mail setting "pass: …"
    const option = sign === ":" && /(?:^|\s)\/$/.test(text.slice(Math.max(0, start - 2), start));
    const made = /^\s*[:=]\s*$/.test(sign) && isOpaque(text.slice(at, wordEnd(text, at, false, at + 100)));
    if (!(quote ? /^(?::\s*|\s*=\s*)$/.test(sign) : option || made || (sign === "=" && !COUNT.test(ahead)))) return null;
  }
  // token || "…", environ["TOKEN"] or "…": only a text in quotes is the value. "or" is a word of sentences too.
  const other = /^\s*(?:\|\||\?\?|(or))\s*$/i.exec(sign);
  if (other && !quote) return null;
  if (other?.[1] && (quote.endsWith("`") || /^[A-Z][A-Z0-9]*_[A-Z0-9_]*\W/.test(ahead.slice(quote.length)) || !(quoteAfter ? /[\])]/.test(text[at - sign.length - 1]) : SHELL_NAME.test(name)))) return null;
  if (quote) {
    let from = at + quote.length;
    const triple = quote.repeat(3);
    if (ahead.startsWith(triple)) {
      from = at + triple.length;
      const end = text.slice(from, from + 5000).indexOf(triple);
      return [from, end === -1 ? lineEnd(text, from) : from + end];
    }
    let found = closing(text, from, quote);
    if (found === -1) found = closingBelow(text, lineEnd(text, from), quote);
    let end = found === -1 ? lineEnd(text, from) : found;
    const inside = text.slice(from, Math.min(end, from + AHEAD));
    const goesOn = found !== -1 && /[\w$@#%+=/~^*!"'-]/.test(text[end + quote.length] ?? "");
    if ((end === from && !goesOn) || (end > from && placeholder(inside) === end - from) || NOT_A_VALUE.exec(inside.trim())?.[0].length === inside.trim().length || (end - from < AHEAD && isRedactionMark(inside))) return null;
    // set("Cookie", "…"), append("password", "…") and ["--password", "…"] give a value; in a list of names the next one is no value.
    if (comma && !header && !name.startsWith("-") && !isOpaque(inside) && !ENV_CALL.test(text.slice(Math.max(0, start - 40), start)) && !(PHRASE_NAME.test(name) && !/^\w*(?:token|secret|passw|key)\w*$/i.test(inside) && /\(\\*["'`]$/.test(text.slice(Math.max(0, start - 10), start)))) return null;
    if (sign.trim() === "|" && !isOpaque(inside)) return null;
    // "ab"cd is one word to a shell.
    if (goesOn) end = wordEnd(text, end + quote.length, false);
    return [from, end];
  }

  if (/^(?:[!=]?==?=?|[-=]>|→|\|)$/.test(sign.trim()) && sign.trim() !== "=" && !(quoteAfter && sign.includes("=>"))) {
    // A comparison, an arrow in code or a cell of a table: a name follows, unless it is made like a token.
    // Without blanks around it, it can be "=" and a value that begins with "=" or ">".
    const near = wordEnd(text, at, false, at + 100);
    const tight = /^(?:={2,3}|=>)$/.test(sign) && near > at && !(sign === "==" && VERSION.test(ahead)) && !state(ahead) && !placeholder(ahead);
    return tight || (near - at >= 8 && isOpaque(text.slice(at, near))) ? [at, wordEnd(text, near, false)] : null;
  }
  if (/^pin$/i.test(name) && !/^\d{4,}/.test(ahead)) return null;
  const scheme = SCHEME.exec(ahead)?.[0].length ?? 0;
  // The value can stand behind a type, or be what counts when a variable isn't set.
  const typed = /:\s*$/.test(sign) ? (TYPED.exec(ahead)?.[0] ?? "") : "";
  const variable = placeholder(ahead.slice(scheme));
  const none = variable ? scheme + variable : state(ahead);
  const fallback = DEFAULT_OF.exec(ahead);
  let past = 0;
  if (typed && !hasOpaque(typed)) past = typed.length;
  else if (none) past = none + (OTHERWISE.exec(ahead.slice(none))?.[0].length ?? 0);
  else if (fallback && !isOpaque(fallback[2])) past = fallback[0].length;
  if (past > none) return valueAt(text, { name, start, quoteAfter: undefined, sign: "=", at: at + past });
  if (none || AWAITED.test(ahead) || SECURE_STRING.test(ahead) || /^\{\s|^\{["'`]|^\{$|^(?:\(\)|=>?|[<(])(?=\s|$)/.test(ahead)) return null;
  if (COUNT_NAME.test(name) ? COUNT.test(ahead) && !LIST.test(ahead) : COOKIE_NAME.test(name) && COUNT.exec(ahead)?.[0].length <= 5) return null;
  if (/^(?:OLD)?PWD$/.test(name) && FOLDER.test(ahead) && !hasOpaque(FOLDER.exec(ahead)[0])) return null;
  // A function: tokenWords = (n) => …
  if (!quoteAfter && /^\([^()\n]{0,200}\)\s{0,3}(?::[^=\n]{1,60})?=>/.test(ahead)) return null;

  // "tokens: # home" with the list below it.
  if (/[:=][ \t]*$/.test(sign) && /^#[^\n]*\n/.test(ahead) && LIST.test(ahead)) {
    const list = listAt(text, at);
    if (list) return list;
  }
  if (/\n/.test(sign)) {
    if (/[|>]/.test(sign)) return [at, lineEnd(text, at)];
    // On the next line the value stands alone, or it is no plain word. The name of the next pair and a sign of a list are none.
    if (LIST.test(ahead)) return listAt(text, at);
    const word = /^\S+/.exec(ahead)?.[0] ?? "";
    if (isOpaque(word)) return [at, wordEnd(text, at, false)];
    if (/[:({[]$/.test(word) || /^(?:[-#*+=]+|`{3}\S*|\|)$/.test(word)) return null;
    const alone = word.length === ahead.length || /^\S+[ \t]*(?:\r?\n|$)/.test(ahead);
    return alone || !PLAIN_WORD.test(word) ? [at, wordEnd(text, at, false)] : null;
  }
  if (ahead[0] === "[") {
    // Nothing, objects with names of their own, or a list of the names of variables.
    if (EMPTY_LIST.test(ahead) || /^\[\s*(?:\{\s{0,20}["'`]?[\w-]{1,40}["'`]?\s{0,9}:|$)/.test(ahead) || NAME_LIST.test(ahead)) return null;
    if (isRedactionMark(text.slice(at, wordEnd(text, at, false, at + AHEAD)))) return null;
    const stop = lineEnd(text, at);
    const end = text.slice(at, stop).search(/\](?:[\s,;}\])]|$)/);
    return [at + 1, end === -1 ? stop : at + end];
  }

  const lead = text[start - 1];
  const inQuery = lead === "?" || lead === "&" || sign.startsWith("%");
  if (!inQuery && !file) {
    // Behind "auth:" and the like, unless a word before the next name is made like a token.
    const sentence = sign.includes(":") && BARE_NAME.test(name) && SENTENCE.test(ahead) && !hasOpaque(/^[^\n:=]*/.exec(ahead)[0]);
    const quoteBefore = !quoteAfter && /["'`]/.test(lead ?? "") ? /\\*.$/.exec(text.slice(Math.max(0, start - 9), start))[0] : null;
    if (cookie ? /=/.test(ahead.split("\n", 1)[0]) || !sentence : header) return [at, restEnd(text, at, quoteBefore)];
    if (cookie) return null;
    // Words can only stand behind "password=" when the first one is a word: password=ab12 is over at the blank.
    if (PHRASE_NAME.test(name) && (sign !== "=" || (!SHELL_NAME.test(name) && /^[A-Za-z]+\s/.test(ahead)))) {
      const stop = lineEnd(text, at);
      // Behind "Basic " the next word belongs to it, whatever it looks like.
      const past = scheme ? wordEnd(text, at + scheme, false) : at;
      const more = sign.includes(":") ? null : GOES_ON.exec(text.slice(past, Math.min(stop, past + AHEAD)));
      const end = restEnd(text, at, quoteBefore, more ? past + more.index : stop);
      return [at, end === stop ? wrappedEnd(text, at, end) : end];
    }
    if (sentence && !scheme) return null;
  }
  if (LIST_IN_LINE.test(ahead)) return listAt(text, at, ITEM_IN_LINE);
  const from = at + scheme;
  const end = wordEnd(text, from, inQuery);
  if (file && end - from < 6 && PLAIN_WORD.test(text.slice(from, end))) return null;
  if (end === from || (end - from < AHEAD && isRedactionMark(text.slice(from, end)))) return null;
  return [from, wrappedEnd(text, from, end)];
}

const isSecretName = (name) => SECRET_NAME.test(name) || ENV_KEY.test(name);

/** "33", "33:12" or "33:the line itself" behind the name of a file. */
const isPlace = (ahead) => /^\d{1,5}(?::\d{1,5})?(?=[:),;\]]|\.?(?:\s|$))/.test(ahead) && !isOpaque(/^\S*/.exec(ahead)[0].replace(/^[\d:]+/, ""));

/** The values behind names. Lists have a pass of their own, before the others: a name in a comment of the list is then still found. */
const lists = (text) => named(text, false, true);
function* named(text, _ids, inLists = false, late = false) {
  newText();
  PIECE.lastIndex = 0;
  let after = 0; // the text before it is done
  for (let piece = PIECE.exec(text); piece; piece = PIECE.exec(text)) {
    let first = piece.index;
    while (first > after && IN_NAME[text.charCodeAt(first - 1)]) first--;
    let last = piece.index;
    while (IN_NAME[text.charCodeAt(last)]) last++;
    PIECE.lastIndex = last;
    NAMED.lastIndex = first;
    const m = NAMED.exec(text);
    if (!m) continue;
    const [, found, quoteAfter] = m;
    let [all, , , sign] = m;
    // "x[32mpass=": the end of a colour code is no part of the name.
    const before = text[m.index - 1] ?? "";
    let name = /[[;]/.test(before) ? found.replace(/^\d{1,3}m(?=.)/, "") : found;
    // "\npass=" with the line break written out.
    if (before === "\\" && /^[nrt]./.test(name) && isSecretName(name.slice(1))) name = name.slice(1);
    const secret = isSecretName(name) || (SESSION_COOKIE.test(name) && /^\s*[:=]\s*$/.test(sign) && (name !== "sessionid" || (sign === "=" && !UUID.test(text.slice(m.index + all.length, m.index + all.length + 40))))) || (KEY_WORD.test(name) && BEFORE_KEY.test(text.slice(Math.max(0, m.index - 16), m.index)));
    if (!secret) continue;
    const goesOn = BACKTICK.exec(sign)?.[0];
    if (goesOn && !POWERSHELL.test(text.slice(Math.max(0, m.index - 64), m.index))) {
      if (goesOn.includes("\n")) continue;
      // In one line it opens a quote.
      all = all.slice(0, -goesOn.length);
      sign = sign.slice(0, -goesOn.length);
    }
    const at = m.index + all.length;
    const file = FILE_NAME.test(name) && sign.includes(":");
    if (sign === ":" && file && isPlace(text.slice(at, at + AHEAD))) continue;
    if (sign === ">" && text[m.index - 1] !== "<") continue;
    // A line that goes on is read last (namedLate): the next one may be a command or a name with a value of its own.
    if (!inLists && READS_ON.test(sign) !== late) continue;
    if (late && !HEADER_NAME.test(name) && (sign.includes("\n") || (!PHRASE_NAME.test(name) && NAME_GOES_ON.test(text.slice(at, at + 200)))) && startsWithName(text, at)) continue;
    const ahead = text.slice(at, at + AHEAD);
    if (inLists && !LIST.test(ahead) && !LIST_IN_LINE.test(ahead)) continue;
    const plainSign = sign.replace(READS_ON, sign.includes("\n") && LIST.test(ahead) && listAt(text, at) ? "\n" : "");
    const span = valueAt(text, { name, start: m.index, quoteAfter, sign: plainSign, at, file });
    if (!span || span[1] <= span[0] || inLists !== !!span[2]) continue;
    for (const [from, to] of span[2] ?? [span]) yield [from, to, null];
    after = Math.max(span[1], m.index + all.length);
    const other = span[0] === at && FALLBACK.exec(text.slice(after, after + 20))?.[0];
    const next = other && valueAt(text, { name, start: m.index, quoteAfter: undefined, sign: "=", at: after + other.length });
    if (next && next[1] > next[0]) {
      yield [next[0], next[1], null];
      after = next[1];
    }
    PIECE.lastIndex = after;
  }
}

// ---- values without a sign -----------------------------------------------------------------
// A value may begin with "-" itself: then it is long enough and holds more than small letters, as no flag after it does.
const FLAG = /(?<![\w-])(--?[A-Za-z][\w.-]{0,80})((?:(?:[ \t]{0,20}[\\^]|[ \t]{1,20}`)[ \t]{0,20}\r?\n[ \t]{0,40}){1,3}|[ \t]{0,20}\\{3,40}(?:r\\{1,20})?n[ \t]{0,40}|[ \t]{0,20}\r?\n[ \t]{0,40}|[ \t]{1,20}[\\^][ \t]{1,40}|[ \t]{1,20}(?![\\^][ \t]|[\\`^]\r?\n))(?=[^\s-]|-[^\s-]\S{5})/g;
const QUOTED_LINE = /^(["'`])[^\n]{0,280}?\1[,;)\]}]{0,4}[ \t]{0,9}(?:\r?\n|$)/;
/** A bracket, the end of a block in a shell, a version, a task or an address, alone in a line below an option. */
const NO_BELOW = /^(?:[^A-Za-z0-9]+|done|fi|esac|else|then|end|exit|EOF|v?\d+(?:\.\d+)+\W?|[A-Z]{1,6}-\d{1,6}\W?|[a-z]{2,10}:\/\/[^\s@]*)$/;
/** Whether the line below an option is its value: one word or a text in quotes alone in the line, or a word made like a secret. No block of code. */
function isBelow(ahead) {
  if (ahead.startsWith("```")) return false;
  const word = /^\S+/.exec(ahead)[0];
  return isOpaque(word) || QUOTED_LINE.test(ahead) || (/^\S+[ \t]*(?:\r?\n|$)/.test(ahead) && !NO_BELOW.test(word));
}
function* flags(text, _ids, late = false) {
  newText();
  FLAG.lastIndex = 0;
  for (let m = FLAG.exec(text); m; m = FLAG.exec(text)) {
    const [all, name, gap] = m;
    const at = m.index + all.length;
    // Without a sign that the shell reads on, the next line is a value only when it looks like one.
    const below = gap.includes("\n") && !READS_ON.test(gap);
    if (below && !isBelow(text.slice(at, at + AHEAD))) continue;
    if (READS_ON.test(gap) !== late || ((below || late) && startsWithName(text, at))) continue;
    const user = !below && (name === "-u" || /^--(?:proxy-)?user$/.test(name));
    // curl -b "name=value" sends cookies.
    const cookies = name === "-b" && /^(["'])[^"'\n]{0,200}=/.test(text.slice(at, at + AHEAD));
    if (!user && !cookies && (!SECRET_NAME.test(name) || PLAIN_FLAG.test(name))) continue;
    if (text[at] === "-" && !/^-\S{0,60}[^\sa-z-]/.test(text.slice(at, at + 70))) continue;
    let span;
    if (user) {
      // curl -u name:password, not a container's -u 1000:1000.
      const pair = /^(["']?[^\s:"'/]{1,200}:)(?!\d+(?:\s|$))(?=[^\s/])/.exec(text.slice(at, at + AHEAD));
      span = pair && [at + pair[1].length, /["']/.test(pair[1][0]) ? restEnd(text, at + pair[1].length, pair[1][0]) : wordEnd(text, at + pair[1].length, false)];
    } else {
      span = valueAt(text, { name: "flag", start: m.index, quoteAfter: undefined, sign: below ? "\n" : "=", at });
      if (span && COUNT_NAME.test(name) && COUNT.test(text.slice(at, at + AHEAD))) span = null;
    }
    if (!span || span[1] <= span[0]) continue;
    for (const [from, to] of span[2] ?? [span]) yield [from, to, null];
    FLAG.lastIndex = span[1];
  }
}

/** Blanks, and the sign of a line that goes on. */
const GAP = "(?:\\s|[\\\\^`](?=\\s)|\\\\{3,40}(?:r\\\\{1,20})?n[ \\t]{0,40})";
const SECURE = `ConvertTo-SecureString${GAP}{1,60}(?:-(?:String|AsPlainText|Force)${GAP}{1,60}){0,3}`;
/** Commands and statements in which the password has no name of its own. */
const COMMAND = new RegExp(`\\b${SECURE}(?=["'])|\\bsshpass${GAP}{1,60}-p${GAP}{0,60}(?=\\S)|\\b(?:mysql|mariadb)[\\w-]{0,10}(?:\\.exe)?\\s(?:(?:[^\\n|;&]|(?<=[\\\\^\`][ \\t\\r]{0,9})\\n){0,200}?\\s)??-p(?=[^\\s-])|\\bIDENTIFIED\\s{1,9}(?:WITH\\s{1,9}\\S{1,40}\\s{1,9})?(?:BY|AS)\\s{1,9}(?:PASSWORD\\s{1,9})?(?=["'])`, "gi");
/** The value of $pw or -Password is what this command makes, and commands() hides the text in quotes. */
const SECURE_STRING = new RegExp(`^\\(?\\s?${SECURE}["']`, "i");
/** The Windows registry, and a table of environment variables. */
const REGISTRY = /(?<![\w.-])([\w.-]{1,80})[ \t]{1,40}REG_(?:EXPAND_|MULTI_)?SZ[ \t]{1,40}(?=\S)/g;
const TABLE_ROW = /^([ \t]{0,20}([A-Z][A-Z0-9_]{2,60})[ \t]{2,200})(\S+)[ \t\r]*$/gm;
function* commands(text) {
  newText();
  COMMAND.lastIndex = 0;
  for (let m = COMMAND.exec(text); m; m = COMMAND.exec(text)) {
    const at = m.index + m[0].length;
    // -P is a port.
    if (m[0].endsWith("-P")) continue;
    const quote = /["']/.test(text[at]) ? text[at] : "";
    const from = at + quote.length;
    let found = quote ? closing(text, from, quote) : wordEnd(text, from, false);
    if (found === -1) found = closingBelow(text, lineEnd(text, from), quote);
    const end = found === -1 ? lineEnd(text, from) : found;
    if (end === from || placeholder(text.slice(from, Math.min(end, from + AHEAD))) === end - from) continue;
    yield [from, end, null];
    COMMAND.lastIndex = end;
  }
}
const registry = (text) => (text.includes("REG_") ? found(text, REGISTRY, (m) => {
  const from = m.index + m[0].length;
  return isSecretName(m[1]) && [from, lineEnd(text, from), null];
}) : []);
const rows = (text) => found(text, TABLE_ROW, ([, lead, name, value], at) => (
  // One word in capitals can be a heading or a result, as in "PASS  name-of-a-test".
  isSecretName(name) && (name.includes("_") || isOpaque(value)) && !placeholder(value) && !state(value) && !/^(?:-+|\d{1,4})$/.test(value) && !(COUNT_NAME.test(name) && COUNT.test(value)) && [at + lead.length, at + lead.length + value.length, null]));

/** What a pattern finds: [from, to, kind] for each match that is a secret. */
function* found(text, re, spanOf) {
  newText();
  for (const m of text.matchAll(re)) {
    const span = spanOf(m, m.index);
    if (span) yield span;
  }
}

/** "the password is hunter2": a value with a digit, or in quotes. */
const SAID = /\b((token|secret|password|passwd|pwd|passphrase|api[_ -]?key|credential)s?\s{1,9}(?:is|was|are)\s{0,9}:?\s{1,9})((["'`])[^\n"'`]{1,200}\4|\S{3,})/gi;
/** "token 9f8e…", "password ab12cd34": no sign at all, so only a word that is made like a secret. */
const SPOKEN = /((?:token|secret|password|passwd|passphrase|key)(?: (?:for|of) [\w@.-]{1,40}:)?\s{1,9}["'`]?)([\w+/=~.!@#$%^&*-]{8,})/gi;
const said = (text) => found(text, SAID, ([all, lead, name, value, quote], at) => {
  const phrase = PHRASE_NAME.test(name);
  const from = at + lead.length;
  if (quote) return (phrase || isOpaque(value.slice(1, -1)) || /^(?=\D*\d)\S{3,}$/.test(value.slice(1, -1))) && [from + 1, at + all.length - 1, null];
  return /\d/.test(value) && !placeholder(value) && !isRedactionMark(value) && [from, at + all.length, null];
});
const spoken = (text) => found(text, SPOKEN, ([all, lead, value], at) => isOpaque(value) && (!/^key /i.test(lead) || /[\w-]/.test(text[at - 1] ?? "") || value.length >= 16) && [at + lead.length, at + all.length, null]);

const AUTH_WORD = /\b(Bearer|Basic)(\s{1,200}|%20)(["']?)([^\s"'`,;(){}[\]<>]{3,})/gi;
const AFTER_BEARER = /^(?:tokens?|auth\w*|credentials?|schemes?|headers?|values?|keys?|bonds?|shares?)$/i;
/** Eight characters behind one of the two words are hidden, whatever they are: "Basic authentication" too. */
function isCredential(scheme, value) {
  if (placeholder(value) || value === DOTS) return false;
  if (/^[\w.~+/=-]{8}/.test(value)) return true;
  const w = value.replace(/[.:!?]+$/, "");
  if (value.startsWith("$")) return isOpaque(w);
  return /^bearer$/i.test(scheme) ? !AFTER_BEARER.test(w) && /[\d_+/=~.-]|[a-z][A-Z]/.test(w) : w.length >= 8;
}
const credentials = (text) => found(text, AUTH_WORD, ([all, scheme, , , value], at) => isCredential(scheme, value) && [at + all.length - value.length, at + all.length, "authorization"]);

/** For each sign of ASCII, whether it is one of these. */
function signs(re) {
  return Array.from({ length: 128 }, (_, i) => re.test(String.fromCharCode(i)));
}
const DIGIT = signs(/\d/);
/** The runs of at least so many signs. One of each `least` signs tells whether a run can lie there. */
function* longRuns(text, inRun, least = 32) {
  for (let i = least - 1, done = 0; i < text.length; i += least) {
    if (!inRun[text.charCodeAt(i)]) continue;
    let from = i;
    while (from > done && inRun[text.charCodeAt(from - 1)]) from--;
    while (i < text.length && inRun[text.charCodeAt(i)]) i++;
    if (i - from >= least) yield { run: text.slice(from, i), at: from };
    done = i;
  }
}

// ---- shapes --------------------------------------------------------------------------------
/** `starts`: one of them is in every text that holds such a key. */
const shape = (id, starts, source) => ({ id, starts, re: new RegExp(`${TOKEN_START}(?:${source})`, "g") });
/** Keys that are known by how they begin. Short lengths, because a text may be cut inside one. */
const SHAPES = [
  // One part of a JWT is enough here, and a connector token is one part with the signs of base64.
  shape("token-jwt", ["eyJ"], "eyJ[\\w+/=-]{8,}(?:\\.[\\w-]+){0,2}"),
  shape("token-slack", ["xox", "xapp-"], "xox[a-z](?:\\.xox[a-z])?-[\\w-]{6,}|xapp-[\\w-]{10,}"),
  shape("token-aws", ["AKIA", "ASIA"], "A[KS]IA[0-9A-Z]{8,}"),
  shape("token-openai-anthropic", ["sk-"], "sk-[\\w*-]{8,}(?:\\.{3}[\\w*-]+)?"),
  shape("token-stripe", ["k_live_", "k_test_", "whsec_"], "(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{8,}"),
  shape("token-gitlab", ["glpat-", "gldt-", "glrt-", "glcbt-", "glptt-"], "gl(?:pat|dt|rt|cbt|ptt)-[\\w-]{10,}"),
  shape("token-npm", ["npm_"], "npm_[A-Za-z0-9]{20,}"),
  shape("token-google", ["AIza", "ya29."], "AIza[\\w-]{20,}|ya29\\.[\\w-]{16,}"),
  shape("token-other", ["hf_", "gsk_", "xai-", "pypi-", "dop_v1_", "shp", "SG.", "AGE-SECRET-KEY-", "hvs.", "figd_", "sq0"], "hf_[A-Za-z0-9]{20,}|gsk_[A-Za-z0-9]{20,}|xai-[A-Za-z0-9]{20,}|pypi-[\\w-]{20,}|dop_v1_[0-9a-f]{16,}|shp[a-z]{2}_[0-9a-fA-F]{16,}|SG\\.[\\w-]{16,}(?:\\.[\\w-]+)?|AGE-SECRET-KEY-[0-9A-Z]{16,}|hvs\\.[\\w-]{16,}|figd_[\\w-]{16,}|sq0[a-z]{3}-[\\w-]{16,}"),
  // Its number has eight digits or more.
  { id: "token-telegram", re: /(?<!\d)\d{8,10}:[\w-]{30,}/g },
];

const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----|$)/g;
// scheme://user:password@host, in JSON also with "\/" for a slash, and with an "@", a "?" or a "/" in the password. A port is no password.
const USERINFO = /\b([a-z][a-z0-9+.-]{0,20}:(?:\/\/|\\{1,8}\/\\{1,8}\/(?![()[])))(?:([^\s/]{1,500})|[^\s/:@]{1,200}:(?!\d{1,5}[/?#])[^\s@"'<>]{1,300})@/gi;
const addresses = (text) => (text.includes("@") && text.includes(":") ? found(text, USERINFO, ([all, scheme, user], at) => !(user && /^[a-z][a-z_-]{0,20}$/.test(user)) && [at + scheme.length, at + all.length - 1, "url-userinfo"]) : []);

// ---- long runs -----------------------------------------------------------------------------
const RUN = signs(/[A-Za-z0-9+/=_]/);
const HYPHENATED = signs(/[\w-]/);
/** What says that a full id is one of a commit: a word of Git, a part of a link, an action with its version, a command. */
const GIT_WORD = /(?<![?&][\w-]{0,40})(?:sha1?|\b(?:commits?|head|base|parent|merge[ds]?|rev|revision|tree|blob|stage|main|branch|pr:? #?\d{1,6}|cherry-pick(?:ed)?|revert(?:s|ed)?))[\s"'`:=@(#~.-]{0,6}$/i;
const GIT_LINK = /(?<![\w?&=-])(?:commits?|tree|blob|compare)\/(?:[\w.-]{1,60}\.{2,3})?$/i;
const GIT_ACTION = /(?<![:/\w.-])[\w.-]{1,40}(?:\/[\w.-]{1,60}){1,4}@$/;
const GIT_COMMAND = /\bgit(?:[ \t]+-\S{1,60}(?:[ \t]+[^\s-]\S{0,60})?){0,3}[ \t]+(?:reset|checkout|switch|restore|show|log|diff|merge|rebase|cherry-pick|revert|branch|tag|cat-file|merge-base|rev-parse|rev-list|update-ref|archive|worktree)(?:[ \t]+[\w./~^=-]{1,60}){0,5}[ \t]+$/;
const COMMIT = /(^|[/=_])([0-9a-f]{40})(?=$|\/)/;
/** Where a text is a log of work: "the head is at <commit>", and the id of a thread. */
const AT = /\bat\s{1,3}["'`(]{0,2}$/i;
const THREAD = /(?:\bthreads?(?:[ _-]?ids?)?|\bmcp:[\w:-]{1,60})["'`:=\s(]{0,6}$/i;

function* runs(text, ids) {
  for (const { run, at } of longRuns(text, RUN)) {
    if (!/[0-9]/.test(run) || !/[A-Za-z]/.test(run)) continue;
    if (/[/_=]/.test(run) && !run.includes("+") && isWords(run)) continue;
    const lead = text.slice(Math.max(0, at - 120), at);
    if (ids && /^[0-9a-f]{64}$/.test(run) && THREAD.test(lead)) continue;
    const commit = COMMIT.exec(run);
    if (commit) {
      const from = commit.index + commit[1].length;
      const before = lead + run.slice(0, from);
      const isCommit = [GIT_WORD, GIT_LINK, GIT_ACTION, GIT_COMMAND].some((re) => re.test(before)) || (ids && AT.test(before)) || /^\s{1,4}refs\//.test(text.slice(at + run.length, at + run.length + 12));
      if (isCommit && isWords(run.slice(0, from) + run.slice(from + 40))) continue;
    }
    yield [at, at + run.length, "token"];
  }
}
// A base64url token has hyphens in it. A slug and a UUID have them too, but not small and capital letters and digits mixed.
function* hyphenated(text) {
  for (const { run, at } of longRuns(text, HYPHENATED)) {
    if (!run.includes("-") || !/[a-z]/.test(run) || !/[A-Z]/.test(run) || !/\d/.test(run)) continue;
    const odd = run.split(/[-_]+/).filter((part) => !isWords(part)).join("");
    if (odd.length >= 20 && /[a-z]/.test(odd) && /[A-Z]/.test(odd)) yield [at, at + run.length, "token"];
  }
}

// ---- all of it -----------------------------------------------------------------------------
/**
 * Colour codes of a terminal, also written out (\u001b[32m) or with the escape character already gone ([32m). They can
 * stand between a name and its value. One between two letters stays: without it a token would lose its beginning.
 */
const COLOURS = /(?:(?:\x1b|\\(?:u001b|x1b|033|e))\[[\d;]{0,60}[A-Za-z]|\[\d{1,3}(?:;\d{1,3}){0,20}m(?!\])){1,20}/gi;
/** Compatibility forms (a full-width colon) and invisible characters can split a name or a value, and a printed quote is a quote. An ellipsis stays one. */
const plainForm = (s) => s.normalize("NFKC").replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "").replace(/[“”„‟«»]/g, '"');
const ODD = new RegExp(`(${COLOURS.source})|[^\\x00-\\x7f…]{1,10000}`, "gi");

/**
 * The text as the patterns read it, and where each of its characters stands in the original. A stretch is [its place
 * here, its place in the original, how many characters, how long each is here, how long each is in the original].
 */
function readable(original) {
  const stretches = [];
  if (!/[^\x00-\x7f]|\[\d{0,3}[;mK]/i.test(original)) return { text: original, stretches };
  let text = "";
  let kept = 0;
  const add = (piece, count, here, there) => {
    const last = stretches.at(-1);
    if (last && last[3] === here && last[4] === there && last[0] + last[2] * here === text.length && last[1] + last[2] * there === kept) last[2] += count;
    else stretches.push([text.length, kept, count, here, there]);
    text += piece;
    kept += count * there;
  };
  const same = (to) => to > kept && add(original.slice(kept, to), to - kept, 1, 1);
  for (const m of original.matchAll(ODD)) {
    const [chunk, colours] = m;
    if (colours) {
      if (/\w/.test(original[m.index - 1] ?? "") && /\w/.test(original[m.index + chunk.length] ?? "")) continue;
      same(m.index);
      kept += chunk.length;
    } else if (plainForm(chunk) !== chunk) {
      same(m.index);
      for (const [piece] of chunk.matchAll(/[\s\S]\p{M}*/gu)) {
        const form = plainForm(piece);
        if (form) add(form, 1, form.length, piece.length);
        else kept += piece.length;
      }
    }
  }
  same(original.length);
  return { text: text.replace(/[‘‚]([^‘’‚\n]{1,300})[’‘]/g, "'$1'"), stretches };
}

/** The places of the marks in the original text. Only they change: all else stays as it was written. */
function inOriginal(original, { stretches }, marks) {
  let out = "";
  let kept = 0;
  let i = 0;
  const place = (at, past) => {
    if (!stretches.length) return at + past;
    while (stretches[i][0] + stretches[i][2] * stretches[i][3] <= at) i++;
    const [here, there, , long, was] = stretches[i];
    return there + (Math.floor((at - here) / long) + past) * was;
  };
  for (const { from, to, label } of marks) {
    const start = Math.max(kept, place(from, 0));
    out += original.slice(kept, start) + label;
    kept = place(to - 1, 1);
  }
  return out + original.slice(kept);
}

/** A text and the marks in it: { start, end } is a mark's place in the text now, { from, to } what it hides of the text at first. */
class Hidden {
  constructor(text, mark) {
    this.text = text;
    this.mark = mark;
    this.marks = [];
  }
  /** Puts a mark in the place of each span [from, to, kind]. The spans are in order. One that touches a mark takes it in. */
  hide(spans) {
    const { text, marks: old } = this;
    const marks = [];
    let out = "";
    let kept = 0;
    let i = 0;
    let shift = 0; // from a place in the text now to its place in the text at first
    const passed = (to) => {
      for (; i < old.length && old[i].end <= to; i++) {
        const move = out.length - kept;
        shift = old[i].to - old[i].end;
        marks.push({ ...old[i], start: old[i].start + move, end: old[i].end + move });
      }
    };
    for (const [first, last, kind] of spans) {
      let start = Math.max(first, kept);
      let end = last;
      if (end <= start) continue;
      passed(start);
      let from = start + shift;
      if (old[i]?.start < start) ({ start, from } = old[i]);
      for (; i < old.length && old[i].start < end; i++) {
        shift = old[i].to - old[i].end;
        end = Math.max(end, old[i].end);
      }
      const label = this.mark(kind);
      out += text.slice(kept, start);
      marks.push({ start: out.length, end: out.length + label.length, from, to: end + shift, label });
      out += label;
      kept = end;
    }
    if (!kept) return this;
    passed(text.length);
    this.text = out + text.slice(kept);
    this.marks = marks;
    return this;
  }
}

const LONG = 100_000;
const IN_RUN = signs(/[\w+/=.-]/);
/** A run without a blank or another sign that no one can read is hidden whole. A pattern would fail on a run of millions. */
function* huge(text) {
  if (text.length < LONG) return;
  let from = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i < text.length && IN_RUN[text.charCodeAt(i)]) continue;
    if (i - from >= LONG) yield [from, i, "token"];
    from = i + 1;
  }
}
const privateKeys = (text) => found(text, PRIVATE_KEY, ([all], at) => [at, at + all.length, "private-key"]);
const isThere = ({ starts }, text) => (starts ? starts.some((s) => text.includes(s)) : !longRuns(text, DIGIT, 8).next().done);
const shapes = (text) => tokenSpans(text, { also: SHAPES.filter((s) => isThere(s, text)) }).map(({ id, start, end }) => [start, end, id]);

const namedLate = (text) => named(text, false, false, true);
const flagsLate = (text) => flags(text, false, true);
const PASSES = [huge, privateKeys, addresses, lists, named, flags, commands, flagsLate, namedLate, registry, rows, credentials, said, spoken, shapes, hyphenated, runs];

/**
 * The text with every secret replaced by mark(id), and all else as it was written. One that is too much for the patterns
 * is hidden whole. With { ids: true }, for a log of work, a commit id behind "at" and the id of a thread stay readable.
 */
export function maskSecrets(text, mark = () => DOTS, { ids = false } = {}) {
  const original = String(text ?? "");
  try {
    const read = readable(original);
    const hidden = new Hidden(read.text, mark);
    for (const pass of PASSES) hidden.hide(pass(hidden.text, ids));
    return hidden.marks.length ? inOriginal(original, read, hidden.marks) : original;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return mark(null);
  } finally {
    newText();
  }
}
