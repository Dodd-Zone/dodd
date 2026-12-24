// GET /api/rounds/events: says when a round or what is typed for one changed, so that an open round reads again, also in a second window.
import path from "node:path";
import { STATE_ROOT } from "@/lib/config";
import { folderEvents } from "@/lib/folder-events";

export const dynamic = "force-dynamic";

export const GET = (req: Request) => folderEvents(req, [path.join(STATE_ROOT, "decisions")], { files: /(^|[\\/])R-[0-9a-z]+(\.draft)?\.json$/ });
