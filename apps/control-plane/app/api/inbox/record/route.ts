import { loadNote } from "@/lib/pages/inbox";
import { recordRoute } from "@/lib/pages/record-view";

export const dynamic = "force-dynamic";

// GET /api/inbox/record?id=<inbox/name.md>: one note for its panel, by the contract of lib/pages/record-view.ts.
export const GET = recordRoute(loadNote);
