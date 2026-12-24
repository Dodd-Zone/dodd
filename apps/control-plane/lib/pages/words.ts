// Words that more than one page's lines and alerts need. Pure; pinned by scripts/projects-list.selftest.ts and scripts/project-page.selftest.ts.

import type { WaitingKind } from "@/lib/review-queue";
import type { ListedProject } from "./projects";

/** The first names of what is meant: "OLD, MISC and 2 more". */
export function firstNames(names: readonly string[], most = 3): string {
  const more = names.length - most;
  return more > 0 ? `${names.slice(0, most).join(", ")} and ${more} more` : names.join(", ");
}

/** "1 task", "2 tasks". */
export const counted = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** A number that something may be missing from (`short`) reads "3+". A 0 like that is not known: "at least none" says nothing. */
export const numberIn = (count: number | null, short: boolean | undefined) => ({ count: short && !count ? null : count, atLeast: short });
/** The numbers of a project's row, the same on Overview and in the Projects list. */
export const rowNumbers = (p: Pick<ListedProject, "open" | "overdue" | "dueToday" | "decisions" | "atLeast" | "tasksUnread">) =>
  ({ open: numberIn(p.open, p.tasksUnread), overdue: numberIn(p.overdue, p.tasksUnread), dueToday: numberIn(p.dueToday, p.tasksUnread), decisions: numberIn(p.decisions, p.atLeast) });

/** The id in the address of a record's own page. Next hands it over as it stands there: "%20" for a space. */
export function idOf(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part; // not an encoding: the record is then missing under this name
  }
}

const NOUN: Record<WaitingKind, string> = { owner: "action", question: "question", candidate: "lesson", lesson: "lesson", update: "update", activation: "approval", proposal: "idea", inbound: "request", feedback: "feedback" };
/** What one item of a kind is called; "other" for a kind this version doesn't know. */
export const nounOf = (kind: string): string => NOUN[kind as WaitingKind] ?? "other";
/** "2 lessons", "2 feedback". */
export const countedNoun = (n: number, noun: string): string => counted(n, noun, ["feedback", "other"].includes(noun) ? noun : undefined);

/** "1 question · 1 lesson". Nothing where these are not the items that were counted. */
export function waitingWords(waiting: readonly { kind: WaitingKind }[], count: number | null | undefined): string {
  if (!count || waiting.length !== count) return "";
  const kinds = new Map<string, number>();
  for (const { kind } of waiting) kinds.set(nounOf(kind), (kinds.get(nounOf(kind)) ?? 0) + 1);
  return [...kinds].map(([noun, n]) => countedNoun(n, noun)).join(" · ");
}
