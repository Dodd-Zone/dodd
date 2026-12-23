import "server-only";

// What was asked, in the same words while an item waits (review-item.ts) and once it is decided (review-history.ts).
// It only reads. Pinned by scripts/review-history.selftest.ts.

import { lessonFromCandidate, type ProposalItem, type QueueItem } from "@dodd/lessons";

/** The lesson as Accept writes it, so nothing reaches agents that the owner couldn't read here. `asked`: its texts. */
export function candidateAsked(item: QueueItem) {
  const { id, fm, body } = lessonFromCandidate(item), summary = String(fm.summary);
  return { id, fm, asked: [body.includes(`\n\n${summary}\n`) ? null : summary, body] };
}

export const ideaAsked = ({ draft }: ProposalItem) => [draft.summary, draft.detail];

/** The commands of a check, one per line: a line break inside of one is written out, so it can't pass for another command. */
export const commandLines = (list: readonly { label: string; command: string }[]) => list.map((c) => `${c.label}: ${c.command.replace(/\r?\n|\r/g, "[U+000A]")}\n`).join("");
