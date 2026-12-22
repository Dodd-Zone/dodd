// When a step counts as proven. Pure, like waiting.ts.

/** Whether a step's note says what was checked: a `Proof:` part with text after it. A link alone is not proof:
 *  a merged pull request says the code landed, not that anyone can use it. */
export function hasProof(note: unknown): boolean {
  return typeof note === "string" && /(^|[^\p{L}\p{N}])proof:\s*\S/iu.test(note);
}
