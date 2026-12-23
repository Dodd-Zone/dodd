// GET /api/tasks/usage — how the tasks use the task settings (TaskUsage in @dodd/tasks):
// tasks per status and priority, statuses and project labels the settings don't know,
// tasks without a project, and in `unread` every source that could not be read.

import { NextResponse } from "next/server";
import { loadTaskUsage } from "@/lib/data/task-usage";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(loadTaskUsage(), { headers: { "cache-control": "no-store" } });
}
