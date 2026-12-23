// The loaders of the Feedback list and of one report. A report that can't be read still has its row, so it can be rejected; a
// folder that can't be listed fails the whole read. Pinned by scripts/feedback-list.selftest.ts.

import { dashboardAddress, feedbackDigest, feedbackTitle,getFeedback, readFeedback, type FeedbackReport, type FeedbackUnread } from "@dodd/tasks/feedback";
import { STATE_ROOT } from "@/lib/config";
import { UNREAD_TITLE, type FeedbackPage, type ListedFeedback } from "./feedback-fields";
import { pageLoader } from "./page-view";
import { recordLoader } from "./record-view";

/** One report as its panel shows it. `link` is its record's address where that is a page of the dashboard: a file changed by
 *  hand can hold anything. `unread`: why it can't be read; `digest` is there where it can be rejected as it is. */
export type FeedbackRecord =
  | (FeedbackReport & { title: string; digest: string; link: string | null; unread?: undefined })
  | { id: string; title: string; unread: string; digest: string | null };

const listed = (r: FeedbackReport): ListedFeedback => ({
  id: r.id, title: feedbackTitle(r.happened), kind: r.kind, who: r.by.who, state: r.state, at: r.at, page: r.page,
  said: [r.happened, r.expected].filter(Boolean).join("\n"),
});
const listedUnread = (u: FeedbackUnread & { id: string }): ListedFeedback => ({
  id: u.id, title: UNREAD_TITLE, kind: null, who: null, state: null, at: null, page: null, said: u.reason,
});

const hasId = (u: FeedbackUnread): u is FeedbackUnread & { id: string } => Boolean(u.id);

export const loadFeedbackPage = pageLoader<FeedbackPage, []>("Feedback", { rows: [] }, () => {
  const { reports, unread } = readFeedback(STATE_ROOT);
  // The folder itself is all the page has: unread, it is no list of none, and what was read before stays on the screen.
  const lost = unread.find((u) => !u.id);
  if (lost) throw new Error(lost.reason);
  // The damaged ones first: they are few, have no time to sort by, and want to be looked at.
  return { rows: [...unread.filter(hasId).map(listedUnread), ...reports.map(listed)] };
});

export const loadFeedbackReport = recordLoader<FeedbackRecord>("Report", async (id) => {
  try {
    const report = getFeedback(STATE_ROOT, id);
    if (!report) return report;
    const link = report.record && dashboardAddress(report.record) === report.record ? report.record : null;
    return { ...report, title: feedbackTitle(report.happened), digest: feedbackDigest(report), link };
  } catch (err) {
    const found = readFeedback(STATE_ROOT).unread.find((u) => u.id === id);
    if (!found) throw err;
    return { id, title: UNREAD_TITLE, unread: found.reason, digest: found.digest ?? null };
  }
});
