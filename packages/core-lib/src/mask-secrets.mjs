// The one masker: takes secrets out of a text that a page, a report or a kept file shows. The dashboard
// (lib/mask-secrets.mjs), outcomes.mjs, @dodd/lessons secrets.mjs, and in ops/scripts lib/service-supervisor.mjs,
// lib/log-mask.mjs and council-queue-reporter.mjs use it, each with its own mark. Hooks load it without an install, so it imports only token-shapes.mjs.
//
//   maskSecrets(text)                          "•••" for each secret
//   maskSecrets(text, (id) => `[${id}]`)       a mark of your own; id is null for a value found by its name
//
// In order: private key blocks, sign-in data in an address, values behind a name that says they are secret,
// values said in a sentence or given to a command, known shapes (a GitHub token, a JWT, sk-…), and long runs
// of letters and digits. When it is unsure, it masks. What it hides without need: the rest of a line behind
// "password:", "secret:", "Authorization:" or "Cookie:", a long hash, and a full commit id with no word of
// Git before it. fixtures/secret-texts.mjs holds examples of both, what goes and what stays.
//
// The cost grows with the text and not faster: every repeat in a pattern is bounded or runs once to where the
// search goes on, and what is looked at without being taken is at most AHEAD characters.

import { isRedactionMark, replaceTokens, TOKEN_START } from "./token-shapes.mjs";

const DOTS = "•••";
const AHEAD = 300;

// ---- names -------------------------------------------------------------------------------
/** A name that says its value is secret. Not: tokenizer, secretary, author, authentic. */
const SECRET_NAME = /token(?!i[sz])|secret(?!ar)|passw(?!ordless)|passphrase|pwd|cookie(?!cutter)|(?:api|access|private|signing|encryption|master|client|ssh|licen[cs]e|recovery|deploy|account)[_-]?key|auth(?!or(?!i[sz])|entic(?!at))|bearer|credential|passcode|[_-]pass$|^-{0,2}pass$|^(?:pw|pin|otp)$|[_-](?:pw|otp)$/i;
const ENV_KEY = /[A-Z0-9]_KEY$/;
/** "API key", "private key": the word before says it. */
const KEY_WORD = /^(?:keys?|phrase)$/i;
const BEFORE_KEY = /(?:^|[^A-Za-z])(?:api|access|secret|private|signing|encryption|auth|ssh|licen[cs]e|recovery|master|client|pass) $/i;
/** secrets.mjs:33 is a place in a file, not a name and its value. */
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
const COUNT_NAME = /tokens|cookies$|token[_-]?(?:count|limit|usage|budget|total|max|min)/i;
/** A flag that names a file, a number or a switch, not the secret. */
const PLAIN_FLAG = /^-+(?:no|with|without|skip|require)-|[_-](?:stdin|file|path|dir|name|id|url|type|env|ttl|count|limit)$/i;

// ---- values ------------------------------------------------------------------------------
const COUNT = /^[~≈]?\d[\d.,_]*(?:[kKmM%]|ms|s)?(?=[\s,;)}\]|/]|$)/;
/** What a type, a check or a form says where the value would stand. */
const NOT_A_VALUE = /^(?:string|number|boolean|unknown|any|null|undefined|none|true|false|yes|no|required|optional|missing|empty|unset|invalid|expired|read|write)(?=["'`]?(?:\s*(?:[;,)|}\]>=?.]|\[\]|\r?\n)|\s*$))/i;
/** A name in the place of a value: <token>, $TOKEN, ${TOKEN}, %TOKEN%, {{token}}, process.env.TOKEN, a mark. */
const PLACEHOLDER = /^(?:<[A-Za-z][A-Za-z .…_-]{0,60}>|\$\{[^}\s]{1,80}\}|\$\{\{[^}]{1,80}\}\}|\$(?:env:)?[A-Z][A-Z0-9_]{2,60}|%[A-Z][A-Z0-9_]{2,60}%|\{\{[^}]{1,80}\}\}|process\.env\.[A-Z0-9_]{1,60}|•••|\.{3}|…)(?=[\s"'`,;:.)}\]|&\\]|$)/;
const SENTENCE = /^[A-Za-z][a-z']{0,19}[ \t]+[A-Za-z][A-Za-z'-]{0,19}[ \t]+[A-Za-z][A-Za-z'-]{0,19}(?=[\s.,;:!?)]|$)/;
const SCHEME = /^(?:Bearer|Basic|Token|Digest|ApiKey|Negotiate)[ \t]+(?=[^\s,;)}\]]{3})/i;
/** [STORE_USER, STORE_KEY]: names of variables, not their values. */
const NAME_LIST = /^\[ {0,9}[A-Z]{1,40}_[A-Z_]{1,40}(?:, {0,9}[A-Z]{1,40}_[A-Z_]{1,40}){0,20} {0,9}\]/;
const FOLDER = /^(?:[/~]|[A-Za-z]:[\\/])/;
const TASK_ID = /^[A-Z]{1,6}-\d{1,6}\W{0,3}$/;

