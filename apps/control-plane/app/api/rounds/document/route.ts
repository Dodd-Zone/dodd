import { recordRoute } from "@/lib/pages/record-view";
import { loadRoundDocument } from "@/lib/pages/round-document";

export const dynamic = "force-dynamic";

// GET /api/rounds/document?id=: the document beside a question, by its place under content/. Nothing outside that folder.
export const GET = recordRoute(loadRoundDocument);
