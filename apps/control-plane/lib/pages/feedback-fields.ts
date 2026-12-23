// What the Feedback list holds and what can be searched and filtered there. Client-safe; pinned by scripts/feedback-list.selftest.ts.

import type { FeedbackReport } from "@dodd/tasks/feedback";
import { FEEDBACK_KIND_NAMES } from "@/lib/feedback-words";
import { pick, search, type ListFields } from "./list-spec";

/** A report as its row needs it. The technical details are never part of the list. */
export interface ListedFeedback {
  id: string;
  title: string;
  /** Kind, who, state and time are null where the report can't be read. */
  kind: FeedbackReport["kind"] | null;
  who: "me" | "agent" | null;
  state: FeedbackReport["state"] | null;
  at: string | null;
  page: string | null;
  /** What the search reads beside the page: what happened and what was expected. */
  said: string;
}

export interface FeedbackPage {
  rows: ListedFeedback[];
}

export const STATE_WORDS: Record<FeedbackReport["state"], string> = { waiting: "Waiting", kept: "Kept" };
export const WHO_WORDS = { me: "Me", agent: "Agent" } as const;
export const UNREAD_TITLE = "A report that can't be read";

export const feedbackFields: ListFields<ListedFeedback> = {
  q: search("Search feedback", (r) => [r.said, r.page, r.id]),
  kind: pick("Kind", FEEDBACK_KIND_NAMES, (r) => r.kind ?? []),
  who: pick("Who", WHO_WORDS, (r) => r.who ?? []),
  status: pick("Status", STATE_WORDS, (r) => r.state ?? []),
};
