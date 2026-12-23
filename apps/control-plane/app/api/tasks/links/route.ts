import { loadTaskLinks } from "@/lib/pages/new-task";

export const dynamic = "force-dynamic";

// GET /api/tasks/links: the missions and the free roadmap steps that a new task can be linked to (lib/pages/new-task.ts).
export const GET = async () => Response.json(await loadTaskLinks(), { headers: { "Cache-Control": "no-store" } });
