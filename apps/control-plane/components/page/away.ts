// The one sentence for a dashboard that doesn't answer, on every page. A place that knows something more exact, such as that it isn't known
// whether a task was made, says that instead or in front of it. Who asks and waits: page-asks.ts and use-refresh.ts.

import { holding, kept } from "@/components/shell/not-saved";
import { inWords } from "@/lib/pages/words";

const AWAY = "Dodd isn't answering.";

/** An update or a restart that Versions follows: then it is no fault, and nobody has to start Dodd. */
let working: { words: string; until: number } | null = null;
/** `words`: "The dashboard is restarting." They hold for `ms`, also on the next page. null: it is over. */
export const setWorking = (words: string | null, ms = 0): void => void (working = words === null ? null : { words, until: Date.now() + ms });

/** `typed`: whether something stands on the page that somebody wrote and that is not saved. By itself it asks the forms. */
export function notAnswering(typed = holding().length > 0 || kept.size > 0): string {
  const kind = working && Date.now() < working.until ? working.words : null;
  return `${kind ?? AWAY}${typed ? " What you typed is still here." : ""}${kind ? "" : " If it doesn't come back in a minute, start Dodd again."}`;
}

/** Whether a reason is that sentence. */
export const isAway = (why: string): boolean => why.startsWith(AWAY) || Boolean(working && why.startsWith(working.words));

/** Why something could not be done or read, in words. A browser's own for "no answer" are "Failed to fetch" and the like, and the file system has its codes. */
export const whyNot = (err: unknown): string => (err instanceof TypeError ? notAnswering() : inWords((err as Error).message));
