import path from "node:path";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { folderEvents } from "@/lib/folder-events";

export const dynamic = "force-dynamic";

export const GET = (req: Request) =>
  folderEvents(req, [path.join(CONTENT_ROOT, "roadmaps"), path.join(CONTENT_ROOT, "tasks"), path.join(STATE_ROOT, "decisions"), path.join(STATE_ROOT, "presence")]);
