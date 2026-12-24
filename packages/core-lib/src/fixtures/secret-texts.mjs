// Texts every mask is checked with (the self-tests of token-shapes, outcomes, lessons, the session readers and the
// service supervisor): ways a secret can stand in a text, and ordinary texts that must stay readable. All values
// are made up and joined from parts, so that no scanner reads this file as holding one.

const join = (...parts) => parts.join("");
const V = join("Zq9v", "Xk27", "Lm4T");
const SHORT = join("Zq", "9v");
const WORDS = join("violet ", "harbour ", "lantern");
const HEX = join("9f8e7d6c", "5b4a3928", "17065f4e", "3d2c1b0a", "998877ff");
const run = (n) => "aB3dE6gH9k".repeat(Math.ceil(n / 10)).slice(0, n);

/** [spelling, text, ...what must be gone]. */
export const SECRET_TEXTS = [
  // --- a name and a value
  ["a name in JSON quotes", `The call failed with {"user":"me","password":"${V}","page":2} at once`, V],
  ["a name in JSON quotes, with blanks", `{ "api_key" : "${V}" }`, V],
  ["JSON inside JSON", `{"body":"{\\"password\\":\\"${V}\\"}"}`, V],
  ["JSON inside JSON inside JSON", `{\\\\\\"token\\\\\\":\\\\\\"${V}\\\\\\"}`, V],
  ["a name in single quotes", `{'token': '${V}'}`, V],
  ["a name in backquotes", `\`secret\`: \`${V}\``, V],
  ["an inspected object", `{ auth: { user: 'me', pass: '${V}' } }`, V],
  ["quoted words", `password: "${WORDS}"`, "violet", "harbour", "lantern"],
  ["quoted words after an equals sign", `DB_PASSWORD='${WORDS}' run`, "violet", "harbour", "lantern"],
  ["quoted words in JSON", `{"passphrase":"${WORDS}","x":1}`, "violet", "harbour", "lantern"],
  ["quoted words in JSON inside JSON", `{\\"secret\\": \\"${WORDS}\\", \\"x\\": 1}`, "violet", "harbour", "lantern"],
  ["a quote that never closes", `password="${WORDS}`, "violet", "harbour", "lantern"],
  ["an escaped quote in a value", `{"password": "abc\\"${V}", "user": "me"}`, V],
  ["three quotes", `password = """${WORDS}"""`, "violet", "harbour", "lantern"],
  ["words without quotes", `password: ${WORDS}`, "violet", "harbour", "lantern"],
  ["words without quotes in a settings file", `password = ${WORDS}`, "violet", "harbour", "lantern"],
  ["a short value", `password=${SHORT}`, SHORT],
  ["a short value and a second pair", `password=${SHORT} user=me`, SHORT],
  ["a short quoted value", `{"pwd":"${SHORT}"}`, SHORT],
  ["a short value behind a colon", `token: ${SHORT}`, SHORT],
  ["a value of three digits", "pwd=731", "731"],
  ["a value with a comma", `DB_PASSWORD=abc,${V}`, V],
  ["a value with a semicolon", `DB_PASSWORD=abc;${V}`, V],
  ["a value with an ampersand", `DB_PASSWORD=abc&${V}`, V],
  ["a value with a quote in it", `DB_PASSWORD=abc'${V}`, V],
  ["a value of signs", "password=%$#@!^", "%$#@!^"],
  ["NAME_KEY", `STORE_KEY=${V}`, V],
  ["NAME_PASS", `SMTP_PASS=${V}`, V],
  ["a name of two words", `API key: ${V}`, V],
  ["an arrow", `'password' => '${V}'`, V],
  ["a walrus", `password := "${V}"`, V],
  ["an assignment to a place", `process.env["DB_PASSWORD"] = "${V}"`, V],
  ["a comparison", `if (password === "${V}") return`, V],
  ["a comparison without quotes", `if [ $TOKEN == ${V} ]`, V],
  ["a header that is set", `req.setHeader("Authorization", "${V}")`, V],
  ["a list of names and values", `{"name":"DB_PASSWORD","value":"${V}"}`, V],
  ["a list of names and values in YAML", `- name: DB_PASSWORD\n  value: ${V}`, V],
  ["an XML element", `<password>${WORDS}</password>`, "violet", "harbour", "lantern"],
  ["the next line", `password:\n  ${V}\nafter`, V],
  ["a YAML block", `password: |\n  ${WORDS}\nafter`, "violet", "harbour", "lantern"],
  ["a list", `"tokens": ["${V}", "${V}2"]`, V],
  ["a full-width colon", `password：${V}`, V],
  ["an invisible character in the name", `pass\u200bword: ${V}`, V],
  ["an invisible character in the value", `password=ab\ufeff${V}`, V],
  ["a coloured value", `TOKEN=\u001b[32m${V}\u001b[0m`, V],
  ["printed quotes", `password=“${WORDS}” now`, "violet", "harbour", "lantern"],
  ["printed quotes around a name and its value", `“password”: “${WORDS}”`, "violet", "harbour", "lantern"],
  ["printed single quotes", `token: ‘${WORDS}’`, "violet", "harbour", "lantern"],
  ["a quoted part and more behind it", `password="ab"${V}`, V],
  ["a flag with a dash and an equals sign", `--password=${V}`, V],
  ["a flag with a dash, and a word", `job --token ${V}`, V],
  ["an access key", `AWS_SECRET_ACCESS_KEY=${V}`, V],
  ["NAME_PASS of a database", `DB_PASS=${V}`, V],
  ["a header with a key", `X-Api-Key: ${V}`, V],
  ["a colour code before the name", `\u001b[32mpassword=${V}`, V],
  ["a colour code before a short name", `done\u001b[1;32mpass=${V}`, V],
  ["a colour code before the name, without its escape character", `[32mpass=${V}`, V],
  ["a colour code before the name, written out", `\\u001b[32mpass="${V}"`, V],
  ["colour codes around the name", `\u001b[36mtoken\u001b[39m: \u001b[33m${V}\u001b[39m`, V],
  ["colour codes around the name, without their escape character", `[36mtoken[39m: [33m${V}[39m`, V],
  ["colour codes around a flag", `\u001b[36m--token\u001b[39m ${V}`, V],
  ["a colour code behind the sign", `token:\u001b[0m ${V}`, V],
  ["a token behind a colour code and a letter", `x[32m${join("gl", "pat-", V, "abcd")}`, V],
  // --- headers
  ["Authorization: token", `Authorization: token ${HEX}`, HEX.slice(0, 12), HEX.slice(-12)],
  ["Authorization: token in quotes", `curl -H "Authorization: token ${HEX}" https://example.org`, HEX.slice(0, 12), HEX.slice(-12)],
  ["Authorization: token in JSON", `{"Authorization":"token ${HEX}"}`, HEX.slice(0, 12), HEX.slice(-12)],
  ["Authorization: Bearer", `Authorization: Bearer ${V}`, V],
  ["Authorization: Basic", `authorization: Basic ${V}=`, V],
  ["Authorization with several values", `Authorization: Digest username="me", response="${V}"`, V],
  ["a header that ends in Authorization", `Proxy-Authorization: Custom a ${V}`, V],
  ["cookies", `Cookie: a=${V}1; b=${V}2; c=${V}3`, V],
  ["cookies in quotes", `curl -H 'Cookie: a=${V}1; b=${V}2' https://example.org`, V],
  ["cookies in JSON", `{"cookie":"a=${V}1; b=${V}2"}`, V],
  ["Set-Cookie", `set-cookie: sid=${V}; Path=/; HttpOnly`, V],
  ["a list of cookies", `'set-cookie': [ 'a=${V}1', 'b=${V}2' ]`, V],
  ["Bearer alone", `sent Bearer ${V}`, V],
  ["Basic alone", `sent Basic ${join("dXNl", "cjpw", "YXNz")}`, join("dXNl", "cjpw", "YXNz")],
  // --- addresses and commands
  ["the password of an address", `postgres://me:${V}@db.example.org/x`, V],
  ["an @ in the password of an address", `postgres://me:ab@${V}@db.example.org/x`, V],
  ["a slash in the password of an address", `postgres://me:ab/${V}@db.example.org/x`, V],
  ["a token as the user of an address", `https://${V}@git.example.org/o/r.git`, V],
  ["a query value", `GET https://example.org/x?access_token=${V}&page=2`, V],
  ["an encoded query value", `https://example.org/a?next=b%3Ftoken%3D${V}%26x`, V],
  ["a flag", `run --token ${V} --port 80`, V],
  ["a flag with an equals sign", `run --api-key=${V} --port 80`, V],
  ["a flag, and a value that begins with a dash", `run --password -${V} --port 80`, V],
  ["a flag, and a value that begins with equals signs", `run --password===${SHORT} --port 80`, SHORT],
  ["a flag with quoted words", `run --password "${WORDS}" --port 80`, "violet", "harbour", "lantern"],
  ["a user and password for curl", `curl -u me:${V} https://example.org`, V],
  ["a cookie for curl", `curl -b "sid=${V}" https://example.org`, V],
  // --- sentences
  ["is", `the password is ${V}`, V],
  ["is, in quotes", `the password is "${WORDS}"`, "violet", "harbour", "lantern"],
  ["no sign at all", `using token ${V} for this`, V],
  ["a name and a blank", `setx STORE_API_KEY ${V}`, V],
  ["for whom", `Password for me@example.org: ${V}`, V],
  ["an arrow in a sentence", `password -> ${V}`, V],
  ["a cell of a table", `| password | ${V} |`, V],
  ["Markdown's stars", `**Password:** ${WORDS}`, "violet", "harbour", "lantern"],
  ["words behind an equals sign", `login failed, password=${WORDS}`, "violet", "harbour", "lantern"],
  ["a PIN", "pin: 731942", "731942"],
  // --- known beginnings
  ["Invalid key sk-", `Invalid key ${join("s", "k-", V, "abcd")}`, V],
  ["sk- with a project", join("s", "k-", "proj-", run(40)), run(12)],
  ["a short sk-", `Invalid key ${join("s", "k-", V)} given`, V],
  ["a Slack token", `sent ${join("xo", "xb-", "123456", "-", V)} there`, V],
  ["a Slack app token", join("xa", "pp-", "1-A0-", V), V],
  ["an AWS key id", `key id ${join("AK", "IA", "ZQ9VXK27LM4T", "WXYZ")} is unknown`, "ZQ9VXK27LM4T"],
  ["an AWS session key id", join("AS", "IA", "ZQ9VXK27LM4T", "WXYZ"), "ZQ9VXK27LM4T"],
  ["a Slack token after a written-out line break", `first\\n${join("xo", "xb-", "123456", "-", V)}\\nlast`, V],
  ["a GitLab token", join("gl", "pat-", V, "abcd"), V],
  ["an npm token", join("np", "m_", run(36)), run(12)],
  ["a Google key", join("AI", "za", run(35)), run(12)],
  ["a Stripe key", join("s", "k_", "live_", V), V],
  ["a private key", `${join("-----BEGIN ", "RSA PRIVATE", " KEY-----")}\n${V}\n${V}2\n${join("-----END ", "RSA PRIVATE", " KEY-----")}`, V],
  ["the first part of a JWT", `got ${join("ey", "J", V)} back`, V],
  // The next ones are shorter than a long run, so that only their beginning tells what they are.
  ["a short npm token", `got ${join("np", "m_", run(24))} back`, run(12)],
  ["a short Google key", `got ${join("AI", "za", run(24))} back`, run(12)],
  ["a Google access token", `got ${join("ya", "29.", run(18))} back`, run(12)],
  ["a Hugging Face token", `got ${join("hf", "_", run(22))} back`, run(12)],
  ["a Groq key", `got ${join("gs", "k_", run(22))} back`, run(12)],
  ["an xAI key", `got ${join("xa", "i-", run(22))} back`, run(12)],
  ["a PyPI token", `got ${join("py", "pi-", run(22))} back`, run(12)],
  ["a DigitalOcean token", `got ${join("do", "p_v1_", HEX.slice(0, 18))} back`, HEX.slice(0, 12)],
  ["a Shopify token", `got ${join("shp", "at_", HEX.slice(0, 18))} back`, HEX.slice(0, 12)],
  ["a SendGrid key", `got ${join("S", "G.", run(18))} back`, run(12)],
  ["an age key", `got ${join("AGE-SECRET", "-KEY-", "1ZQ9VXK27LM4TWXYZ")} back`, "ZQ9VXK27LM4T"],
  ["a Telegram token", `got ${join("12345", "678:", run(30))} back`, run(12)],
  // --- long runs
  ["a long run", `got ${run(40)} back`, run(12)],
  ["a long run of hex", `got ${HEX} back`, HEX.slice(0, 12)],
  ["a long run with hyphens", `got ${join(run(18), "-", run(9), "_", run(16))} back`, run(9)],
];

