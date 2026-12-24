import { loadInboundRecord } from "@/lib/pages/inbound";
import { recordRoute } from "@/lib/pages/record-view";

export const dynamic = "force-dynamic";

// GET /api/inbound/record?id=<source>:<key>: one record for its panel, by the contract of lib/pages/record-view.ts.
export const GET = recordRoute(loadInboundRecord);
