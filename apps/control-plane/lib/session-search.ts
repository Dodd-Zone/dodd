// The words of a session search: what a typed text asks the index for, and the
// short piece of a message shown with a hit. Pure; the index itself is
// lib/data/session-index.ts.

import { maskSecrets } from "@/lib/mask-secrets.mjs";

const MAX_QUERY = 200;
/** What the index keeps as part of a word (the tokenizer in scripts/sessions-index.cjs): letters, numbers, emoji. */
const WORD = /[\p{L}\p{N}\p{Co}\p{So}]/u;
/** Without the half of an emoji that a cut leaves over. */
const whole = (text: string) => text.replace(/[\ud800-\udfff]/gu, "");

/** The typed words. Signs are no syntax: a piece without a letter, a number or an emoji asks for nothing. */
export function searchTerms(typed: string): string[] {
  // eslint-disable-next-line no-control-regex
  return whole(typed.slice(0, MAX_QUERY)).replace(/[\u0000-\u001f]/g, " ").split(/\s+/).filter((t) => WORD.test(t));
}

/** The index query: every word must be in the message, each by its beginning. A quoted string is plain text to FTS5. */
export function matchQuery(terms: string[]): string {
  return terms.map((t) => `"${t.replaceAll('"', '""')}"*`).join(" AND ");
}

const EXCERPT_BEFORE = 60;
const EXCERPT_LENGTH = 220;
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A short piece of a message around the first word found, on one line and with secrets masked. */
export function excerptOf(message: string, terms: string[]): string {
  const text = maskSecrets(message).replace(/\s+/g, " ").trim();
  let at = -1;
  for (const term of terms) {
    const found = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(term)}`, "iu").exec(text)?.index ?? -1;
    if (found !== -1 && (at === -1 || found < at)) at = found;
  }
  // Not found as typed (an accent, a sign between the words): the message from its beginning.
  let from = Math.max(0, at - EXCERPT_BEFORE);
  if (from > 0) {
    const space = text.indexOf(" ", from);
    if (space !== -1 && space < at) from = space + 1;
  }
  const piece = whole(text.slice(from, from + EXCERPT_LENGTH)).trim();
  return `${from > 0 ? "…" : ""}${piece}${from + EXCERPT_LENGTH < text.length ? "…" : ""}`;
}
