// GET /api/feedback/record?id= — one report as its panel shows it, also one that can't be read (lib/pages/feedback.ts).

import { loadFeedbackReport } from "@/lib/pages/feedback";
import { recordRoute } from "@/lib/pages/record-view";

export const dynamic = "force-dynamic";

export const GET = recordRoute(loadFeedbackReport);
