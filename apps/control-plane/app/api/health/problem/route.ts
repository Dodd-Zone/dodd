// GET /api/health/problem?id=<check>: one check of Knowledge > Health with the things it found, for the panel beside the list.

import { loadHealthProblem } from "@/lib/pages/health";
import { recordRoute } from "@/lib/pages/record-view";

export const dynamic = "force-dynamic";
export const GET = recordRoute(loadHealthProblem);
