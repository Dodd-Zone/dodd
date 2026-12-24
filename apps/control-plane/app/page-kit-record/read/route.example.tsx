import { recordRoute } from "@/lib/pages/record-view";
import { changeExampleRecord, held, loadExampleRecord } from "../example-record";

export const dynamic = "force-dynamic";
const record = recordRoute(loadExampleRecord);
/** `?held`: how many lists and records are held back, else the record. */
export const GET = (req: Request) => (new URL(req.url).searchParams.has("held") ? Response.json({ held: held.length }) : record(req));

/** Lets go what is held back ("held-list", "held"). */
export const DELETE = () => Response.json({ sent: held.splice(0).map((go) => go()).length });

export async function POST(req: Request) {
  const { id, expected, ...change } = await req.json();
  const error = changeExampleRecord(id, change, expected);
  return Response.json({ error }, { status: error ? 409 : 200 });
}