const Q = "\\\\{0,8}[\"'`]"; // a quote, also escaped, in JSON inside JSON
const OPENS = new RegExp(`\\\\{0,8}["'\`]`, "y");
const B = "\\s{0,40}";
/**
 * A name and the sign after it: "=", ":", "=>", a comparison, an encoded "=", the end of an XML tag, or, behind
 * a closing quote, a comma. In a list of names and values the word "value" stands between them. YAML's block
 * sign ("|") may follow, and Markdown's stars may stand around it. An arrow and the line of a table count only
 * for a value that is made like a secret.
 */
const NAMED = new RegExp(
  `(?<![\\w.-])([\\w.-]+)(?:(${Q})[\\])]{0,2})?((?:\\?|\\*{1,3}|\\\\{1,8}|${B})(?:[-=]>|→|:=|[!=]?={1,2}|:|\\|)(?:\\*{1,3}(?=\\s))?${B}(?:[|>][+-]?[ \\t]{0,9}\\r?\\n${B})?|%3[AD]|>|[\\s,]{1,40}(?:${Q})?value(?:${Q})?${B}[:=]${B}|${B},${B}(?=${Q}))`,
  "gi",
);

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
  const w = word.replace(/[.,;:!?)\]}"'`]+$/, "");
  if (/\s/.test(w) || !/\d/.test(w) || !/[A-Za-z]/.test(w) || TASK_ID.test(w) || /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(w)) return false;
  return !w.split(/[-/_.:\\]+/).every((part) => part.length <= 2 || /^(?:[A-Za-z]*\d{0,4}|\d+[a-z]?)$/.test(part));
}

const isBlank = (c) => c === undefined || /\s/.test(c);

/** Where a value in quotes ends (the place of its closing quote), or -1. The quote closes with as many backslashes as it opened with. */
function closing(text, from, quote) {
  const sign = quote.at(-1);
  const depth = quote.length - 1;
  for (let i = from; i < text.length; i++) {
    if (text[i] === "\n") return -1;
    if (text[i] !== sign) continue;
    let slashes = 0;
    while (i - slashes - 1 >= from && text[i - slashes - 1] === "\\") slashes++;
    const closes = depth ? slashes === depth : slashes % 2 === 0;
    // The apostrophe in 'it's here' closes nothing.
    if (closes && !(sign === "'" && /\w/.test(text[i + 1] ?? ""))) return i - (depth ? slashes : 0);
  }
  return -1;
}

const lineEnd = (text, from) => {
  const end = text.indexOf("\n", from);
  const stop = end === -1 ? text.length : end;
  return text[stop - 1] === "\r" && stop > from ? stop - 1 : stop;
};

