// GET /api/lesson?id=<lesson>: one lesson in full, for the panel beside the Lessons list. Not under /api/lessons/, where every name is a lesson's.

import { loadLesson } from "@/lib/pages/lessons";
import { recordRoute } from "@/lib/pages/record-view";

export const dynamic = "force-dynamic";
export const GET = recordRoute(loadLesson);
