// What a feedback report says, for the panel of the Review page: the same while it waits (lib/data/review-item.ts) and once it is kept
// (lib/data/review-history.ts). Pinned by scripts/review-history.selftest.ts.

import { dashboardAddress, type FeedbackReport } from "@dodd/tasks/feedback";
import { FEEDBACK_KIND_NAMES, TECHNICAL } from "@/lib/feedback-words";

export interface Fact { label: string; value: string | null; href?: string | null }
export interface Text { label: string; value: string | null; code?: boolean }

export function feedbackView({ kind, page, record: address, happened, expected, details }: Pick<FeedbackReport, "kind" | "page" | "record" | "happened" | "expected" | "details">): { facts: Fact[]; texts: Text[] } {
  return {
    facts: [{ label: "Kind", value: FEEDBACK_KIND_NAMES[kind] }, { label: "Page", value: page }, { label: "Address", value: address, href: address && dashboardAddress(address) === address ? address : null }],
    texts: [{ label: "What happened", value: happened }, { label: "What was expected", value: expected }, { label: TECHNICAL, value: details, code: true }],
  };
}
