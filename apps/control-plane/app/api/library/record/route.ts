import { loadDocument } from "@/lib/pages/document";
import { recordRoute } from "@/lib/pages/record-view";

export const dynamic = "force-dynamic";

// GET /api/library/record?id=<its place in the workspace>: one document for its panel, by the contract of lib/pages/record-view.ts.
export const GET = recordRoute(loadDocument);
