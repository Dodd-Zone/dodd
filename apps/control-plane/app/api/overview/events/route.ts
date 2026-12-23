// GET /api/overview/events: says when a task, a roadmap, a question or the activity log changed, so that the open Overview reads again.
import path from "node:path";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { folderEvents } from "@/lib/folder-events";

export const dynamic = "force-dynamic";

export const GET = (req: Request) =>
  folderEvents(req, [path.join(CONTENT_ROOT, "tasks"), path.join(CONTENT_ROOT, "roadmaps"), path.join(STATE_ROOT, "decisions"), path.join(STATE_ROOT, "activity")]);
