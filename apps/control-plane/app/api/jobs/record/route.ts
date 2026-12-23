import { loadJob } from "@/lib/pages/jobs";
import { recordRoute } from "@/lib/pages/record-view";

export const dynamic = "force-dynamic";

// GET /api/jobs/record?id=<name>: one job for its panel, by the contract of lib/pages/record-view.ts.
export const GET = recordRoute(loadJob);
