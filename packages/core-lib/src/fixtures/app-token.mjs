// Made-up tokens: GitHub app tokens in the current format, a classic one and a JWT, joined from parts so that no scanner reads this
// file as holding one, and the texts every mask and scan is checked with (the self-tests of
// token-shapes, outcomes, lessons, the leak rules, the service supervisor and the council reporter).

const PREFIX = ["gh", "s_", "1234567", "_"].join("");
const JWT = [["ey", "JfakeHeader-Zq01"], ["ey", "JfakePayload_Xw23-Vu45"], ["fake", "Signature-Ts67_Rq89"]].map((p) => p.join(""));
const LONG = [["ey", "J", "fH0-".repeat(9)], ["ey", "J", "fP1_".repeat(60)], ["fS2-".repeat(85)]].map((p) => p.join(""));

export const APP_TOKEN = PREFIX + JWT.join(".");
/** As long as a real one. */
export const LONG_APP_TOKEN = PREFIX + LONG.join(".");
/** Three dotted parts that do not start like a JWT: only the loose setting takes them, since names look the same. */
export const PLAIN_APP_TOKEN = `${PREFIX}${["fakeAlpha-Zq01", "fakeBeta_Xw23", "fakeGamma-Ts67"].join(".")}`;

/** The other two shapes: a GitHub token of letters and digits only, and a JWT by itself. */
export const CLASSIC_TOKEN = ["gh", "p_", "fakeClassic0123Zq45Xw67Vu89Ts01Rq23Pn"].join("");
export const JWT_TOKEN = JWT.join(".");
export const TOKENS = [["short app", APP_TOKEN], ["long app", LONG_APP_TOKEN], ["classic", CLASSIC_TOKEN], ["JWT", JWT_TOKEN]];
export const LOOSE_TOKENS = [...TOKENS, ["plain app", PLAIN_APP_TOKEN]];

/** [name, text] around one token. None of the words around it makes a mask act by itself. */
export const around = (token) => [
  ["alone", token],
  ["between words", `gave ${token} back`],
  ["in double quotes", `{"value":"${token}"}`],
  ["in single quotes", `run '${token}' now`],
  ["in backquotes", `run \`${token}\` now`],
  ["in escaped quotes", `{\\"value\\":\\"${token}\\"}`],
  ["after a colour code", `first \u001b[32m${token}\u001b[0m last`],
  ["after a long colour code", `first \u001b[1;38;2;255;128;64;48;2;100;120;140m${token}\u001b[0m last`],
  ["after a written-out colour code", `first \\u001b[1;32m${token}\\u001b[0m last`],
  ["after a written-out line break", `first\\n${token}\\nlast`],
  ["after a written-out tab", `first\\t${token}\\tlast`],
  ["as the password of a URL", ["https://x-access:", token, "@", "git.example.org/o/r.git"].join("")],
  ["as a query value", `https://git.example.org/a?v=${token}&x=1`],
  ["as an encoded query value", `https://git.example.org/a?v%3D${token}%26x`],
  ["as a path segment", `https://git.example.org/a/${token}/b`],
  ["at the end of a sentence", `It printed ${token}.`],
  ["before a comma", `It printed ${token}, then stopped`],
  ["in brackets", `see [the value](${token})`],
  ["in angle brackets", `see <${token}>`],
];

/** [name, text]: a credential-named value that holds the token and more ("hunter..."), all of it to be masked. */
export const besideToken = (token) => [
  ["after a colon", `password=${token}:hunter2secret9`],
  ["after a slash", `password: ${token}/hunter`],
  ["on the next written-out line", `{"env":"GH_TOKEN=${token}\\nDB_PASSWORD=hunter2secret9\\n"}`],
  ["in a sentence", `the password is ${token}:hunter`],
  ["before the token", `the password is hunter-${token}`],
];

/** The token cut after each character of its value, from the first that says it is a JWT, or `more` later. */
export const cuts = (token, more = 0) => {
  const from = PREFIX.length + 3 + more;
  return Array.from({ length: token.length - from + 1 }, (_, i) => token.slice(0, from + i));
};

/** The six-character pieces of the token's value that a text still shows. */
export function leftOf(token, text) {
  const value = token.slice(token.startsWith(PREFIX) ? PREFIX.length : 4);
  const pieces = new Set();
  for (let i = 0; i + 6 <= value.length; i++) if (text.includes(value.slice(i, i + 6))) pieces.add(value.slice(i, i + 6));
  return [...pieces];
}

/** The cases a mask leaves a piece of a token in: every text around each token, and each cut. */
export function unmasked(mask, tokens = TOKENS) {
  const bad = [];
  for (const [kind, token] of tokens) {
    for (const [name, text] of around(token)) if (leftOf(token, mask(text)).length) bad.push(`${kind} ${name}: ${mask(text)}`);
  }
  for (const cut of cuts(APP_TOKEN)) for (const text of [`gave ${cut}`, `gave ${cut}…`, `gave ${cut}... more`]) if (leftOf(APP_TOKEN, mask(text)).length) bad.push(`cut at ${cut.length}: ${mask(text)}`);
  return bad;
}
