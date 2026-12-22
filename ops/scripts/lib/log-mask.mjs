// What a background start's log never holds: secrets, in any shape known here. The child's output is cut
// into whole lines first, so a value split over two chunks is masked too.
import { StringDecoder } from 'node:string_decoder';
import { stripVTControlCharacters } from 'node:util';
import { GENERIC } from './leak-rules.mjs';
import { redactLine } from './service-supervisor.mjs';

const MASK = '<redacted>';
const VALUE = `("[^"]*"|'[^']*'|[^\\s,;\\]]+)`;
// Beyond redactLine (the role logs' masker) and the leak scan's token rules. Every repeat is bounded, so a
// long line costs linear time.
const SHAPES = [
  // A cloudflared connector token: base64 of a JSON object, with no dots, so it is not a JWT.
  [/\beyJ[A-Za-z0-9+/_=-]{12,}/g, MASK],
  // NAME_KEY=value, "SOME_PASSWORD": "value"
  [new RegExp(`\\b([A-Z][A-Z0-9_]{0,80}(?:KEY|TOKEN|SECRET|PASS|PASSWORD|PASSWD|PWD|CREDENTIALS?|COOKIE)["']?\\s{0,4}[=:]\\s{0,4})${VALUE}`, 'g'), `$1${MASK}`],
  // --token value, --api-key=value
  [new RegExp(`(--?[A-Za-z-]{0,40}(?:token|secret|password|key)(?:\\s{1,4}|=))${VALUE}`, 'gi'), `$1${MASK}`],
  [/(authorization["']?\s{0,4}[:=]\s{0,4}["']?[A-Za-z]{1,20}\s{1,4})[^\s"']+/gi, `$1${MASK}`],
  // scheme://user:password@host
  [/(\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@]{0,100}:)[^\s@/]{1,500}@/gi, `$1${MASK}@`],
];
const SECRET_NAME = /TOKEN|SECRET|PASSW|CREDENTIAL|COOKIE|BRIDGE_HEADERS|API_?KEY|PRIVATE_?KEY|_KEY$/i;

/** Values of secret-looking variables in `env`: masked wherever they appear, whatever their shape. */
export const secretValues = (env) => Object.entries(env)
  .filter(([k, v]) => SECRET_NAME.test(k) && typeof v === 'string' && v.trim().length >= 8).map(([, v]) => v.trim())
  .sort((a, b) => b.length - a.length);

export function maskLine(line, { secrets = [], roots = [] } = {}) {
  let out = stripVTControlCharacters(String(line)).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  for (const s of secrets) out = out.split(s).join(MASK);
  for (const rule of GENERIC) if (rule.secret) out = out.replace(rule.re, MASK);
  for (const [re, to] of SHAPES) out = out.replace(re, to);
  return redactLine(out, { roots });
}

export const MAX_BUFFER = 8 * 1024;

/** Feed it the chunks of one stream; it calls `emit` with each complete, masked line. */
export function lineMasker(emit, options = {}) {
  const decoder = new StringDecoder('utf8');
  let buf = '';
  let cutting = false; // inside a line that was too long: the rest of it is dropped
  let key = 0; // lines left of a private key block (bounded: a block that never ends must not end the log)
  const line = (raw) => {
    const ends = /-----END [A-Z ]{0,40}PRIVATE KEY-----/.test(raw);
    if (key) { key = ends ? 0 : key - 1; return; }
    if (/-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----/.test(raw)) { key = ends ? 0 : 120; emit('<redacted private key>'); return; }
    if (raw.trim()) emit(maskLine(raw, options));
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
