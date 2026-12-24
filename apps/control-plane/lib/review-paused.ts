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
/** What a project says of its number of waiting items while the damaged record of approvals keeps them from being counted. */
export const NOT_COUNTED = "What waits for you can't be counted";
/** The same in one line. */
export const pausedLine = (kind: PausedKind, damaged: boolean) => { const { title, why, effect } = pausedWords(kind, damaged); return `${title}. ${why} ${effect}`; };
