import path from "node:path";
import { reportFile } from "@/app/projects/[key]/tabs/custom/load";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { folderEvents } from "@/lib/folder-events";

export const dynamic = "force-dynamic";

/** What the page of a project shows: with the agents' presence, for who works on it, and the file of the report that is open (`key`, `tab`). */
export const GET = (req: Request) => {
  const query = new URL(req.url).searchParams;
  return folderEvents(req, [...["missions", "roadmaps", "tasks"].map((name) => path.join(CONTENT_ROOT, name)), ...["decisions", "presence"].map((name) => path.join(STATE_ROOT, name))], { file: reportFile(query.get("key") ?? "", query.get("tab") ?? "") });
};
