// GET /api/inbox/events: says when a note was captured, processed, archived or deleted, so that the open Inbox reads again.
import path from "node:path";
import { CONTENT_ROOT } from "@/lib/config";
import { folderEvents } from "@/lib/folder-events";

export const dynamic = "force-dynamic";

export const GET = (req: Request) => folderEvents(req, [path.join(CONTENT_ROOT, "inbox")]);
