// GET /api/review/history/record?id=<kind>:<id>: one decision as the panel of Review's History tab draws it, the last one of that item, or with
// @<time> behind the id an earlier one (lib/pages/review-history.ts). It only reads.
import { loadDecidedItem } from "@/lib/pages/review-history";
import { recordRoute } from "@/lib/pages/record-view";

export const dynamic = "force-dynamic";
export const GET = recordRoute(loadDecidedItem);
