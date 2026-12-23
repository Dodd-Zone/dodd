// GET /api/review/record?id=<kind>:<id>: one item of the Review page as its panel draws it, its text as HTML and with the revision that is
// shown (lib/pages/review.ts). It only reads. The same item as plain data is GET /api/review/item.
import { loadOpenedItem } from "@/lib/pages/review";
import { recordRoute } from "@/lib/pages/record-view";

export const dynamic = "force-dynamic";
export const GET = recordRoute(loadOpenedItem);
