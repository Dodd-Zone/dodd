// What the kinds of a feedback report are called, on every page that shows one. Client-safe.

import type { FeedbackReport } from "@dodd/tasks/feedback";

export const FEEDBACK_KIND_NAMES: Record<FeedbackReport["kind"], string> = {
  "looks-wrong": "Looks wrong", "doesnt-work": "Doesn't work", confusing: "Confusing", missing: "Missing", idea: "Idea",
};
