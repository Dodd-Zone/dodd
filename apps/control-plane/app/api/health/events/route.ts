// GET /api/health/events: says when something under content/ changed, so that the open Health page reads again. A folder counts too:
// a session without a summary is one. Health opens some files at every read, which Windows reports like a change: there
// `moved` tells them apart. Elsewhere the page must also follow when the watcher of the scans has stopped, as it does at a locked folder.
import { CONTENT_ROOT } from "@/lib/config";
import { lastContentChange } from "@/lib/content-watch";
import { folderEvents } from "@/lib/folder-events";

export const dynamic = "force-dynamic";

export const GET = (req: Request) => folderEvents(req, [CONTENT_ROOT], { files: /\.(md|ya?ml|json)$|(^|[\\/])[^.\\/]+$/i, wait: 2000, moved: process.platform === "win32" ? lastContentChange : undefined });
