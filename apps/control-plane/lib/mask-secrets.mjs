// Text of a session that reaches a page can hold a secret (cat .env, curl
// headers, env dumps, a pasted key), so values that look secret are masked: the
// value after a token / secret / password / cookie / key name, a Bearer or Basic
// credential, a GitHub token, a JWT (one part of it is enough here), and long
// base64 or hex runs.
// Hyphenated slugs and UUIDs are left alone (the hyphens break the run).
// Plain ESM: the session readers in scripts/ use it under bare node.

import { replaceTokens } from "@dodd/core-lib/token-shapes";

// A name is looked at once, from its first character: a start at every word inside it would take the square of a
// text's length, minutes for a megabyte in one piece.
const SECRET_KV = /(?<![\w.-])(?=[\w.-]*(?:token|secret|passw(?:or)?d|pwd|cookie|api[_-]?key|private[_-]?key|auth|bearer|credential))([\w.-]+)(\s*[=:]\s*)(["']?)([^\s"',;&]{6,})/gi;
const SECRET_SCHEME = /\b(Bearer|Basic)\s+[\w.~+\/=-]{8,}/gi;
const SECRET_JWT = [{ id: "token-jwt", re: /\beyJ[\w-]{8,}(?:\.[\w-]+){0,2}/g }];
const SECRET_RUN = /[A-Za-z0-9+\/=_]{32,}/g;

export function maskSecrets(text) {
  // Scheme first: "Authorization: Bearer x" would otherwise mask only "Bearer".
  const named = String(text)
    .replace(SECRET_SCHEME, "$1 •••")
    .replace(SECRET_KV, "$1$2$3•••");
  return replaceTokens(named, () => "•••", { also: SECRET_JWT })
    .replace(SECRET_RUN, (run) => (/[0-9]/.test(run) && /[A-Za-z]/.test(run) ? "•••" : run));
}
