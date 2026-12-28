// Secrets in text a session writes into the workspace or its machine state (session logs, checkpoints, facts files).
//   redactSecrets  masks them: core-lib's mask-secrets.mjs, the masker of all pages and reports, with its own mark.
//   findSecrets    finds them, and its caller refuses the text. A sentence that only looks like one would then stop a
//                  whole session log, so it has rules of its own, narrower than the mask: the token shapes, and a
//                  credential's name with a value of six characters or more.
// Both import nothing else, so the plugin hooks can load this file without an install. The outward leak scan (paths,
// emails, org terms) stays in ops/scripts/lib/leak-rules.mjs; both take the token shapes from core-lib's SCAN_RULES.
import { maskSecrets } from "../../core-lib/src/mask-secrets.mjs";
import { isRedactionMark, SCAN_RULES } from "../../core-lib/src/token-shapes.mjs";

/** Token shapes, the leak scan's too, and two that only this check has. A rule with `find` is read by that scan, not by its pattern. */
export const SECRET_RULES = [
  ...SCAN_RULES,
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

/** The text with every secret replaced: [redacted:<kind>] for a known shape, [redacted] for a value behind its name. With { ids: true } a commit id behind "at" and the id of a thread stay. */
export const redactSecrets = (text, options) => maskSecrets(text, (id) => (id ? `[redacted:${id}]` : "[redacted]"), options);
