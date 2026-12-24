import { recordRoute } from "@/lib/pages/record-view";
import { loadSession } from "@/lib/pages/session";

export const dynamic = "force-dynamic";

// GET /api/sessions/record?id=<where>:<id>: one session for its panel, by the contract of lib/pages/record-view.ts.
export const GET = recordRoute(loadSession);
