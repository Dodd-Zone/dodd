// The one sentence for a dashboard that doesn't answer, on every page. A place that knows something more exact, such as that it isn't known
// whether a task was made, says that instead or in front of it. Who asks and waits: page-asks.ts and use-refresh.ts.

import { holding, kept } from "@/components/shell/not-saved";
import { inWords } from "@/lib/pages/words";

const AWAY = "Dodd isn't answering.";
const SLOW = "Dodd is slow to answer.";
export const TYPED = " What you typed is still here.";

/** Since when it only takes too long. Then it is there and busy, and to start it again would be wrong; after this long it hangs. */
let slow: number | null = null;
const HANGS_MS = 60_000;
/** What the last question to the dashboard came to: whether it ended without an answer because of the time. */
export const tookLong = (yes: boolean): void => void (slow = yes ? slow ?? Date.now() : null);

/** An update or a restart that Versions follows: then it is no fault, and nobody has to start Dodd. A restart is over soon; an update can install packages first. */
const RESTART = "The dashboard is restarting.";
let working: { words: string; until: number; followed: boolean } | null = null;
/** After Versions was left nobody asks how the update stands. An answer in between doesn't end it, so its words hold for this long after one. */
const SOON_MS = 120_000;
/** `words`: "The dashboard is restarting." They hold for `ms`, also on the next page. null: it is over. */
export const setWorking = (words: string | null, ms = 0): void => void (working = words === null ? null : { words, until: Date.now() + ms, followed: true });
/** The page that follows it was left. */
export const workLeft = (): void => {
  if (!working) return;
  working.followed = false;
  if (working.words === RESTART) working.until = Math.min(working.until, Date.now() + SOON_MS);
};
/** The dashboard has answered a page. */
export const answered = (): void => { if (working && !working.followed) working.until = Math.min(working.until, Date.now() + SOON_MS); };

/** `typed`: whether something stands on the page that somebody wrote and that is not saved. By itself it asks the forms. */
export function notAnswering(typed = holding().length > 0 || kept.size > 0): string {
  const kind = working && Date.now() < working.until ? working.words : slow !== null && Date.now() - slow < HANGS_MS ? SLOW : null;
  return `${kind ?? AWAY}${typed ? TYPED : ""}${kind ? "" : " If it doesn't come back in a minute, start Dodd again."}`;
}

/** No answer came to something that may have been done all the same. `what`: "It isn't known whether the task was created." `then`: what to do about it. */
export const notKnown = (what: string, then = "", typed = false): string => [what, notAnswering(typed), then].filter(Boolean).join(" ");

/** Whether a reason is that sentence. */
export const isAway = (why: string): boolean => why.startsWith(AWAY) || why.startsWith(SLOW) || Boolean(working && why.startsWith(working.words));

/** Why something could not be done or read, in words. A browser's own for "no answer" are "Failed to fetch" and the like, and the file system has its codes. */
export const whyNot = (err: unknown): string => (err instanceof TypeError ? notAnswering() : inWords((err as Error).message));
