import { loadMission } from "@/lib/pages/missions";
import { recordRoute } from "@/lib/pages/record-view";

export const dynamic = "force-dynamic";

// GET /api/missions/record?id=<slug>: one mission for its panel, by the contract of lib/pages/record-view.ts.
export const GET = recordRoute(loadMission);
