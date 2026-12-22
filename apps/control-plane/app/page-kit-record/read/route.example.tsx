import { recordRoute } from "@/lib/pages/record-view";
import { changeExampleRecord, loadExampleRecord } from "../example-record";

export const dynamic = "force-dynamic";
export const GET = recordRoute(loadExampleRecord);

export async function POST(req: Request) {
  const { id, ...change } = await req.json();
  const error = changeExampleRecord(id, change);
  return Response.json({ error }, { status: error ? 409 : 200 });
}
