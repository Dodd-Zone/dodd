import { recordRoute } from "@/lib/pages/record-view";
import { changeExampleRecord, heldLists, loadExampleRecord } from "../example-record";

export const dynamic = "force-dynamic";
const record = recordRoute(loadExampleRecord);
/** `?held`: how many lists are held back, else the record. */
export const GET = (req: Request) => (new URL(req.url).searchParams.has("held") ? Response.json({ held: heldLists.length }) : record(req));

/** Lets the lists go that are held back ("held-list"). */
export const DELETE = () => Response.json({ sent: heldLists.splice(0).map((go) => go()).length });

export async function POST(req: Request) {
  const { id, expected, ...change } = await req.json();
  const error = changeExampleRecord(id, change, expected);
  return Response.json({ error }, { status: error ? 409 : 200 });
}
