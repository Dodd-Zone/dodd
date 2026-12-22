// GET /api/library/events: says when a document changed, so that the open Library reads again.
import { folderEvents } from "@/lib/folder-events";
import { itemRoots } from "@/lib/scan";

export const dynamic = "force-dynamic";

export const GET = (req: Request) => folderEvents(req, itemRoots().map((r) => r.dir), { files: /\.md$/i, wait: 2000 });
