// Selftest for the shared token shapes: node packages/core-lib/src/token-shapes.selftest.mjs
// The patterns each caller used before are kept here as a reference: the new code must find all
// they found, the same text where no app token is involved, and cost time linear in the text.

import { findGithubTokens, findJwts, isRedactionMark, replaceTokens, SCAN_RULES, TOKEN_RULES, tokenSpans } from "./token-shapes.mjs";
import { KEY_SAMPLES, NO_KEYS } from "./fixtures/key-samples.mjs";
import { APP_TOKEN, CLASSIC_TOKEN, cuts, JWT_TOKEN, leftOf, LOOSE_TOKENS, PLAIN_APP_TOKEN, TOKENS, unmasked } from "./fixtures/app-token.mjs";
import { formerOutcomeMask, formerPageMask, LEFT_READABLE, lostSecrets } from "./fixtures/former-masks.mjs";
import { BARE_ID_TEXTS, changedTexts, EXACT_TEXTS, HOSTILE_TEXTS, ID_TEXTS, LONG_TEXTS, PLAIN_TEXTS, SECRET_TEXTS, shownSecrets } from "./fixtures/secret-texts.mjs";
import { maskSecrets } from "./mask-secrets.mjs";
import { shortText } from "./outcomes.mjs";
import { scaling } from "./scaling-cost.mjs";

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400)})` : ""}`);
}

let seed = 20261222;
const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const pick = (list) => list[(rand() * list.length) | 0];

