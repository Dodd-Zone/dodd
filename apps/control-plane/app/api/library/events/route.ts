// GET /api/library/events: says when a document changed, or the names of the statuses in the task settings, so that the open Library reads again.
// POST: the next read looks at every file again. Retry asks for it, because a file that can be read again has not changed.
import { bumpContentGeneration } from "@/lib/content-watch";
import { folderEvents } from "@/lib/folder-events";
import { itemRoots } from "@/lib/scan";

export const dynamic = "force-dynamic";

export const GET = (req: Request) => folderEvents(req, itemRoots().map((r) => r.dir), { files: /\.md$|(^|[\\/])settings\.yaml$/i, wait: 2000 });

export function POST() {
  bumpContentGeneration();
  return new Response(null, { status: 204 });
}
