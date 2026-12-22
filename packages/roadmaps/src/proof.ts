// When a step counts as proven. Pure, like waiting.ts.

const DENIED = /^(?:no|needs?|without|missing|lacks|awaiting)\s/iu;
const EMPTY = /^(?:(?:none|nothing)(?: yet)?[\s.]*$|(?:tbd|todo|pending)\b|n\/a\b)/iu;

/** Whether a step's note says what was checked: a `Proof:` part with text after it. "No proof: ..." and
 *  "Proof: none yet" say the opposite. A link alone is not proof: a merged pull request says the code landed,
 *  not that anyone can use it. */
export function hasProof(note: unknown): boolean {
  if (typeof note !== "string") return false;
  for (const [, before = "", what] of note.matchAll(/(?:^|[^\p{L}\p{N}])(\p{L}+\s+)?proof:\s*(\S[^\n]*)/giu)) {
    if (!DENIED.test(before) && !EMPTY.test(what)) return true;
  }
  return false;
}
