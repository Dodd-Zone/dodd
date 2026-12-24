// The maskers that the pages, the lessons and the outcomes had before mask-secrets.mjs, kept as a reference, and a table
// of made-up texts. Whatever a former masker hid is hidden by the new one, except for the reasons in LEFT_READABLE:
// token-shapes.selftest.mjs and the lessons' linear-text.selftest.mjs check it with lostSecrets(). The copies are shorter
// than the maskers were, and in a few places slightly weaker: they show what must stay hidden, not every detail of before.
import { isRedactionMark, replaceTokens, TOKEN_RULES } from "../token-shapes.mjs";

const HIDDEN = "•••";

// ---- the pages
const PAGE_KV = /(?<![\w.-])(?=[\w.-]*(?:token|secret|passw(?:or)?d|pwd|cookie|api[_-]?key|private[_-]?key|auth|bearer|credential))([\w.-]+)(\s*[=:]\s*)(["']?)([^\s"',;&]{6,})/gi;
const PAGE_JWT = [{ id: "token-jwt", re: /\beyJ[\w-]{8,}(?:\.[\w-]+){0,2}/g }];
export function formerPageMask(text) {
  const named = text.replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, `$1 ${HIDDEN}`).replace(PAGE_KV, `$1$2$3${HIDDEN}`);
  return replaceTokens(named, () => HIDDEN, { also: PAGE_JWT }).replace(/[A-Za-z0-9+/=_]{32,}/g, (run) => (/[0-9]/.test(run) && /[A-Za-z]/.test(run) ? HIDDEN : run));
}

// ---- the shapes that the lessons and the outcomes had
const SHAPES = [
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, /\bAKIA[0-9A-Z]{16}\b/g, /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/g, /\bglpat-[A-Za-z0-9_-]{16,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g, /\b(?:(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{8,})/g, /\bAIza[0-9A-Za-z_-]{30,}/g,
  /(?<!\d)\d{8,10}:[A-Za-z0-9_-]{30,}/g, ...TOKEN_RULES.map((rule) => rule.re),
];
const shapes = (text) => SHAPES.reduce((s, re) => s.replace(re, "[redacted:token]"), text);

// ---- the lessons
const LESSON_KV = /((?:^|[\s{,"'?&])(?:[A-Za-z_]*?)(?:token|secret|password|passwd|pwd|api[_-]?key|authorization|cookie)["']?\s*[:=]\s*["']?(?:(?:Bearer|Basic|Token)\s+)?)([^\s"',;}{&]{6,})/gi;
const LESSON_IS = /\b((?:token|secret|password|passwd|pwd|passphrase|api[_-]?key)s?\s+(?:is|was|are)\s+["']?)(?=[^\s"',;}{&]*(?:\d|\[redacted))([^\s"',;}{&]{6,})/gi;
const LESSON_PLACEHOLDER = /^(?:<[^>]*>?|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|\*{3,}.*|x{3,}|\.{3,}|null|none|undefined|true|false|example\S*|your[_-]?\S*|changeme)$/i;
export function formerLessonMask(text) {
  const value = (all, keep, v) => (LESSON_PLACEHOLDER.test(v) || isRedactionMark(v) ? all : `${keep}[redacted]`);
  return shapes(text)
    .replace(/\b(?:Bearer|Basic)\s+(?=[A-Za-z._~+/=-]*\d)[A-Za-z0-9._~+/=-]{8,}/g, "[redacted:authorization]")
    .replace(/\b([a-z][a-z0-9+.-]{1,20}:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1[redacted:url-userinfo]@")
    .replace(LESSON_KV, value).replace(LESSON_IS, value);
}

// ---- the outcomes, without their rules for addresses, paths and long runs, which they still have
const OUTCOME_KV = /\b([A-Za-z_]*(?:token|secret|password|passwd|pwd|passphrase|api[_-]?key|apikey|authorization|credential|cookie)s?)(["']?)(\s*(?:[:=]|\bis\b|\bwas\b|\bare\b)\s*)(["']?)(?:(?:Bearer|Basic|Token)\s+)?([^\s"',;}{&]{3,})/gi;
export function formerOutcomeMask(text) {
  return shapes(text.replace(/\s+/g, " ").replace(/\b([a-z][a-z0-9+.-]{1,20}:\/\/)[^\s/@]+@/gi, "$1[redacted:userinfo]@"))
    .replace(/\b(?:Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "[redacted:authorization]")
    .replace(OUTCOME_KV, (all, key, keyQuote, sign, quote, v) => (isRedactionMark(v) ? all : `${key}${keyQuote}${sign}${quote}[redacted]`));
}

// ---- the table: a name, a sign, a value and a place
const join = (...parts) => parts.join("");
const V = join("Zq9v", "Xk27", "Lm4T"); // letters and digits
const W = join("zorblat", "quimby"); // small letters only
const NAMES = [
  "password", "DB_PASSWORD", "passwd", "PWD", "OLDPWD", "token", "tokens", "access_token", "max_tokens", "tokenCount", "refreshToken", "secret", "secrets",
  "client-secret", "api_key", "apiKey", "private_key", "cookie", "cookies", "auth", "oauth", "Authorization", "authentication", "credential", "bearer",
  "author", "tokenizer", "cookiecutter", "secrets.json", "password.txt", "auth.ts", "my.token",
];
const SIGNS = [":", "=", ": ", " = ", " : ", "\t=\t", ":  \n  ", "=\n", "==", "===", "=>", ":=", ': "', ": '", '="', '": "', "': '", '":', " is ", " was ", ": Bearer ", "=Basic ", `${" ".repeat(60)}= `];
const VALUES = [
  V, W, `${W.slice(0, 5)}X${W.slice(5)}`, `${W.slice(0, 5)}!${W.slice(5)}`, `${W.slice(0, 5)}'${W}`, `${V}:`, `${V}.`, `${W}:`, `${V}==`, `-${V}`, `--${V}`, `#${V}`, `*${V}`, `|${V}`, `>${V}`, `~${V}`, `~${W}`, `/${V}`,
  `ab#${V}`, `ab)${V}`, `ab]${V}`, `(${V})`, `(${V}, b)`, `[${V}]`, `[${W}]`, `[{${V}`, `[]${V}`, `()${V}`, `{${W}`,
  ...["yes", "none", "string", "read", "required", "undefined"].flatMap((w) => [`${w}.${V}`, `${w}=${V}`, `${w})${V}`, `${w}|${V}`, `${w}?${W}`, `${w}[]${V}`]),
  `<${W}>`, `<${V}>`, `<a>${V}`, `<a>.${V}`, `\${${W}}`, `\${${V}}`, `\${a}${V}`, `{{${W}}}`, `{{a}}${V}`, `\${{ a }}${V}`, "$DB_TOKEN", `$DB_TOKEN${V}`, `$${W.toUpperCase()}`, `$${V.toUpperCase()}`, `$DB_TOKEN.${V}`,
  "%DB_TOKEN%", `%DB_TOKEN%${V}`, `%${V.toUpperCase()}%`, "process.env.DB_TOKEN", `process.env.DB_TOKEN.${V}`, `...${V}`, `…${V}`, `•••${V}`,
  "87654321", "123456", "8765.4321", `8765/${V}`, `87654321/${V}`, `12k|${V}`, "1.2.3456", `1.2.${V}`, "/home/runner/work", `~/work/${V}`, "33:function", `33:${V}`, `33:12:${V}`, "T-0477-x", "T-0477.", `a.${V}`, `packages/${W}/lib.mjs`,
  "required", "undefined", "(name) => name", "(names, b)", "[STORE_USER, STORE_KEY]", "[{name: 1}]",
];
const PLACES = [(t) => t, (t) => `${t} and more of it`, (t) => `one two\nthree ${t}\nfour`, (t) => `(${t})`, (t) => `{"a":1,"${t}","b":2}`, (t) => `x?a=1&${t}&page=2`, (t) => `'${t}'`];
const COMMIT = join("da10fe1c", "9227256a", "2251473b", "51ebcb92", "685f2a2e");
const WORDS_PATH = "packages/core_lib/src/fixtures/page2/index";
const RUNS = [COMMIT, WORDS_PATH, "ONE_LONG_NAME_OF_A_SETTING_WITH_2_WORDS=1", `${V}${V}${V}`, `packages/${V}/src/fixtures/index`, `${V.toLowerCase()}/${V}+${V}==`, `${COMMIT}${COMMIT.slice(0, 24)}`];
const others = [
  ...RUNS.flatMap((v) => ["", "commit ", "uses: actions/checkout@", "got ", '"x": "'].map((w) => ["run", w, v, `${w}${v}${w.endsWith('"') ? '"' : ""}`])),
  ...[V, W, `${V}==`, "authentication", "information", "a.b.c.d.e", `${V}, then`].flatMap((v) => ["Basic", "Bearer", "basic", "bearer", "BASIC"].flatMap((w) => [[w, " ", v, `${w} ${v}`], [w, "   ", v, `sent ${w}   ${v} back`]])),
  ...[`me:${V}`, `me:${W}`, V, W, "git", "me:80"].map((v) => ["://", "", v, `see https://${v}@example.org/x`]),
];

/** [name, sign, value, text]. The values are joined from parts, so that no scanner reads this file as holding one. */
export function* formerTexts() {
  for (const name of NAMES) for (const sign of SIGNS) for (const value of VALUES) for (const place of PLACES) yield [name, sign, value, place(`${name}${sign}${value}`)];
  yield* others;
}

const STATE = /^(?:string|number|boolean|unknown|any|null|undefined|none|true|false|yes|no|required|optional|missing|empty|unset|invalid|expired|read|write)$/;
const onNextLine = (sign) => sign.includes("\n");
/**
 * What a former masker hid and the new one leaves readable, because it is plainly no secret. Each entry has its own
 * reason; there is no other.
 */
export const LEFT_READABLE = {
  "the whole value is the place of a value: <word>, ${word}, {{word}}": (name, sign, value) => /^(?:<[a-z]+>|\$\{[a-z]+\}|\{\{[a-z]+\}\})$/.test(value),
  "the whole value is the name of a variable: $DB_TOKEN, %DB_TOKEN%, process.env.DB_TOKEN": (name, sign, value) => ["$DB_TOKEN", "%DB_TOKEN%", "process.env.DB_TOKEN", "[STORE_USER, STORE_KEY]"].includes(value),
  "the whole value is a type or a state: string, required": (name, sign, value) => STATE.test(value),
  "a bare number behind tokens, max_tokens or tokenCount is a count": (name, sign, value) => /^(?:tokens|max_tokens|tokenCount)$/.test(name) && /^\d[\d.]*$/.test(value),
  "a sentence of plain words behind auth:, tokens: or cookies:": (name, sign, value, text) => /^(?:o?auth|authentication|tokens|cookies)$/.test(name) && sign.includes(":") && value === W && text.includes("and more of it"),
  "PWD and OLDPWD with a folder": (name, sign, value) => /^(?:OLD)?PWD$/.test(name) && value === "/home/runner/work",
  "a full commit id behind a word of Git": (name, sign, value) => value === COMMIT && /^(?:commit |uses: .*@)$/.test(sign),
  "a path or a long name of plain words": (name, sign, value) => name === "run" && (value === WORDS_PATH || value.startsWith("ONE_LONG_NAME")),
  "the name says something else: author, tokenizer, cookiecutter": (name) => /^(?:author|tokenizer|cookiecutter)$/.test(name),
  "a line of a file: auth.ts:33:function": (name, sign, value) => /\.\w+$/.test(name) && sign === ":" && value === "33:function",
  "a function or a list of objects in code": (name, sign, value) => value === "(name) => name" || value === "[{name: 1}]",
  "a version behind two equals signs": (name, sign, value) => sign === "==" && /^\d+(?:\.\d+)+$/.test(value),
  "on the next line, a word that a sentence or the next pair begins with": (name, sign, value, text) => onNextLine(sign) && (value === `${W}:` || (value === W && text.includes("and more of it"))),
};

/** The parts of a value that a text must not show: six characters of it at a time. */
const pieces = (value) => {
  const own = [V, W, V.toUpperCase(), W.toUpperCase()].find((v) => value.includes(v)) ?? value;
  return own.length <= 6 ? [own] : Array.from({ length: own.length - 5 }, (_, i) => own.slice(i, i + 6));
};
const shows = (text, parts) => parts.some((p) => text.includes(p));

/** { checked, lost, used }: how many texts the former mask hid, which of them the new one shows without a reason, and the reasons that were needed. `every` 5 takes each fifth text with a name and a sign. */
export function lostSecrets(former, mask, every = 1) {
  const lost = [];
  const used = new Set();
  let checked = 0;
  let n = 0;
  for (const [name, sign, value, text] of formerTexts()) {
    if (n++ % every && NAMES.includes(name)) continue;
    const parts = pieces(value);
    if (shows(former(text), parts)) continue;
    checked++;
    if (!shows(mask(text), parts)) continue;
    const why = Object.entries(LEFT_READABLE).find(([, is]) => is(name, sign, value, text));
    if (why) used.add(why[0]);
    else lost.push(`${JSON.stringify(text)} -> ${JSON.stringify(mask(text))}`);
  }
  return { checked, lost, used };
}
