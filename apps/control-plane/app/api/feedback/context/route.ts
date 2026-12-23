// GET /api/feedback/context — { dodd, system, packs }: what the "Technical details" of a new report start
// with (docs/dashboard.md, "Feedback"). Nothing in it names a person, a folder, a task or a project.

import { NextResponse } from "next/server";
import { feedbackContext } from "@/lib/data/feedback-context";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(feedbackContext(), { headers: { "Cache-Control": "no-store" } });
}
