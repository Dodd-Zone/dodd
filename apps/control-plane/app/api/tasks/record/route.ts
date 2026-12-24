import { recordRoute } from "@/lib/pages/record-view";
import { loadTask } from "@/lib/pages/task";

export const dynamic = "force-dynamic";

// GET /api/tasks/record?id=<T-0042>: one task for its panel, by the contract of lib/pages/record-view.ts.
export const GET = recordRoute(loadTask);
