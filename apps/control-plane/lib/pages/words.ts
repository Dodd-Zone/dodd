// Words that more than one page's lines and alerts need. Pure; pinned by scripts/projects-list.selftest.ts and scripts/project-page.selftest.ts.

import type { WaitingKind } from "@/lib/review-queue";
import type { PageError } from "./page-view";
import type { ListedProject } from "./projects";

/** The first names of what is meant: "OLD, MISC and 2 more". */
export function firstNames(names: readonly string[], most = 3): string {
  const more = names.length - most;
  return more > 0 ? `${names.slice(0, most).join(", ")} and ${more} more` : names.join(", ");
}

const MEANS: Record<string, string> = {
  ENOSPC: "the disk is full", EDQUOT: "the disk is full", EROFS: "the disk can only be read", EBUSY: "another program holds the file",
  EACCES: "the system does not allow it", EPERM: "the system does not allow it", ENOENT: "a file or folder is missing", ENOTDIR: "a file stands where a folder should be", EISDIR: "a folder stands where a file should be",
};
/** A message of the file system as the reason of a failure: what it means, and its code for whoever looks for it. Any other text stays. */
export const inWords = (reason: string) => reason.replace(/^(E[A-Z]{3,}): .*/s, (_, code: string) => (MEANS[code] ? `${MEANS[code]} (${code})` : `the system says ${code}`));

/** The fault of a project file as the owner needs it: which file, and what to do. Any other text stays. */
export const projectFileFault = (reason: string) => reason.replace(/^Project manifest (.+) is invalid\.$/, "$1 has a mistake in it. Correct the file, then retry.");

/** A sentence that says a fault and what is missing for it. */
const FAULT = /^(.+? can't be (?:read|used)(?: in full)?), so (.+)$/s;
/**
 * Each name once, with all that is missing for it: the fault is said first and not again. "1 task file can't be read. What is due may be missing."
 * A sentence that names something of its own ("The roadmap plan can't be …") stays whole, so nothing that has to be corrected is left out.
 */
export function eachOnce(unread: readonly PageError[]): PageError[] {
  const by = new Map<string, string[]>();
  for (const { name, reason } of unread) {
    const said = by.get(name) ?? [], [, fault, lack] = FAULT.exec(reason) ?? [];
    const known = fault && lack && said.length && (/^(?:An? |The (?:tasks|task settings|questions|roadmaps) )/.test(fault) || said.some((s) => s.startsWith(fault)));
    const words = known ? lack[0]!.toUpperCase() + lack.slice(1) : reason;
    if (!said.includes(words)) said.push(words);
    by.set(name, said);
  }
  // A program's own words can end in a colon, before a line that isn't shown.
  return [...by].map(([name, said]) => ({ name, reason: said.map((s) => s.replace(/[\s:;,]+$/, "")).map((s, i) => (i < said.length - 1 && !/[.!?]$/.test(s) ? `${s}.` : s)).join(" ") }));
}

/** What is said when the dashboard answers with an error that has no words of its own. */
export const answeredWith = (status: number): string => `The dashboard answered with an error (${status}).`;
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