const COMMIT = join("da10fe1c", "9227256a", "2251473b", "51ebcb92", "685f2a2e");
/** Ordinary texts: a mask changes nothing in them. */
export const PLAIN_TEXTS = [
  // --- sentences
  "The password is required for access.",
  "Tokens: how they are counted.",
  "auth: keep the session after a restart",
  "fix(secrets): read the list once (#481)",
  "Basic usage of Bearer tokens in the guide",
  "Cookies help us, a cookie banner does not.",
  "The token is 5 minutes old, the secret store is empty.",
  "Look at the key points: speed, cost and time.",
  "Unexpected token < in JSON at position 0",
  "a secretary and an author: both write",
  "Author: Jane Example",
  "Co-authored-by: Jane Example",
  // --- numbers, types and names in the place of a value
  "input tokens: 1520, output tokens: 80",
  '{"input_tokens":1520,"max_tokens":4096,"token_count":12}',
  "--max-tokens 4096 --token-file ./notes.txt",
  "function open(password: string, token?: string): void",
  '{"password":null,"token":""}',
  "TOKEN=$GITHUB_TOKEN run",
  "password: <your password>",
  "Authorization: Bearer <token>",
  "docker run -u 1000:1000 image",
  "login --password -v --verbose --token --port 80",
  '["user", "password", "token"]',
  "pass: 12, fail: 0",
  // --- paths and addresses
  "packages/core-lib/src/mask-secrets.mjs:33: a line",
  "docs/auth/login.md:12",
  "/home/runner/work/some_project2/apps/control/pages/index",
  "C:\\work\\apps\\control\\page2.tsx",
  "PWD=/home/runner/work",
  "https://example.org/a/b?page=2&status=active",
  "http://localhost:5173/@vite/client",
  "ssh://git@example.org/o/r.git",
  "content/ops-runs/daily-report/2026-12/2026-12-24-daily-report.md",
  // --- ids
  "T-0477 and SEC-55 are done, #498 is in",
  "da10fe1c9 Merge pull request #498",
  `commit ${COMMIT}`,
  `https://github.com/example/repo/commit/${COMMIT}`,
  `git show ${COMMIT.slice(0, 12)}`,
  `{"headSha":"${COMMIT}"}`,
  `uses: actions/checkout@${COMMIT}`,
  "session 5b8c1f0e-7a3d-4c2b-9e1f-0a6d2c4b8e7f",
  "release 0.66.0 on 2026-12-24 at 23:45",
  "test_a_user_can_log_in_with_2_different_factors_at_once",
  "highs_52_week.min.js",
  "rate(requests_total[5m]) and \u001b[32mok\u001b[0m in 12ms",
];

