// What a background start's log never holds: secrets, in any shape known here. The child's output is cut
// into whole lines first, so a value split over two chunks is masked too. People share this log when
// something fails, so a doubtful value is hidden rather than kept.
import { StringDecoder } from 'node:string_decoder';
import { stripVTControlCharacters } from 'node:util';
import { maskSecrets } from '../../../packages/core-lib/src/mask-secrets.mjs';
import { GENERIC } from './leak-rules.mjs';
import { redactLine } from './service-supervisor.mjs';

const MASK = '<redacted>';
// Token shapes (GitHub, JWT, npm, Google, Slack, ...) and simple pairs are the shared maskers' work: maskSecrets,
// the leak scan's rules and redactLine, which has the GitHub and JWT shapes in a form of its own.
const RULES = GENERIC.filter((rule) => rule.secret && !['token-github', 'token-jwt'].includes(rule.id));

// A name that says its value is secret, with whatever follows it (API_KEY_OLD, passwordHash).
const NAME = '(?:token|secret|passw(?:or)?d|passphrase|credential|cookie|authorization|auth(?!or)|pass|pwd|key)[\\w-]{0,40}';
const QUOTE = `\\\\{0,8}["']`; // also escaped, in JSON inside JSON
const SEPARATOR = `(?:${QUOTE})?\\s{0,8}(?:=>|[:=])\\s{0,8}`;
// A quoted value ends at the same quote with the same number of backslashes; any other goes on to the end of
// the line, because a password can hold a comma, a semicolon or a blank.
const VALUE = `(?:(${QUOTE})(?:.*?(?<!\\\\)\\2[^\\s,}\\])]*|.*)|.+)`;

/**
 * Name-and-value shapes the shared maskers leave: [shape, pattern, replacement]. They run after those, on a
 * line redactLine has cut. Every repeat is bounded or runs to the end of the line once, so a pattern's cost
 * grows with the length of the line and not faster.
 */
