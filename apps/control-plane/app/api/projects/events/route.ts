import path from "node:path";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { folderEvents } from "@/lib/folder-events";

export const dynamic = "force-dynamic";

/** What the page of a project shows: with the agents' presence, for who works on it. */
export const GET = (req: Request) =>
  folderEvents(req, [...["missions", "roadmaps", "tasks"].map((name) => path.join(CONTENT_ROOT, name)), ...["decisions", "presence"].map((name) => path.join(STATE_ROOT, name))]);