// --- the former patterns, by caller
const FORMER_JWT = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g; // outcomes, lessons, leak rules
const FORMER_GITHUB = /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g;
const FORMER_LOG_JWT = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g; // service logs
const FORMER_LOG_KEY = /\b(?:sk|pk|ghp|gho|ghs|github_pat|xox[abp])[-_][A-Za-z0-9_-]{8,}/g;
const FORMER_ANY_JWT = /\beyJ[\w-]+\.[\w-]+\./g; // project-context, as a yes or no
const FORMER_REPORTER = /\b(?:gh[opsur]|github_pat)_[A-Za-z0-9_]{8,}/g; // council reporter
const matches = (re, text) => Array.from(text.matchAll(re), (m) => [m.index, m.index + m[0].length]);
const pairs = (spans) => spans.map((s) => [s.start, s.end]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const covers = (spans, found) => found.every(([a, b]) => spans.some((s) => s.start <= a && s.end >= b));

// Random texts: tokens and near misses with parts at, just under and just over every length limit
// (4, 5, 8, 10, 30, 40), joined by what may stand beside a token, and by nothing.
const run = (n, extra = "") => Array.from({ length: n }, () => pick(`abcXYZ0189${extra}`)).join("");
const part = () => pick([() => run(pick([3, 4, 5, 9, 10, 11]), "_-"), () => `${run(pick([0, 2]))}-eyJ${run(pick([3, 4, 9, 10, 11]))}`])();
const jwt = () => `${pick(["eyJ", "eyJ", "eyJ", "eyj", "ey"])}${part()}${pick([".", ".", ".", ".", "..", "", " "])}${part()}${pick([".", ".", ".", "", "-"])}${pick([part, () => "", () => run(4)])()}`;
const prefix = () => pick(["ghs_", "ghp_", "gho_", "ghu_", "ghr_", "ghx_", "gh_", "ghs-", "ghp-", "github_pat_", "github_pat-", "sk-", "pk_", "xoxb-"]);
const key = () => `${prefix()}${run(pick([7, 8, 9, 29, 30, 31, 39, 40, 41]), pick(["", "", "_", "-"]))}`;
const app = () => `${pick(["ghs_", "ghs_", "ghp_", "ghx_"])}${pick(["12", "7", "", "1a"])}_${jwt()}`;
const JOIN = ["", "", "-", "_", ".", " ", " ", "\n", '"', "'", "/", "=", "@", ":", ",", "é", "x"];
const ESCAPES = ["\u001b[32m", "[0;1m", "\\n", "\\t", "\\u003d", "%3D", "%0a", "[3", "\\q", "%3", "3D"];
const randomText = () => Array.from({ length: 1 + ((rand() * 4) | 0) }, () => pick([jwt, jwt, key, key, app])() + (rand() < 0.15 ? pick(ESCAPES) : pick(JOIN))).join("");
const APP_LIKE = /gh[pousr]_\d+_/;
const ESCAPED = /[[\\%]|_eyJ/; // The former patterns missed a token right after an escape and a JWT after "_": such texts may give more.
const JOINED = /[A-Za-z0-9]{30}_/; // Nor did they see a key with "_" right behind it.
const LOG = { loose: true, also: [{ id: "key", re: FORMER_LOG_KEY }] };

{
  const bad = {};
  const hits = { jwt: 0, github: 0, logJwt: 0, logKey: 0, reporter: 0, escaped: 0 };
  const note = (name, ok, text) => { if (!ok) bad[name] ??= text; };
  for (let n = 0; n < 60000; n++) {
    const text = randomText();
    const jwt = matches(FORMER_JWT, text);
    const github = matches(FORMER_GITHUB, text);
    const logJwt = matches(FORMER_LOG_JWT, text);
    const logKey = matches(FORMER_LOG_KEY, text);
    const reporter = matches(FORMER_REPORTER, text);
    for (const [k, v] of Object.entries({ jwt, github, logJwt, logKey, reporter })) hits[k] += v.length;
    const plain = !ESCAPED.test(text);
    if (!plain) hits.escaped++;
    note("jwt", covers(findJwts(text), jwt) && (!plain || same(pairs(findJwts(text)), jwt)), text);
    note("jwt loose", covers(findJwts(text, [4, 4, 0]), logJwt) && (!plain || same(pairs(findJwts(text, [4, 4, 0])), logJwt)), text);
    note("jwt any length", findJwts(text, [1, 1, 0]).length > 0 ? !plain || matches(FORMER_ANY_JWT, text).length > 0 : !matches(FORMER_ANY_JWT, text).length, text);
    note("github", covers(findGithubTokens(text), github) && (!plain || APP_LIKE.test(text) || JOINED.test(text) || same(pairs(findGithubTokens(text)), github)), text);
    note("scan and mask", covers(tokenSpans(text), [...jwt, ...github]), text);
    note("service log", covers(tokenSpans(text, LOG), [...logJwt, ...logKey]), text);
    note("reporter", covers(tokenSpans(text, { loose: true }), reporter), text);
    note("rule patterns", covers(matches(TOKEN_RULES[1].re, text).map(([start, end]) => ({ start, end })), github) && (plain ? same(matches(TOKEN_RULES[0].re, text), jwt) : !jwt.length || matches(TOKEN_RULES[0].re, text).length > 0), text);
  }
  check("JWTs: 60,000 random texts give every former match, and nothing else without an escape or an underscore before one, at each setting", !bad.jwt && !bad["jwt loose"] && !bad["jwt any length"], bad);
  check("GitHub tokens: every former match is found, and nothing else without an escape, an underscore before a JWT or behind a key, or an app token", !bad.github, bad);
  check("outcomes, lessons and leak rules: every former match is inside a found token", !bad["scan and mask"], bad);
  check("service log: every former JWT and key match is inside a found token", !bad["service log"], bad);
  check("council reporter: every former match is inside a found token", !bad.reporter, bad);
  check("a rule's `re` alone finds every former match too", !bad["rule patterns"], bad);
  check("the random texts hold many matches of each former pattern", Object.values(hits).every((n) => n > 500), hits);
}

// --- app tokens in the current format
const mask = (options) => (text) => replaceTokens(text, (id) => `[${id}]`, options);
for (const [name, options] of [["default", {}], ["loose", { loose: true }], ["service log", LOG]]) {
  const bad = unmasked(mask(options), options.loose ? LOOSE_TOKENS : TOKENS);
  check(`${name}: no piece of a token is left, in any place, nor of an app token at any cut`, !bad.length, bad);
}
check("an app token is one finding, and the text around it stays", mask()(`It printed "${APP_TOKEN}".`) === 'It printed "[token-github]".', mask()(`It printed "${APP_TOKEN}".`));
check("a rule's `re` alone finds an app token whole, and at every cut from ten characters after eyJ", [APP_TOKEN, ...cuts(APP_TOKEN, 10)].every((t) => same(matches(TOKEN_RULES[1].re, `x ${t} y`), [[2, 2 + t.replace(/\.$/, "").length]])));
check("a fourth dotted word after an app token stays", mask()(`${APP_TOKEN}.git`) === "[token-github].git");
{
  const names = [
    "highs_52_week_rolling_average", "df.highs_20_day.rolling.mean()", "highs_52_week.min.js", "ghs_09_environmental_hazard.svg", "ghs_07_harmful.svg",
    "laughs_12_month_moving_average.total.csv", "weighs_3_kg.per.unit", "ghs_2026_quarterly_report_final.v2.docx", "roughs_100_samples_per_second_average", "a/highs_5_day.test.ts",
    "\\nghs_09_environmental_hazard.svg", "%20ghs_2026_quarterly_report_final.v2.docx",
  ];
  const others = ["ghs_12", "ghs_12_", "the ghs_ prefix", "ghs_<app id>_<jwt>", "eyJ", "eyJ.a.b", "gh_1_eyJab.c.d", "see a.b.c", ...names];
  const reported = (t) => TOKEN_RULES.some((r) => r.find(t).length || matches(r.re, t).length);
  check("names and placeholders that only look similar are left alone, and not reported", others.every((t) => mask()(t) === t && !reported(t)), others.filter((t) => mask()(t) !== t || reported(t)));
  const inWord = names.filter((t) => /[a-z]ghs_/.test(t.replace("\\n", "")));
  check("loose: a name that only contains the prefix is left alone", inWord.length > 5 && inWord.every((t) => mask({ loose: true })(t) === t), inWord.filter((t) => mask({ loose: true })(t) !== t));
  const mentions = ["ghs_12345_eyJ...", "ghs_12345_eyJhbGci...", "a `ghs_12345_eyJ\u2026` token"];
  check("a mention of the app format is not reported, though a mask covers it", mentions.every((t) => !reported(t) && mask()(t) !== t), mentions);
}
{
  // The start of a token may be cut off too: what is left of an app token still holds its JWT.
  const starts = Array.from({ length: APP_TOKEN.indexOf("eyJ") + 1 }, (_, i) => APP_TOKEN.slice(i));
  for (const [name, options] of [["default", {}], ["loose", { loose: true }], ["service log", LOG]]) {
    const bad = starts.filter((t) => leftOf(APP_TOKEN, mask(options)(`gave ${t} back`)).length);
    check(`${name}: no piece of an app token is left when its start was cut off before its value`, !bad.length, bad);
  }
  check("an app token is reported once, by the GitHub rule", TOKEN_RULES[0].find(APP_TOKEN).length === 0 && TOKEN_RULES[1].find(APP_TOKEN).length === 1);
  check("a JWT is found after an underscore by its rule and its pattern", same(pairs(TOKEN_RULES[0].find(`x_${JWT_TOKEN}`)), [[2, 2 + JWT_TOKEN.length]]) && matches(TOKEN_RULES[0].re, `x_${JWT_TOKEN}`).length === 1);
}
{
  const marks = ["[redacted", "[redacted]", "[redacted:token-github]", "[REDACTED]", "[redacted].", "[redacted:token-jwt])", "[redacted]\\n", "[redacted]\\"];
  const more = ["", "x", "[redacted]:hunter2", "[redacted:token-github]/more", "[redacted]\\nDB_PASSWORD=hunter2", "[redacted:hunter2", "[redacted][", "x[redacted]"];
  check("a redaction mark is a whole mark and closing punctuation, nothing more", marks.every(isRedactionMark) && !more.some(isRedactionMark), [marks.filter((m) => !isRedactionMark(m)), more.filter(isRedactionMark)]);
}
{
  // SCAN_RULES: every kind of key, by the scan and by the pattern alone (a pack builds its own scan from it), also right after an escape.
  const found = (t) => SCAN_RULES.flatMap((r) => (r.find ? pairs(r.find(t)) : matches(r.re, t)).map(([a, b]) => [r.id, t.slice(a, b)]));
  const missed = KEY_SAMPLES.filter(([id, , key]) => ["", 'const k = "', "key=", "https://example.com/?k="].some((before) => !same(found(`${before}${key}" end`), [[id, key]])));
  check("every kind of key is reported once and whole", !missed.length, missed.map(([, name]) => name));
  const joined = KEY_SAMPLES.filter(([id]) => !["private-key", "token-telegram"].includes(id)).filter(([id, , key]) => ["\\n", "\\t", "%3D", "\u001b[32m"].some((escape) => !same(found(`x${escape}${key} y`), [[id, key]])));
  check("a key right after an escape is reported", !joined.length, joined.map(([, name]) => name));
  // Text right behind a key, as Markdown, a file name or a cut leaves it.
  const touched = KEY_SAMPLES.filter(([id]) => !["private-key", "token-aws", "token-jwt", "token-github"].includes(id)).filter(([id, , key]) => [`**${key}__`, `<!--${key}-->`, `${key}-old`, `${key}_backup.txt`, `${key}xyz`, `${key.slice(0, -4)}…`].some((t) => !found(t).some(([f, k]) => f === id && k.startsWith(key.slice(0, -4)))));
  check("a key with text right behind it is reported", !touched.length, touched.map(([, name]) => name));
  // These two have a fixed set of signs, so a letter behind an AWS key makes it another word; "_" and "-" don't.
  const ended = KEY_SAMPLES.filter(([id]) => ["token-aws", "token-github"].includes(id)).filter(([id, , key]) => [`**${key}__`, `${key}_backup.txt`, `${key}-old`, `${key}.txt`].some((t) => !found(t).some(([f, k]) => f === id && k.startsWith(key))));
  check("a GitHub or AWS key with an underscore right behind it is reported", !ended.length, ended.map(([, name]) => name));
  const byPattern = KEY_SAMPLES.filter(([id, , key]) => !matches(SCAN_RULES.find((r) => r.id === id).re, `a ${key} b`).some(([a, b]) => b - a === key.length));
  check("the pattern of each rule finds its key without the scan", !byPattern.length, byPattern.map(([, name]) => name));
  check("every rule has an example", SCAN_RULES.every((r) => KEY_SAMPLES.some(([id]) => id === r.id)));
  check("texts that only look like keys are not reported", NO_KEYS.every((t) => !found(t).length), NO_KEYS.filter((t) => found(t).length));
  check("what a scan reports, the masker hides", KEY_SAMPLES.every(([, , key]) => !maskSecrets(`gave ${key} back`).includes(key.slice(0, 16))), KEY_SAMPLES.filter(([, , key]) => maskSecrets(`gave ${key} back`).includes(key.slice(0, 16))).map(([, name]) => name));
  for (const part of ["sk-", "sk-a1", "glpat-", "AIza-", "sk_live_", "1234567890:A"]) {
    const r = scaling((t) => found(t), (n) => part.repeat(Math.ceil(n / part.length)), 1 << 12);
    check(`the scan rules: cost scales linearly on ${part} (${r.text})`, r.linear);
  }
}
{
  // Tokens that touch: a mask that took one shape at a time would cut the other in two.
  const key = `sk-fake12345-${APP_TOKEN}`;
  check("a key joined to an app token is masked with it", tokenSpans(key, LOG).length === 1 && same(pairs(tokenSpans(key, LOG)), [[0, key.length]]), tokenSpans(key, LOG));
}

{
  // Every shape at every setting, right after each kind of escape, and inside a word.
  const finders = [
    ["app token", APP_TOKEN, findGithubTokens], ["app token, loose", APP_TOKEN, (t) => findGithubTokens(t, { loose: true })], ["app token, rule pattern", APP_TOKEN, 1],
    ["app token without a JWT, loose", PLAIN_APP_TOKEN, (t) => findGithubTokens(t, { loose: true })],
    ["JWT", JWT_TOKEN, findJwts], ["JWT, loose", "eyJ" + "ab12.cd34.", (t) => findJwts(t, [4, 4, 0])], ["JWT, any length", "eyJ" + "a.b.", (t) => findJwts(t, [1, 1, 0])], ["JWT, rule pattern", JWT_TOKEN, 0],
    ...["p", "o", "u", "s", "r"].flatMap((c) => {
      const token = `gh${c}${CLASSIC_TOKEN.slice(3)}`;
      return [[`gh${c}_ token`, token, findGithubTokens], [`gh${c}_ token, loose`, `gh${c}_${"fake1234"}`, (t) => findGithubTokens(t, { loose: true })], [`gh${c}_ token, rule pattern`, token, 1]];
    }),
    ["fine-grained token", `github_${"pat_"}${"fake_Fine01".repeat(4)}`, findGithubTokens], ["fine-grained token, loose", `github_${"pat_"}${"fake1234"}`, (t) => findGithubTokens(t, { loose: true })], ["fine-grained token, rule pattern", `github_${"pat_"}${"fake_Fine01".repeat(4)}`, 1],
  ].map(([name, token, by]) => [name, token, typeof by === "number" ? (t) => matches(TOKEN_RULES[by].re, t) : (t) => pairs(by(t))]);
  const escapes = {
    "a terminal code": ["\u001b[32m", "\u001b[0;1;31m", "\u001b[m", "\u001b[2K", "\u001b[1;38;2;255;255;255;48;2;255;255;255m", `\u001b[${"1;".repeat(30)}m`, "[32m", "\\u001b[32m", "\\x1b[32m"],
    "a written-out escape": ["\\n", "\\r", "\\t", "\\r\\n", "\\\\n", "\\u0022", "\\u003D"],
    "a percent-encoded character": ["%3D", "%3d", "%22", "%0A", "a%20"],
  };
  for (const [kind, prefixes] of Object.entries(escapes)) {
    const missed = finders.flatMap(([name, token, find]) => prefixes.filter((p) => !same(find(`gave ${p}${token} back`), [[5 + p.length, 5 + p.length + token.length]])).map((p) => `${name} after ${JSON.stringify(p)}`));
    check(`every shape is found whole right after ${kind}`, !missed.length, missed);
  }
  const words = ["my", "x_", "n", "3D", "0m", "[32", "[x3m", "\\q", "\\nx", "\\u00", "%3", "%3Dx", "%zz", "50% of"];
  // "eyJ" says enough by itself in an app token, and "_" may stand before a JWT.
  const allowed = (name, w) => /^app token(?! without)/.test(name) || (name.startsWith("JWT") && w.endsWith("_"));
  const wrong = finders.flatMap(([name, token, find]) => words.filter((w) => !allowed(name, w) && find(`gave ${w}${token} back`).length).map((w) => `${name} after ${JSON.stringify(w)}`));
  check("a word that only contains the start of a shape is not matched", !wrong.length, wrong);
}

// --- cost: the ratio between two sizes
const SHAPES = [
  ["one run with many starts", (n) => "eyJ-".repeat(n / 4)],
  ["a second part with many starts", (n) => `eyJ${"a".repeat(10)}.${"eyJ-".repeat(n / 4)}`],
  ["many short parts", (n) => "eyJ-ab.".repeat(n / 7)],
  ["many app prefixes in one run", (n) => "ghs_1_".repeat(n / 6)],
  ["many app prefixes in a second part", (n) => `ghs_1_a.${"ghs_1_".repeat(n / 6)}`],
  ["many app prefixes, one part each", (n) => "ghs_1_a ".repeat(n / 8)],
  ["many starts after escapes", (n) => "%3DeyJ-\\neyJ-[0meyJ-".repeat(n / 20)],
  ["one run after an escape", (n) => `%3D${"eyJ-".repeat(n / 4)}`],
  ["escapes before short prefixes", (n) => "\\nghp_a%3Dghp_a".repeat(n / 15)],
  ["many starts after an underscore", (n) => "_eyJ".repeat(n / 4)],
  ["many short parts after an underscore", (n) => "_eyJ-ab.".repeat(n / 8)],
  ["many long terminal codes", (n) => `[${"1;".repeat(30)}mghp_a`.repeat(n / 67)],
  ["many long codes that do not end", (n) => `[${"1;".repeat(31)}mghp_a`.repeat(n / 69)],
  ["many numbered names", (n) => "highs_52_week.a.b ".repeat(n / 18)],
  ["one long terminal code", (n) => `[${"1;".repeat(n / 2)}mghp_a`],
  ["one long number", (n) => `ghs_${"1".repeat(n)}`],
  ["one long run", (n) => `ghp_${"a".repeat(n)}_`],
];
for (const [name, make] of SHAPES) {
  for (const [setting, options] of [["default", {}], ["loose", { loose: true }]]) {
    const r = scaling((t) => replaceTokens(t, () => "", options), make, 1 << 12);
    check(`cost of ${name}, ${setting}: linear (${r.text})`, r.linear);
  }
}
{
  const r = scaling((t) => findJwts(t, [1, 1, 0]), SHAPES[1][1], 1 << 12);
  check(`cost of the JWT scan at any length: linear (${r.text})`, r.linear);
}
for (const rule of TOKEN_RULES) {
  const r = scaling((t) => rule.find(t), SHAPES[0][1], 1 << 12);
  check(`cost of the ${rule.id} rule's scan: linear (${r.text})`, r.linear);
}
{
  const r = scaling((t) => shortText(t, 200), SHAPES[0][1], 1 << 10);
  check(`cost of the outcome mask: linear (${r.text})`, r.linear);
}

// --- the one masker (mask-secrets.mjs), here because it stands on these shapes and both are checked with made-up tokens
{
  const texts = [
    ["alone", (t) => t],
    ["after other text", (t) => `request 12 failed: ${t}`],
    ["before other lines", (t) => `${t}\nnext line`],
    ["among a thousand lines", (t) => `${"a line of the log\n".repeat(500)}${t}\n${"a line of the log\n".repeat(500)}`],
    ["with Windows line ends", (t) => t.replaceAll("\n", "\r\n")],
  ];
  for (const [where, place] of texts) {
    const bad = shownSecrets((t) => maskSecrets(place(t)));
    check(`mask: ${SECRET_TEXTS.length} spellings, ${where}: no value is left`, !bad.length, bad);
    const again = SECRET_TEXTS.map(([, t]) => maskSecrets(place(t))).filter((t) => maskSecrets(t) !== t);
    check(`mask: a masked text ${where} is not changed again`, !again.length, again);
  }
  check("mask: only the value goes: other lines and the end of the text stay", maskSecrets(texts[3][1]("password: a b")) === texts[3][1]("password: •••"));
  const changed = changedTexts(maskSecrets);
  check(`mask: ${PLAIN_TEXTS.length} ordinary texts stay as they are`, !changed.length, changed);
  const tokens = unmasked(maskSecrets);
  check("mask: no piece of a token is left, in any place or at any cut", !tokens.length, tokens);
  const marked = maskSecrets(`token: abc ${APP_TOKEN} and password="a b"`, (id) => (id ? `[${id}]` : "[value]"));
  check("mask: a caller's own mark, with the kind of the secret", marked === 'token: [value] [token-github] and password="[value]"', marked);
  check("mask: a text with nothing to hide keeps its exact bytes", maskSecrets("caf\u00e9 \uff21 \u200b ok\u2026") === "caf\u00e9 \uff21 \u200b ok\u2026" && maskSecrets(null) === "");
  const inexact = EXACT_TEXTS.filter(([t, want]) => maskSecrets(t) !== want).map(([t]) => maskSecrets(t));
  check(`mask: ${EXACT_TEXTS.length} texts keep all but the secret`, !inexact.length, inexact);
  const logged = (text) => maskSecrets(text, undefined, { ids: true });
  check("mask: a page hides an id that only a log of work keeps", ID_TEXTS.every((t) => maskSecrets(t).includes("•••")), ID_TEXTS.map((t) => maskSecrets(t)));
  check("mask: a log of work keeps the ids of commits and threads", ID_TEXTS.every((t) => logged(t) === t), ID_TEXTS.map(logged));
  check("mask: a log of work hides an id that nothing names", BARE_ID_TEXTS.every((t) => logged(t).includes("•••")), BARE_ID_TEXTS.map(logged));
  check("mask: a log of work hides all other secrets", !shownSecrets(logged).length, shownSecrets(logged));
  // The marks are put in the place of the secrets one after another, and each pass reads the marks of the ones before.
  const long = SECRET_TEXTS.map(([, t]) => t).join("\n½ և\n");
  const whole = maskSecrets(long);
  check("mask: many secrets in one text, and all between them as it was written", whole.split("½ և").length === SECRET_TEXTS.length && !/[“”‘]token|1⁄2/.test(whole), whole.length);
  // Whatever the masker of a page or of the outcomes hid before is hidden now, but for the reasons that stand in the table.
  const needed = new Set();
  for (const [name, former, mask, every] of [["a page", formerPageMask, maskSecrets, 1], ["an outcome", formerOutcomeMask, (t) => shortText(t, 1000), 11]]) {
    const { checked, lost, used } = lostSecrets(former, mask, every);
    used.forEach((why) => needed.add(why));
    check(`mask: ${name} hides what it hid before (${checked} texts)`, checked > 20_000 && !lost.length, [lost.length, ...lost.slice(0, 5)]);
  }
  const unneeded = Object.keys(LEFT_READABLE).filter((why) => !needed.has(why));
  check("mask: each reason to leave a text readable is needed", !unneeded.length, unneeded);
  for (const [name, text] of [["ligatures", "\ufb01".repeat(3e6)], ["letters", "a".repeat(8e6)], ["signs", "!".repeat(8e6)], ["letters and signs", `password is ${"1!".repeat(4e6)}`]]) {
    let masked = null;
    try { masked = maskSecrets(text); } catch (error) { masked = error; }
    check(`mask: ${text.length / 1e6} million ${name} in one piece are no error`, typeof masked === "string", String(masked).slice(0, 80));
  }
  let calls = 0;
  const fails = () => { if (!calls++) throw new RangeError("too much for a pattern"); return "[hidden]"; };
  check("mask: a text that is too much for a pattern is hidden whole", maskSecrets("one password=abc two", fails) === "[hidden]");
  // What it hides without need is pinned too, so that a change here is seen.
  const more = [
    ["secrets: still not tracked", "secrets: •••"], ["Authorization: decided by the owner", "Authorization: •••"], ["const token = readToken();", "const token = •••;"],
    [`${"0123456789abcdef".repeat(4)} is its hash`, "••• is its hash"], ["token: abcdef, then more", "token: •••, then more"],
    ["basic information about it", "basic ••• about it"], ["Bearer authentication", "Bearer •••"], ["password=$S3KEY", "password=•••"],
  ];
  check("mask: what is hidden without need", more.every(([t, want]) => maskSecrets(t) === want), more.map(([t]) => maskSecrets(t)));
}
for (const [name, make] of LONG_TEXTS) {
  const r = scaling(maskSecrets, make, 1 << 16, 4);
  check(`cost of the mask on a long text, ${name}: linear (${r.text})`, r.linear);
}
for (const [name, make] of HOSTILE_TEXTS) {
  // A kept log of this test must pass the secret scan, which takes the first line of a key for one: its dashes are not printed.
  const shown = name.replaceAll("-----", "");
  // Few rounds for the many texts. A busy machine can make one look slow: then the usual number decides.
  let r = scaling(maskSecrets, make, 1 << 11, 4);
  if (!r.linear) r = scaling(maskSecrets, make, 1 << 11);
  check(`cost of the mask, ${shown}: linear (${r.text})`, r.linear);
}

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
