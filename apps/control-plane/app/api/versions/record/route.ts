// GET /api/versions/record?id=<pack, or "core">: one row of Versions and updates with everything about it, for the panel beside the list.

import { recordRoute } from "@/lib/pages/record-view";
import { loadVersion } from "@/lib/pages/version";

export const dynamic = "force-dynamic";
export const GET = recordRoute(loadVersion);