/** Where the rest of a line ends: at the quote that opened before the name, at the end of a JSON string, or with the line. */
function restEnd(text, from, quoteBefore) {
  if (quoteBefore) {
    const end = closing(text, from, quoteBefore);
    if (end !== -1) return end;
  }
  const stop = lineEnd(text, from);
  if (quoteBefore) return stop;
  // Quotes come in pairs. One without a partner closes a string that began before the name.
  let open = false;
  for (let i = text.indexOf('"', from); i !== -1 && i < stop; i = text.indexOf('"', i + 1)) {
    if (text[i - 1] === "\\") continue;
    if (!open && /^"\s{0,40}[,}\]]/.test(text.slice(i, i + 42))) return i;
    open = !open;
  }
  return stop;
}

/** Where a value without quotes ends: at a blank, or at a quote, comma or semicolon that something other than a value follows. */
function wordEnd(text, from, inQuery) {
  let i = from;
  for (; i < text.length && !isBlank(text[i]); i++) {
    const c = text[i];
    if (inQuery && (c === "&" || c === "#")) break;
    if ((c === "," || c === ";") && (isBlank(text[i + 1]) || /["'`]/.test(text[i + 1]))) break;
    if (/["'`]/.test(c) && (isBlank(text[i + 1]) || /[,;:.)}\]|&<>]/.test(text[i + 1]))) break;
  }
  while (i > from && text[i - 1] === "\\" && /["'`]/.test(text[i] ?? "")) i--;
  return i;
}

/** What is hidden behind a name: [start, end], or null when nothing there is a secret. */
function valueAt(text, { name, start, quoteAfter, sign, at }) {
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
  if (/^pass$/i.test(name) && !(quote ? /^(?::\s*|\s*=\s*)$/.test(sign) : sign === "=" && !COUNT.test(ahead))) return null;
  if (quote) {
    let from = at + quote.length;
    const triple = quote.repeat(3);
    if (ahead.startsWith(triple)) {
      from = at + triple.length;
      const end = text.slice(from, from + 5000).indexOf(triple);
      return [from, end === -1 ? lineEnd(text, from) : from + end];
    }
    const found = closing(text, from, quote);
    let end = found === -1 ? lineEnd(text, from) : found;
    const inside = text.slice(from, Math.min(end, from + AHEAD));
    const goesOn = found !== -1 && /[\w$@#%+=/~^*!"'-]/.test(text[end + quote.length] ?? "");
    if ((end === from && !goesOn) || (end > from && inside.match(PLACEHOLDER)?.[0].length === end - from) || NOT_A_VALUE.test(inside) || (end - from < AHEAD && isRedactionMark(inside))) return null;
    // set("Cookie", "…"), append("password", "…") and ["--password", "…"] give a value; in a list of names the next one is no value.
    if (comma && !header && !name.startsWith("-") && !isOpaque(inside) && !(PHRASE_NAME.test(name) && !/^\w*(?:token|secret|passw|key)\w*$/i.test(inside) && /\(\\*["'`]$/.test(text.slice(Math.max(0, start - 10), start)))) return null;
    if (sign.trim() === "|" && !isOpaque(inside)) return null;
    // "ab"cd is one word to a shell.
    if (goesOn) end = wordEnd(text, end + quote.length, false);
    return [from, end];
  }

  if (/^(?:[!=]?==?=?|[-=]>|→|\|)$/.test(sign.trim()) && sign.trim() !== "=" && !(quoteAfter && sign.includes("=>"))) {
    // A comparison, an arrow in code or a cell of a table: a name follows, unless it is made like a token.
    // Without blanks around it, "==" can be the sign and a value that begins with "=", unless a version follows.
    const end = wordEnd(text, at, false);
    const tight = (sign === "==" || (sign === "===" && name.startsWith("--"))) && !/^\d+(?:\.\d+)+/.test(ahead);
    return (tight && end > at) || (end - at >= 8 && isOpaque(text.slice(at, Math.min(end, at + AHEAD)))) ? [at, end] : null;
  }
  if (/^pin$/i.test(name) && !/^\d{4,}/.test(ahead)) return null;
  const scheme = SCHEME.exec(ahead)?.[0].length ?? 0;
  if (PLACEHOLDER.test(ahead.slice(scheme)) || NOT_A_VALUE.test(ahead) || /^\{\s|^\{["'`]|^\{$|^(?:\(\)|=>?|[<(])(?=\s|$)/.test(ahead)) return null;
  if (COUNT_NAME.test(name) && COUNT.test(ahead)) return null;
  if (/^(?:OLD)?PWD$/.test(name) && FOLDER.test(ahead)) return null;
  // A bracket behind a bare name is code: tokenWords = (n) => …
  if (!quoteAfter && /^\s+=\s/.test(sign) && /^\((?:\w{1,30}[:,)]|\))/.test(ahead)) return null;

  if (/\n/.test(sign)) {
    if (/[|>]/.test(sign)) return [at, lineEnd(text, at)];
    // The value stands on the next line only when it is alone there, or made like a token.
    const word = /^\S+/.exec(ahead)?.[0] ?? "";
    const alone = word.length === ahead.length || /^\S+[ \t]*(?:\r?\n|$)/.test(ahead);
    if (/[:({[]$/.test(word) || /^(?:[-#*+]|```)/.test(word) || !(alone || isOpaque(word))) return null;
    return [at, wordEnd(text, at, false)];
  }
  if (ahead[0] === "[") {
    // Nothing, objects with names of their own, or a list of the names of variables.
    if (/^\[\s*(?:\]|\{|$)/.test(ahead) || NAME_LIST.test(ahead)) return null;
    const word = text.slice(at, wordEnd(text, at, false));
    if (word.length < AHEAD && isRedactionMark(word)) return null;
    const stop = lineEnd(text, at);
    const end = text.slice(at, stop).search(/\](?:[\s,;}\])]|$)/);
    return [at + 1, end === -1 ? stop : at + end];
  }

  const lead = text[start - 1];
  const inQuery = lead === "?" || lead === "&" || sign.startsWith("%");
  if (!inQuery) {
    const quoteBefore = !quoteAfter && /["'`]/.test(lead ?? "") ? /\\*.$/.exec(text.slice(Math.max(0, start - 9), start))[0] : null;
    if (cookie ? /=/.test(ahead.split("\n", 1)[0]) || !(BARE_NAME.test(name) && SENTENCE.test(ahead)) : header) return [at, restEnd(text, at, quoteBefore)];
    if (cookie) return null;
    // Words can only stand behind "password=" when the first one is a word: password=ab12 is over at the blank.
    if (PHRASE_NAME.test(name) && (sign !== "=" || (!SHELL_NAME.test(name) && /^[A-Za-z]+\s/.test(ahead)))) {
      const end = restEnd(text, at, quoteBefore);
      const more = sign.includes(":") ? null : GOES_ON.exec(text.slice(at, Math.min(end, at + AHEAD)));
      return [at, more ? at + more.index : end];
    }
    if (sign.includes(":") && BARE_NAME.test(name) && !scheme && SENTENCE.test(ahead)) return null;
  }
  const from = at + scheme;
  const end = wordEnd(text, from, inQuery);
  if (end === from || (end - from < AHEAD && isRedactionMark(text.slice(from, end)))) return null;
  return [from, end];
}

function maskNamed(text, mark) {
  let out = "";
  let kept = 0;
  NAMED.lastIndex = 0;
  for (let m = NAMED.exec(text); m; m = NAMED.exec(text)) {
    const [all, name, quoteAfter, sign] = m;
    const secret = SECRET_NAME.test(name) || ENV_KEY.test(name) || (KEY_WORD.test(name) && BEFORE_KEY.test(text.slice(Math.max(0, m.index - 16), m.index)));
    if (!secret || (FILE_NAME.test(name) && sign.includes(":"))) continue;
    if (sign === ">" && text[m.index - 1] !== "<") continue;
    const span = valueAt(text, { name, start: m.index, quoteAfter, sign, at: m.index + all.length });
    if (!span || span[1] <= span[0]) continue;
    out += text.slice(kept, span[0]) + mark(null);
    kept = span[1];
    NAMED.lastIndex = Math.max(kept, m.index + all.length);
  }
  return out + text.slice(kept);
}

// ---- values without a sign -----------------------------------------------------------------
// A value may begin with "-" itself: then it is long enough and holds more than small letters, as no flag after it does.
const FLAG = /(?<![\w-])(--?[A-Za-z][\w.-]*)([ \t]{1,20})(?=[^\s-]|-[^\s-]\S{5})/g;
function maskFlags(text, mark) {
  let out = "";
  let kept = 0;
  FLAG.lastIndex = 0;
  for (let m = FLAG.exec(text); m; m = FLAG.exec(text)) {
    const [all, name] = m;
    const at = m.index + all.length;
    const user = name === "-u" || /^--(?:proxy-)?user$/.test(name);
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
      span = valueAt(text, { name: "flag", start: m.index, quoteAfter: undefined, sign: "=", at });
      if (span && COUNT_NAME.test(name) && COUNT.test(text.slice(at, at + AHEAD))) span = null;
    }
    if (!span || span[1] <= span[0]) continue;
    out += text.slice(kept, span[0]) + mark(null);
    kept = span[1];
    FLAG.lastIndex = kept;
  }
  return out + text.slice(kept);
}

/** "the password is hunter2": a value with a digit, or in quotes. */
const SAID = /\b((token|secret|password|passwd|pwd|passphrase|api[_ -]?key|credential)s?\s{1,9}(?:is|was|are)\s{0,9}:?\s{1,9})((["'`])[^\n"'`]{1,200}\4|\S{3,})/gi;
/** "token 9f8e…", "password ab12cd34": no sign at all, so only a word that is made like a secret. */
const SPOKEN = /(?<![\w-])([\w-]{0,40}(?:token|secret|password|passwd|passphrase|key)(?: (?:for|of) [\w@.-]{1,40}:)?\s{1,9}["'`]?)([\w+/=~.!@#$%^&*-]{8,})/gi;
function maskSaid(text, mark) {
  return text
    .replace(SAID, (all, lead, name, value, quote) => {
      const phrase = PHRASE_NAME.test(name);
      if (quote) return phrase ? `${lead}${quote}${mark(null)}${quote}` : isOpaque(value.slice(1, -1)) ? `${lead}${quote}${mark(null)}${quote}` : all;
      if (!/\d/.test(value) || PLACEHOLDER.test(value) || isRedactionMark(value) || (!phrase && TASK_ID.test(value))) return all;
      return `${lead}${mark(null)}`;
    })
    .replace(SPOKEN, (all, lead, value) => (isOpaque(value) && (!/^keys? /i.test(lead) || value.length >= 16) ? `${lead}${mark(null)}` : all));
}

const AUTH_WORD = /\b(Bearer|Basic)(\s{1,20}|%20)(["']?)([^\s"'`,;(){}[\]<>]{3,})/gi;
const AFTER_BEARER = /^(?:tokens?|auth\w*|credentials?|schemes?|headers?|values?|keys?|bonds?|shares?)$/i;
function isCredential(scheme, value) {
  if (PLACEHOLDER.test(value) || value.startsWith("$") || value === DOTS) return false;
  const w = value.replace(/[.:!?]+$/, "");
  if (/^bearer$/i.test(scheme)) return !AFTER_BEARER.test(w) && (w.length >= 8 || /[\d_+/=~.-]|[a-z][A-Z]/.test(w));
  if (w.length < 8 || !/^[\w.~+/=-]+$/.test(w)) return false;
  return (/[\d=]/.test(w) && !isWords(w)) || /=$/.test(w) || (w.length % 4 === 0 && /[a-z][A-Z]/.test(w));
}
const maskCredentials = (text, mark) => text.replace(AUTH_WORD, (all, scheme, gap, quote, value) => (isCredential(scheme, value) ? `${scheme}${gap}${quote}${mark("authorization")}` : all));

// ---- shapes --------------------------------------------------------------------------------
const shape = (id, source) => ({ id, re: new RegExp(`${TOKEN_START}(?:${source})`, "g") });
/** Keys that are known by how they begin. Short lengths, because a text may be cut inside one. */
const SHAPES = [
  // One part of a JWT is enough here, and a connector token is one part with the signs of base64.
  shape("token-jwt", "eyJ[\\w+/=-]{8,}(?:\\.[\\w-]+){0,2}"),
  shape("token-slack", "xox[a-z](?:\\.xox[a-z])?-[\\w-]{6,}|xapp-[\\w-]{10,}"),
  shape("token-aws", "A[KS]IA[0-9A-Z]{8,}"),
  shape("token-openai-anthropic", "sk-[\\w*-]{8,}(?:\\.{3}[\\w*-]+)?"),
  shape("token-stripe", "(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{8,}"),
  shape("token-gitlab", "gl(?:pat|dt|rt|cbt|ptt)-[\\w-]{10,}"),
  shape("token-npm", "npm_[A-Za-z0-9]{20,}"),
  shape("token-google", "AIza[\\w-]{20,}|ya29\\.[\\w-]{16,}"),
  shape("token-other", "hf_[A-Za-z0-9]{20,}|gsk_[A-Za-z0-9]{20,}|xai-[A-Za-z0-9]{20,}|pypi-[\\w-]{20,}|dop_v1_[0-9a-f]{16,}|shp[a-z]{2}_[0-9a-fA-F]{16,}|SG\\.[\\w-]{16,}(?:\\.[\\w-]+)?|AGE-SECRET-KEY-[0-9A-Z]{16,}"),
  { id: "token-telegram", re: /(?<!\d)\d{8,10}:[\w-]{30,}/g },
];

const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----|$)/g;
// scheme://user:password@host, also with an "@", a "?" or a "/" in the password. A port is no password.
const USERINFO = /\b([a-z][a-z0-9+.-]{0,20}:\/\/)(?:([^\s/]{1,500})|[^\s/:@]{1,200}:(?!\d{1,5}[/?#])[^\s@"'<>]{1,300})@/gi;
const maskAddresses = (text, mark) => text.replace(USERINFO, (all, scheme, user) => (user && /^[a-z][a-z_-]{0,20}$/.test(user) ? all : `${scheme}${mark("url-userinfo")}@`));

// ---- long runs -----------------------------------------------------------------------------
const RUN = /[A-Za-z0-9+/=_]{32,}/g;
const HYPHENATED = /[\w-]{32,}/g;
/** A word of Git right before a full commit id. "actions/checkout@<id>" counts too. */
const GIT_BEFORE = /(?:sha1?|\b(?:commits?|head|base|parent|merge[ds]?|rev|revision|tree|blob|stage|main|branch|pr:? #?\d{1,6}|cherry-pick(?:ed)?|revert(?:s|ed)?|checkout|reset)|\/[\w.-]{1,60}@)[\s"'`:=@(/#~.-]{0,6}$/i;
const COMMIT = /(^|[/=_])([0-9a-f]{40})(?=$|\/)/;

function maskRuns(text, mark) {
  return text
    // A base64url token has hyphens in it. A slug and a UUID have them too, but not small and capital letters and digits mixed.
    .replace(HYPHENATED, (run) => {
      if (!run.includes("-") || !/[a-z]/.test(run) || !/[A-Z]/.test(run) || !/\d/.test(run)) return run;
      const odd = run.split(/[-_]+/).filter((part) => !isWords(part)).join("");
      return odd.length >= 20 && /[a-z]/.test(odd) && /[A-Z]/.test(odd) ? mark("token") : run;
    })
    .replace(RUN, (run, at, all) => {
      if (!/[0-9]/.test(run) || !/[A-Za-z]/.test(run)) return run;
      if (/[/_=]/.test(run) && !run.includes("+") && isWords(run)) return run;
      const commit = COMMIT.exec(run);
      if (commit) {
        const from = commit.index + commit[1].length;
        const rest = run.slice(0, from) + run.slice(from + 40);
        const said = GIT_BEFORE.test(all.slice(Math.max(0, at - 80), at) + run.slice(0, from)) || /^\s{1,4}refs\//.test(all.slice(at + run.length, at + run.length + 12));
        if (said && isWords(rest)) return run;
      }
      return mark("token");
    });
}

// ---- all of it -----------------------------------------------------------------------------
/** Compatibility forms (a full-width colon) and invisible characters can split a name or a value. An ellipsis stays one. */
const fold = (text) => (/[^\x00-\x7f]/.test(text) ? text.replace(/[^\x00-\x7f…]+/g, (s) => s.normalize("NFKC").replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "")) : text);

function maskAll(text, mark) {
  let s = text.replace(PRIVATE_KEY, () => mark("private-key"));
  s = maskAddresses(s, mark);
  s = maskNamed(s, mark);
  s = maskFlags(s, mark);
  s = maskCredentials(s, mark);
  s = maskSaid(s, mark);
  s = replaceTokens(s, mark, { also: SHAPES });
  return maskRuns(s, mark);
}

/** The text with every secret replaced by mark(id). A text with nothing to hide comes back as it is, byte for byte. */
export function maskSecrets(text, mark = () => DOTS) {
  const original = String(text ?? "");
  const folded = fold(original);
  const masked = maskAll(folded, mark);
  return masked === folded ? original : masked;
}