/** What a mask leaves of the secrets: "spelling: text" for each text that still shows one, or six characters of it. */
export function shownSecrets(mask, texts = SECRET_TEXTS) {
  const bad = [];
  for (const [name, text, ...secrets] of texts) {
    const masked = mask(text);
    const pieces = secrets.flatMap((s) => (s.length <= 6 ? [s] : Array.from({ length: s.length - 5 }, (_, i) => s.slice(i, i + 6))));
    if (pieces.some((p) => masked.includes(p))) bad.push(`${name}: ${masked}`);
  }
  return bad;
}
/** The ordinary texts a mask changes. */
export const changedTexts = (mask, texts = PLAIN_TEXTS) => texts.map((t) => [t, mask(t)]).filter(([t, m]) => t !== m).map(([t, m]) => `${t} -> ${m}`);

/** [name, make(n)]: texts of about n characters that a careless pattern would look at again and again. */
export const HOSTILE_TEXTS = [
  ...["token", "token=", "token:", "a.b", "password ", "passwords: a b ", "cookie: a b ", "auth: a b ", "--token ", "-key", "-u a:", "a://", "a://b:c", "a@", '"password":"', '\\"password\\":\\"', '"token",', "\\", " ", "\n", "key: '", "'", '"', "`", "eyJ-", "sk-", "xoxb-", "Bearer ", "Basic a", "password is ", "a1", "a1-", "aB3-", "a_1/", "<token>", "token: [", "[", "password: |\n", "token %3D", "value", "token value ", join("-----BEGIN ", "PRIVATE KEY-----"), "-----BEGIN ", "process.env.", "${", "commit ", "\u200b", "："]
    .map((piece) => [JSON.stringify(piece), (n) => piece.repeat(Math.ceil(n / piece.length))]),
  ["one name and a word, in one line", (n) => "password=a ".repeat(n / 11)],
  ["a quote that never closes, many times", (n) => "\"token\",'a ".repeat(n / 11)],
  ["an arrow behind a name, many times", (n) => "token->".repeat(n / 7)],
  ["a cell behind a name, many times", (n) => "token|".repeat(n / 6)],
  ["one name and many blanks", (n) => `token${" ".repeat(n)}`],
  ["one name and many line breaks", (n) => `token:${"\n".repeat(n)}`],
  ["one long name", (n) => `${"a".repeat(n)}token`],
  ["one long value", (n) => `token=${"a1".repeat(n / 2)}`],
  ["one long quote", (n) => `password="${"a ".repeat(n / 2)}`],
  ["one long list of names", (n) => `token: [${"A_AA_A".repeat(n / 6)}`],
  ["many lists of names", (n) => "token: [A_AA_AA_AA_AA_AA_A ".repeat(n / 29)],
  ["many quotes that open and one line",(n) => `'cookie: a=1 `.repeat(n / 13)],
];
/** Texts of half a megabyte in which each name looks for a quote or a line's end: a walk to the end of the text shows only at this size. */
export const LONG_TEXTS = [
  ["a name and a word, again and again", (n) => "password=a ".repeat(n / 11)],
  ["a name and a word on each line", (n) => "password: a\n".repeat(n / 12)],
  ["a header on each line", (n) => "Cookie: a\n".repeat(n / 10)],
  ["a quote that never closes", (n) => "password='none ".repeat(n / 15)],
];
/** [text, what a mask makes of it]: where the secret ends, and what is none. */
export const EXACT_TEXTS = [
  ["<password>a b</password><user>me</user>", "<password>•••</password><user>me</user>"],
  ["token:\n  zorblat\nafter", "token:\n  •••\nafter"],
  ["token:\nthe next line is a sentence", "token:\nthe next line is a sentence"],
  ["token:\n  user: me", "token:\n  user: me"],
  ["if (token === other) return;", "if (token === other) return;"],
  ["token == null", "token == null"],
  ["token: Bearer [redacted] and more", "token: Bearer [redacted] and more"],
  ["password: [redacted:token-jwt]", "password: [redacted:token-jwt]"],
  ["password=<word> --port 80", "password=<word> --port 80"],
  ["password: {{word}}", "password: {{word}}"],
  ["password=${word}", "password=${word}"],
  ["tokens: 87654321", "tokens: 87654321"],
  ["auth: keep the session", "auth: keep the session"],
  ["secrets.mjs: read the list once", "secrets.mjs: read the list once"],
  ["GET /x?token=a#b&page=2", "GET /x?token=•••&page=2"],
];
