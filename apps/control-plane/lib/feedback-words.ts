// What the kinds of a feedback report are called, on every page that shows one. Client-safe.

import type { FeedbackReport } from "@dodd/tasks/feedback";

/** The text of a report that only a repair needs: the panel folds it. */
export const TECHNICAL = "Technical details";

export const FEEDBACK_KIND_NAMES: Record<FeedbackReport["kind"], string> = {
  "looks-wrong": "Looks wrong", "doesnt-work": "Doesn't work", confusing: "Confusing", missing: "Missing", idea: "Idea",
};
