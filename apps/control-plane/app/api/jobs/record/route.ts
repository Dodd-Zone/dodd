import { toolOf } from "@/lib/outside-rows";
import { loadJob } from "@/lib/pages/jobs";
import { loadOutsideJob } from "@/lib/pages/outside";
import { recordRoute } from "@/lib/pages/record-view";

export const dynamic = "force-dynamic";

// GET /api/jobs/record?id=<name>: one job for its panel, by the contract of lib/pages/record-view.ts. "codex:<id>" is a schedule that Codex keeps.
export const GET = recordRoute<object>((id) => (toolOf(id) ? loadOutsideJob(id) : loadJob(id)));
