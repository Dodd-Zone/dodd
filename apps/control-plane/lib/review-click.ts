// A write that only the owner's click on the dashboard's own page makes (sameOriginBrowserRequest, as for applying a
// knowledge update): curl, an agent's fetch, another origin and a host the dashboard doesn't trust get 403, before the
// body is read. The routes of app/api/review that write are made with this.

import { NextResponse } from "next/server";
import type { z } from "zod";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { shownStateResponse } from "@/lib/review-refusal";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("review");
const headers = { "Cache-Control": "no-store" };

/** `refusal`: the answer to an error that the store explains itself; null: it is another one. */
export function ownersClick<S extends z.ZodType>(what: string, schema: S, run: (body: z.infer<S>) => object, refusal?: (e: unknown, body: z.infer<S>) => Response | null) {
  return async (req: Request): Promise<Response> => {
    if (!sameOriginBrowserRequest(req)) return NextResponse.json({ error: `${what} is a click on the dashboard's Review page. Agents can't do it.`, code: "browser-only" }, { status: 403, headers });
    let input: unknown;
    try {
      input = await req.json();
    } catch {
      return NextResponse.json({ error: "The request must be JSON." }, { status: 400, headers });
    }
    const body = schema.safeParse(input);
    if (!body.success) return NextResponse.json({ error: body.error.issues[0].message }, { status: 400, headers });
    try {
      return NextResponse.json(run(body.data), { headers });
    } catch (e) {
      const shown = shownStateResponse(e) ?? refusal?.(e, body.data);
      if (shown) return shown;
      log.error(`${what} failed`, { error: (e as Error).message });
      return NextResponse.json({ error: `${what} failed. The dashboard's log says why.` }, { status: 500, headers });
    }
  };
}
