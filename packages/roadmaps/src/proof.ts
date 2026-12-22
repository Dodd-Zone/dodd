// When a step counts as proven. Pure, like waiting.ts.

const DENIED = /^(?:no|not|needs?|without|missing|lacks|awaiting)\s/iu;
/** A placeholder instead of what was checked. "Pending release" is one; "TODO page shows 3 rows, opened it" is not. */
const EMPTY = /^(?:(?:none|nothing|n\/a)(?: yet)?|(?:tbd|todo|pending)(?:\s+\S+){0,3}|not (?:yet|done|checked|tested|tried|run)\b.*|[-–—?.]+)[\s.;!]*$/iu;

/** Whether a step's note says what was checked: a `Proof:` part with text after it. Each `Proof:` is read on its
 *  own, so an early "Proof: pending release" doesn't hide a later real one. "No proof: ..." and "Proof: none yet"
 *  say the opposite. A link alone is not proof: a merged pull request says the code landed, not that anyone can
 *  use it. */
export function hasProof(note: unknown): boolean {
  if (typeof note !== "string") return false;
  const parts = [...note.matchAll(/(?:^|[^\p{L}\p{N}])(\p{L}+\s+)?proof:/giu)];
  return parts.some((m, i) => {
    const what = note.slice(m.index + m[0].length, parts[i + 1]?.index).trim().split("\n")[0].trim();
    return what !== "" && !DENIED.test(m[1] ?? "") && !EMPTY.test(what);
  });
}
