// What the feedback routes share (docs/dashboard/feedback.md). The store is @dodd/tasks/feedback.
// Nothing here logs a report's content.

import { NextResponse } from "next/server";
import { StoreBusyError } from "@dodd/tasks";
import { FEEDBACK_LIMITS, FeedbackError, feedbackDigest, feedbackTitle, type FeedbackImage, type FeedbackReport } from "@dodd/tasks/feedback";
import { inWords } from "@/lib/data/read-error";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { makeLogger } from "@/lib/logger";
import { sniffImage } from "@/lib/project-branding";

/** A report as a route gives it: `digest` goes back as `expected` with Keep and Reject. */
export const shownReport = (report: FeedbackReport) => ({ ...report, title: feedbackTitle(report.happened), digest: feedbackDigest(report) });

/** Writing is the owner's: only the dashboard's own page. Returns the refusal, or null. */
export function notFromThePage(req: Request): NextResponse | null {
  return sameOriginBrowserRequest(req) ? null : NextResponse.json({ error: "Only the dashboard's own page can do this." }, { status: 403 });
}

export function feedbackRefusal(e: unknown): NextResponse {
  if (e instanceof StoreBusyError) return NextResponse.json({ error: "Another report is being saved. Try again." }, { status: 503 });
  if (!(e instanceof FeedbackError)) throw e;
  const status = { invalid: 400, full: 409, changed: 409, decided: 409, unavailable: 500 }[e.code];
  const why = e.code === "changed" ? { reason: e.code } : e.code === "decided" ? { reason: e.code, at: e.at } : {};
  // The code of the system is for the log.
  if (e.code === "unavailable") makeLogger("feedback").error("not read or not written", { error: e.message });
  return NextResponse.json({ error: inWords(e.message), ...why }, { status });
}

export const isImageType = (type: string | null): type is FeedbackImage["type"] =>
  type === "image/png" || type === "image/jpeg" || type === "image/webp";

/** The picture of a request, `data` in base64. Its type is read from its first bytes, never taken from the caller. */
export function feedbackPicture(input: unknown): FeedbackImage | null {
  if (input === undefined || input === null) return null;
  const refuse = (message: string) => new FeedbackError("invalid", message);
  const data = (input as { data?: unknown }).data;
  if (typeof data !== "string") throw refuse("The picture's data is missing.");
  if (data.length > Math.ceil(FEEDBACK_LIMITS.image / 3) * 4) throw refuse("The picture is larger than 5 MB.");
  const bytes = /^[A-Za-z0-9+/]+={0,2}$/.test(data) ? Buffer.from(data, "base64") : null;
  const type = bytes ? sniffImage(bytes) : null;
  if (!bytes || !isImageType(type)) throw refuse("The picture must be a PNG, JPEG or WebP image.");
  return { type, data: bytes };
}
