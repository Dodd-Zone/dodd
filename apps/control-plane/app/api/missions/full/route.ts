import { loadMissionPage } from "@/lib/pages/mission-page";
import { recordRoute } from "@/lib/pages/record-view";

export const dynamic = "force-dynamic";

// GET /api/missions/full?id=<slug>: one mission for its own page, by the contract of lib/pages/record-view.ts.
export const GET = recordRoute(loadMissionPage);
