// When a step counts as proven. Pure, like waiting.ts.

const DENIED = /^(?:no|not|needs?|without|missing|lacks|awaiting)\s/iu;
/** Placeholders instead of what was checked. */
const NOTHING = /^(?:no|none|nothing|n\/a|missing|unknown|tbd|todo)(?: yet)?[\s.;!]*$/iu;
const NOT_YET = /^(?:not|never) (?:yet|done|run|checked|tested|tried|opened|merged|released|installed|deployed|shipped|verified|proven|needed|available)\b/iu;
/** "Pending release of 0.64.1" waits for the check; "Pending tab shows 3 rows" and "TODO page: opened it" are one. */
const LATER = /^(?:tbd|todo|pending|awaiting|waiting|missing|needs?)\b/iu;
const SEEN = /(?<!\bbe )\b(?:shows?|showed|saw|opened|checked|tested|tried|ran|pass|passes|passed|works|worked|\d+ of \d+)\b/iu;

/** Whether the text after one `Proof:` says what was checked. Markdown and links are left out first. */
function saysWhat(text: string): boolean {
  const what = text.replace(/https?:\/\/\S+/giu, " ").replace(/[*_`~>#]/gu, "").trim().split("\n")[0].trim();
  if (!/[\p{L}\p{N}]/u.test(what)) return false;
  return !NOTHING.test(what) && !NOT_YET.test(what) && (!LATER.test(what) || SEEN.test(what));
}

/** Whether a step's note says what was checked: a `Proof:` part with text after it. Each `Proof:` is read on its
 *  own, so an early "Proof: pending release" doesn't hide a later real one. "No proof: ..." and "Proof: none yet"
 *  say the opposite. A link alone is not proof: a merged pull request says the code landed, not that anyone can
 *  use it. */
export function hasProof(note: unknown): boolean {
  if (typeof note !== "string") return false;
  const parts = [...note.matchAll(/(?:^|[^\p{L}\p{N}])(\p{L}+\s+)?proof:/giu)];
  return parts.some((m, i) => !DENIED.test(m[1] ?? "") && saysWhat(note.slice(m.index + m[0].length, parts[i + 1]?.index)));
}
