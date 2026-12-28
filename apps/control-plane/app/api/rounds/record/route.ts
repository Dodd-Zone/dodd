import { recordRoute } from "@/lib/pages/record-view";
import { loadRound } from "@/lib/pages/rounds";

export const dynamic = "force-dynamic";

// GET /api/rounds/record?id=: one round, for its open page.
export const GET = recordRoute(loadRound);
