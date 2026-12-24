// GET /api/feed/events: says when the activity log or an update receipt changed, so that the open feed reads again. Job runs are
// in a database and sessions in the agents' own folders: they come with the next read.
import path from "node:path";
import { STATE_ROOT } from "@/lib/config";
import { folderEvents } from "@/lib/folder-events";

export const dynamic = "force-dynamic";

export const GET = (req: Request) => folderEvents(req, ["activity", "updates/history", "upgrades"].map((dir) => path.join(STATE_ROOT, dir)));
