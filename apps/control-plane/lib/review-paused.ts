// One name for one fault: while the first approval on this machine is missing, or its record is damaged, no lesson, skill, check or app goes to the
// agents. Every page that says so says it with these words. Client-safe.

export type PausedKind = "lesson" | "activation";

const WORDS: Record<PausedKind, { title: string; none: string; damaged: string; effect: string }> = {
  lesson: {
    title: "Lessons are paused on this machine", none: "No lesson is approved here yet.", damaged: "The record of approved lessons is damaged or can't be read.",
    effect: "Agents get no lesson until you approve the current set.",
  },
  activation: {
    title: "Activation is paused on this machine", none: "No skill, check or app is approved here yet.", damaged: "The record of approved skills, checks and apps is damaged or can't be read.",
    effect: "Skills, checks and apps aren't delivered until you approve the current set.",
  },
};

/** `title`: the name of the fault. `why`: what is wrong. `effect`: what it stops, and what ends it. */
export function pausedWords(kind: PausedKind, damaged: boolean): { title: string; why: string; effect: string } {
  const { title, none, damaged: broken, effect } = WORDS[kind];
  return { title, why: damaged ? broken : none, effect };
}
/** Why a lesson is not in the set of the first approval (lib/data/review-queue.ts). */
export const UNCOMMITTED = "isn't committed yet";
/** What is left for new lessons that the set leaves out, such as one that was just accepted: two approvals in Review. A commit is not one of
 *  them. `ids`: those lessons. null: nothing is left out for that reason. */
export function stepsLeft(kind: PausedKind, waiting: readonly { name: string; reason: string }[]): { ids: string[]; words: string } | null {
  const ids = kind === "lesson" ? waiting.filter((w) => w.reason === UNCOMMITTED).map((w) => w.name) : [];
  if (!ids.length) return null;
  const one = ids.length === 1;
  return { ids, words: `Two steps are left for ${one ? ids[0] : `${ids.length} new lessons`}: approve the current set here, then approve ${one ? "that lesson" : "each of them"}. No commit is needed (a lesson that is committed first is part of the set).` };
}
/** What a project says of its number of waiting items while the damaged record of approvals keeps them from being counted. */
export const NOT_COUNTED = "What waits for you can't be counted";
/** The same in one line. */
export const pausedLine = (kind: PausedKind, damaged: boolean) => { const { title, why, effect } = pausedWords(kind, damaged); return `${title}. ${why} ${effect}`; };
