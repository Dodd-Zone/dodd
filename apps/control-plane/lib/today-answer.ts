// Answering a question from Today (owner decision Q91): a short question keeps
// its answers as one-tap buttons with a 5-second Undo; a longer one opens in a
// sheet first. Plain functions, so the server, the client and the selftest
// share one rule (components/today/AnswerUndo.tsx holds the behaviour).

import type { AttentionAction } from "@/lib/attention-actions";

/** How long an answer waits before it is sent; Undo takes it back inside this window. */
export const UNDO_MS = 5_000;

/** The most options a one-tap question has, and how long each may be. */
const SHORT_MAX_OPTIONS = 3;
const SHORT_MAX_CHARS = 24;
const SHORT_MAX_WORDS = 4;

/** A question's answer buttons: its options, without Other... (free text) and Dismiss (withdraw). */
export const answersOf = (actions: AttentionAction[]) => actions.filter((a) => a.post && !a.input && /\/answer$/.test(a.post.url));

/** Short: two or three options (one is allowed) of a few words each. */
export function isShortAnswer(labels: string[]): boolean {
  if (!labels.length || labels.length > SHORT_MAX_OPTIONS) return false;
  return labels.every((l) => {
    const t = l.trim();
    return t.length > 0 && t.length <= SHORT_MAX_CHARS && t.split(/\s+/).length <= SHORT_MAX_WORDS;
  });
}

/** The decision id a question's buttons post to (/api/decisions/<id>/answer), or null. */
export function decisionIdOf(actions: AttentionAction[]): string | null {
  for (const a of actions) {
    const m = /^\/api\/decisions\/([^/]+)\/(?:answer|withdraw)$/.exec(a.post?.url ?? "");
    if (m) return decodeURIComponent(m[1]);
  }
  return null;
}
