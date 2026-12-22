// Secret shapes for text a session writes into the workspace or its machine state (session
// logs, checkpoints, facts files): the leak scan's secret rules (ops/scripts/lib/leak-rules.mjs,
// GENERIC with secret: true) plus a few common key shapes. The JWT and GitHub shapes come from
// core-lib's token-shapes.mjs, which imports nothing; the others are inline, so the plugin hooks can
// load this with no heavy imports. The outward leak scan (paths, emails, org terms) stays in
// leak-rules.mjs; this file is only about credentials.
import { isRedactionMark, replaceTokens, TOKEN_RULES } from "../../core-lib/src/token-shapes.mjs";

/** Token shapes: a match is a secret, whatever surrounds it. A rule with `find` is read by that scan, not by its pattern. */
export const SECRET_RULES = [
  ...TOKEN_RULES,
  { id: "token-slack", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { id: "token-aws", re: /\bAKIA[0-9A-Z]{16}\b/g },
  { id: "token-openai-anthropic", re: /\bsk-(?:ant-)?[A-Za-z0-9_-]{24,}/g },
  { id: "private-key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { id: "token-gitlab", re: /\bglpat-[A-Za-z0-9_-]{16,}/g },
  { id: "token-npm", re: /\bnpm_[A-Za-z0-9]{30,}/g },
  { id: "token-stripe", re: /\b(?:(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{8,})/g },
  { id: "token-google", re: /\bAIza[0-9A-Za-z_-]{30,}/g },
  { id: "token-telegram", re: /(?<!\d)\d{8,10}:[A-Za-z0-9_-]{30,}/g },
  // Bearer and Basic credentials (a digit in the value keeps ordinary prose such as "Basic usage" out).
  { id: "authorization", re: /\b(?:Bearer|Basic)\s+(?=[A-Za-z._~+/=-]*\d)[A-Za-z0-9._~+/=-]{8,}/g },
  // scheme://user:password@host
  { id: "url-userinfo", re: /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/@:]+:[^\s/@]+@/gi },
];

/** `key = value` / `"key": "value"` pairs whose key names a credential. A value that is a
 *  placeholder (<...>, $VAR, ${VAR}, ***, [redacted...], xxx) is not a finding. */
export const KEY_VALUE_RE = /((?:^|[\s{,"'?&])(?:[A-Za-z_]*?)(?:token|secret|password|passwd|pwd|api[_-]?key|authorization|cookie)["']?\s*[:=]\s*["']?(?:(?:Bearer|Basic|Token)\s+)?)([^\s"',;}{&]{6,})/gi;
// "the password is hunter2": a credential word, "is/was/are", then a value that has a digit (so "the password is
// required" is prose, not a finding) or a mark a token rule left in it.
const IS_VALUE_RE = /\b((?:token|secret|password|passwd|pwd|passphrase|api[_-]?key)s?\s+(?:is|was|are)\s+["']?)(?=[^\s"',;}{&]*(?:\d|\[redacted))([^\s"',;}{&]{6,})/gi;

/** Fold compatibility forms (the full-width colon) and drop invisible characters that split a keyword. */
const normalizeForScan = (text) => String(text ?? "").normalize("NFKC").replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "");
const PLACEHOLDER_RE = /^(?:<[^>]*>?|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|\*{3,}.*|x{3,}|\.{3,}|null|none|undefined|true|false|example\S*|your[_-]?\S*|changeme)$/i;
const isPlaceholder = (value) => PLACEHOLDER_RE.test(value) || isRedactionMark(value);

/**
 * Findings in a text: [{ rule, line, kind }] where kind is "secret" (a token shape) or
 * "key-value" (a credential-named key with a real-looking value). Never the value.
 */
export function findSecrets(text) {
  const out = [];
  const lines = normalizeForScan(text).split(/\r?\n/);
  lines.forEach((l, i) => {
    for (const r of SECRET_RULES) {
      r.re.lastIndex = 0;
      if (r.find ? r.find(l).length : r.re.test(l)) out.push({ rule: r.id, line: i + 1, kind: "secret" });
    }
    KEY_VALUE_RE.lastIndex = 0;
    for (const m of l.matchAll(KEY_VALUE_RE)) if (!isPlaceholder(m[2])) out.push({ rule: "credential-key-value", line: i + 1, kind: "key-value" });
    IS_VALUE_RE.lastIndex = 0;
    for (const m of l.matchAll(IS_VALUE_RE)) if (!isPlaceholder(m[2])) out.push({ rule: "credential-key-value", line: i + 1, kind: "key-value" });
  });
  return out;
}

/** The text with every finding replaced by [redacted:<rule>]. */
export function redactSecrets(text) {
  const original = String(text ?? "");
  // Text with a folded or hidden form of a secret is redacted from its normalized form; text with
  // nothing to find keeps its exact bytes.
  const folded = normalizeForScan(original);
  let s = folded !== original && findSecrets(original).length ? folded : original;
  s = replaceTokens(s, (id) => `[redacted:${id}]`);
  for (const r of SECRET_RULES) if (!r.find) s = s.replace(r.re, r.id === "url-userinfo" ? (m) => `${m.slice(0, m.indexOf("://") + 3)}[redacted:url-userinfo]@` : `[redacted:${r.id}]`);
  // A private key's body after its BEGIN line.
  s = s.replace(/\[redacted:private-key\][\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[redacted:private-key]");
  s = s.replace(KEY_VALUE_RE, (all, keep, value) => (isPlaceholder(value) ? all : `${keep}[redacted]`));
  return s.replace(IS_VALUE_RE, (all, keep, value) => (isPlaceholder(value) ? all : `${keep}[redacted]`));
}