export const SHAPES = [
  // A cloudflared connector token: base64 of a JSON object, with no dots, so it is not a JWT.
  ['connector token', /\beyJ[A-Za-z0-9+/_=-]{12,}/g, MASK],
  ['user:password@host', /(\b[a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/]{0,500}@/gi, `$1${MASK}@`],
  // The value ends at the next parameter, so the rest of a request line stays readable.
  ['?key=', new RegExp(`([?&#][\\w.%-]{0,60}(?:${NAME}|sig|signature|code|session|sid|jwt)=)[^&\\s]*`, 'gi'), `$1${MASK}`],
  ['--token value', new RegExp(`(--?[\\w-]{0,40}${NAME}\\s{1,8})(?:"[^"]*"?|'[^']*'?|\\S+)`, 'gi'), `$1${MASK}`],
  // With no sign between them, only what looks like a value: eight characters or more, with a digit.
  ['token value', new RegExp(`(${NAME}\\s{1,8})(?=\\S{0,200}\\d)\\S{8,}`, 'gi'), `$1${MASK}`],
  // Everything after the name, quoted or not: one header can hold several cookies.
  ['cookie:', new RegExp(`(cookie[\\w-]{0,40}${SEPARATOR}).+`, 'gi'), `$1${MASK}`],
  ['NAME_KEY=value', new RegExp(`(?<![?&#][\\w.%-]{0,60})(${NAME}${SEPARATOR})${VALUE}`, 'gi'), `$1${MASK}`],
];
// The value is on the next line: nothing after the name, an opening quote, or YAML's block sign.
const ASKS = new RegExp(`${NAME}${SEPARATOR}(?:${QUOTE}|[|>][+-]?)?\\s{0,8}$`, 'i');
// The supervisor's prefix. Lines of several processes mix, so a value belongs to the line before it of the same one.
const PREFIX = /^(?:\d{4}-\d\d-\d\dT[\d:.]{8,16}Z )?((?:\[[\w-]{1,40}\] ){0,3})/;
// A value can also stand further down: in a list, behind a sign that a shell reads on after, or cut by a line end. So a
// line is read together with those since the last one that holds a piece of such a name, or a command with a password.
const PIECE = /token|secret|pass|pwd|cookie|key|auth|credential|phrase|bearer|\bpin\b|otp|mysql|mariadb|SecureString|IDENTIFIED|(?:^|\s)-[ub]\b/i;
const GOES_ON = /^\s*(?:#|(?:[-*+]|\d{1,3}[.)])\s)|[\\^`]\s*$/;
const MAX_LINES = 40;
const MAX_CHARS = 4096;
// A quote that opens behind a name and does not close in its line.
const CUT = new RegExp(`(?:${NAME}${SEPARATOR}|-${NAME}\\s{1,8})(["'])(?:(?!\\1).)*$`, 'i');
const SECRET_NAME = /TOKEN|SECRET|PASSW|CREDENTIAL|COOKIE|BRIDGE_HEADERS|API_?KEY|PRIVATE_?KEY|_KEY$/i;

/** Values of secret-looking variables in `env`: masked wherever they appear, whatever their shape. */
export const secretValues = (env) => Object.entries(env)
  .filter(([k, v]) => SECRET_NAME.test(k) && typeof v === 'string' && v.trim().length >= 8).map(([, v]) => v.trim())
  .sort((a, b) => b.length - a.length);

const plain = (line) => stripVTControlCharacters(String(line)).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');

export function maskLine(line, { secrets = [], roots = [] } = {}) {
  let out = plain(line);
  for (const s of secrets) out = out.split(s).join(MASK);
  out = maskSecrets(out, () => MASK);
  for (const rule of RULES) out = out.replace(rule.re, MASK);
  out = redactLine(out, { roots });
  for (const [, re, to] of SHAPES) out = out.replace(re, to);
  return out;
}

/** Reads the lines of one prefix, and gives what a line shows when the ones before it are known too. */
function together() {
  let before = [];
  let height = 0; // how many lines those are when they are masked
  let others = 0; // lines since the last one with a piece of a name, without those of a list
  return (body, own) => {
    let shown = own;
    if (before.length) {
      const masked = (last) => maskSecrets([...before, last].join('\n'), () => MASK).split('\n');
      const lines = masked(body).length;
      // No line more: a value reaches from a line above into this one.
      shown = lines <= height ? MASK : masked(own).at(-1);
      height = lines;
      if (CUT.test(before.at(-1)) && /^\s*\S+\s*$/.test(body)) shown = MASK;
    }
    if (PIECE.test(body)) others = 0;
    else if (!before.length) return shown;
    else if (!GOES_ON.test(body)) others++;
    if (!before.length) height = maskSecrets(body, () => MASK).split('\n').length;
    before.push(body);
    if (others > 3 || before.length > MAX_LINES || before.reduce((sum, { length }) => sum + length, 0) > MAX_CHARS) {
      before = PIECE.test(body) ? [body] : [];
      height = 1;
    }
    return shown;
  };
}

export const MAX_BUFFER = 8 * 1024;

/** Feed it the chunks of one stream; it calls `emit` with each complete, masked line. */
export function lineMasker(emit, options = {}) {
  const decoder = new StringDecoder('utf8');
  let buf = '';
  let cutting = false; // inside a line that was too long: the rest of it is dropped
  const asked = new Set(); // prefixes whose last line ended with a secret's name
  const readers = new Map(); // for each prefix, its lines read together
  let key = 0; // lines left of a private key block (bounded: a block that never ends must not end the log)
  const line = (raw) => {
    const ends = /-----END [A-Z ]{0,40}PRIVATE KEY-----/.test(raw);
    if (key) { key = ends ? 0 : key - 1; return; }
    if (/-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----/.test(raw)) { key = ends ? 0 : 120; emit('<redacted private key>'); return; }
    const text = plain(raw), [head, prefix] = PREFIX.exec(text), body = text.slice(head.length);
    if (!body.trim()) return;
    if (!readers.has(prefix) && readers.size < 50) readers.set(prefix, together());
    // Masked by itself first: the lines above may take its name for their value, and then its own value would stay.
    const own = maskLine(body, options), shown = readers.get(prefix)?.(body, own) ?? own;
    emit(asked.delete(prefix) ? head + MASK : maskLine(shown === own ? raw : head + shown, options));
    if (asked.size < 50 && ASKS.test(body.slice(-200))) asked.add(prefix);
  };
  const push = (text) => {
    const parts = (buf + text).split(/\r\n|\n|\r(?!$)/);
    buf = parts.pop();
    for (const part of parts) {
      if (cutting) cutting = false;
      else line(part);
    }
    if (cutting) buf = buf.endsWith('\r') ? '\r' : '';
    else if (buf.length > MAX_BUFFER) {
      // Cut at a space, so no half of a value is written past its own mask.
      const at = buf.lastIndexOf(' ', MAX_BUFFER);
      line(`${at > 0 ? buf.slice(0, at) : ''} … (line cut)`);
      buf = '';
      cutting = true;
    }
  };
  return { push: (chunk) => push(decoder.write(chunk)), end: () => { push(decoder.end()); if (buf.trim() && !cutting) line(buf); buf = ''; } };
}
