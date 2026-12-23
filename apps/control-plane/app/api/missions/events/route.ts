import path from "node:path";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { folderEvents } from "@/lib/folder-events";

export const dynamic = "force-dynamic";

/** Not the agents' presence, which is written every few seconds: components/page/use-ties.tsx asks for that by itself. */
export const GET = (req: Request) =>
  folderEvents(req, [...["missions", "roadmaps", "tasks"].map((name) => path.join(CONTENT_ROOT, name)), path.join(STATE_ROOT, "decisions")]);
