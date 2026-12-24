// POST /api/providers/homes { action: "add" | "rename" | "remove", tool: "claude" | "codex", revision, name?, folder?, id? }
// Adds, names or removes a further home of an agent tool in this computer's private .dodd/machine.yaml (lib/data/sessions.ts).
// Only the dashboard page itself may send it: a same-origin browser request (sameOriginBrowserRequest). A process that forges the
// browser headers can still call it, the accepted limit shared with the other writing routes. A folder is only looked at, as a folder;
// nothing in it is run, shown or changed, and removing a home removes its entry.

import { NextResponse } from "next/server";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { changeAgentHome, HomeChangeError, type HomeChange } from "@/lib/data/sessions";
import { makeLogger } from "@/lib/logger";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };
const answer = (error: string, status: number) => NextResponse.json({ error }, { status, headers });
const BODY_MAX = 8_192;

/** The body as one change, or null when it is none. */
function changeOf(body: unknown): HomeChange | null {
  if (!body || typeof body !== "object") return null;
  const { action, tool, revision, name, folder, id } = body as Record<string, unknown>;
  if (tool !== "claude" && tool !== "codex") return null;
  if (revision !== null && typeof revision !== "string") return null;
  const base = { agent: tool, revision } as const;
  if (action === "add" && typeof name === "string" && typeof folder === "string" && folder.length <= 1000) return { ...base, action, name, folder };
  if (action === "rename" && typeof id === "string" && typeof name === "string") return { ...base, action, id, name };
  if (action === "remove" && typeof id === "string") return { ...base, action, id };
  return null;
}

export async function POST(req: Request) {
  if (!sameOriginBrowserRequest(req)) return answer("Changing the homes needs a click on the dashboard, on System > Providers.", 403);
  let change: HomeChange | null = null;
  try {
    const text = await req.text();
    if (text.length <= BODY_MAX) change = changeOf(JSON.parse(text));
  } catch {
    /* not JSON */
  }
  if (!change) return answer("That is not a change of the homes.", 400);
  try {
    return NextResponse.json(await changeAgentHome(change), { headers });
  } catch (err) {
    if (err instanceof HomeChangeError) return answer(err.message, err.status);
    // The system's own words name a full path, so the log has only its code.
    makeLogger("providers").error("home not changed", { code: (err as NodeJS.ErrnoException)?.code ?? "none" });
    return answer("The change did not go through.", 500);
  }
}
