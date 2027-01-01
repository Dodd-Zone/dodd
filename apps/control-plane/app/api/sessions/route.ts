import { NextResponse } from "next/server";
import { makeLogger } from "@/lib/logger";
import { maskSecrets } from "@/lib/mask-secrets.mjs";
import { SESSIONS_SCRIPT } from "@/lib/config";
import { cachedSessionList, sessionDetail, SessionNotFoundError, withRuns, withTracking } from "@/lib/data/sessions";
import { loadSessionDetail } from "@/lib/data/session-list";
import { DEFAULT_AGENT, sessionAgent } from "@/lib/session-agents";
import { parseSessionAddress } from "@/lib/session-list";
import { isSessionBy, type SessionBy } from "@/lib/session-origin";

// /api/sessions — an agent's session transcripts (?agent=claude, the default,
// or codex). Claude Code's come with what Dodd knows about each (scheduled
// run, linked tasks, mission logs, dismissed); other agents' are not linked
// to tasks yet. Fast list (default, cached briefly) and deep detail
// (?detail=<id>) modes.
// ?by=me|agents|all keeps the sessions the owner started, or those a T3 thread or
// schedule started (startedBy on each row). Without it everything is listed.
// ?detail=<where>:<id>, an address of the list over all agents (./list), opens the
// session or subagent whatever `agent` says, with what it belongs to.
// The reader and its cache live in lib/data/sessions.ts.

const log = makeLogger("sessions");

// The query inputs we read off the request URL.
interface SessionQuery {
  detail?: string;
  filter?: string;
  project?: string;
  since?: string;
  limit?: string;
  all?: string;
  by?: SessionBy;
}

function buildArgs(query: SessionQuery, { allowDetail = false }: { allowDetail?: boolean } = {}): string[] {
  const args: string[] = [];
  if (allowDetail && query.detail) {
    args.push("--detail", String(query.detail));
  }
  if (query.filter)  args.push("--filter",  String(query.filter));
  if (query.project) args.push("--project", String(query.project));
  if (query.since)   args.push("--since",   String(query.since));
  if (query.limit)   args.push("--limit",   String(parseInt(query.limit, 10) || 50));
  if (query.all === "1" || query.all === "true") args.push("--all");
  if (query.by)      args.push("--by",      query.by);
  return args;
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const agent = sessionAgent(sp.get("agent") ?? DEFAULT_AGENT)?.id;
  if (!agent) return NextResponse.json({ error: `unknown agent: ${sp.get("agent")}` }, { status: 400 });
  const tracked = agent === "claude";
  const by = sp.get("by") || undefined;
  if (by !== undefined && !isSessionBy(by)) return NextResponse.json({ error: `unknown value for by: ${by}` }, { status: 400 });
  const query: SessionQuery = {
    detail: sp.get("detail") ?? undefined,
    filter: sp.get("filter") ?? undefined,
    project: sp.get("project") ?? undefined,
    since: sp.get("since") ?? undefined,
    limit: sp.get("limit") ?? undefined,
    all: sp.get("all") ?? undefined,
    // A session asked for by its id is found whoever started it.
    by: sp.get("id") ? undefined : by,
  };

  try {
    // Detail mode — no caching, always fresh.
    if (query.detail) {
      const t0 = Date.now();
      const address = parseSessionAddress(query.detail);
      if (address) {
        try {
          const data = await loadSessionDetail(address.id);
          log.info("detail", { where: address.where, id: address.id, ms: Date.now() - t0 });
          return NextResponse.json(data);
        } catch (err) {
          if (err instanceof SessionNotFoundError) throw err;
          // A reader names folders in its errors: they go neither into the answer nor into the log.
          log.warn("detail failed", { where: address.where, id: address.id, error: (err as Error).name });
          return NextResponse.json({ error: "The session can't be read." }, { status: 500 });
        }
      }
      const raw = await sessionDetail(String(query.detail), buildArgs(query, { allowDetail: true }), agent);
      const data = tracked ? withTracking(withRuns(raw)) : raw;
      log.info("detail", { agent, id: query.detail, ms: Date.now() - t0 });
      return NextResponse.json(data);
    }

    // Fast list — the reader's output is cached briefly; tracking is fresh.
    // ?id=<sessionId> keeps only that session's row (an empty list when the
    // list does not show it): the Dodd band in every open session asks for its
    // own row, and the cache key stays the list's, so they all share one read.
    const args = buildArgs(query);
    const t0 = Date.now();
    const id = sp.get("id");
    const list = await cachedSessionList(args, undefined, agent);
    const raw = id && Array.isArray(list)
      ? list.filter((r) => !!r && typeof r === "object" && (r as { sessionId?: unknown }).sessionId === id)
      : list;
    const data = tracked ? withTracking(raw) : raw;
    log.debug("list", { agent, args: args.join(" ") || "(default)", count: Array.isArray(data) ? data.length : 0, ms: Date.now() - t0 });
    return NextResponse.json(data);
  } catch (err) {
    if (err instanceof SessionNotFoundError) return NextResponse.json({ error: err.message }, { status: 404 });
    log.warn("failed", { error: (err as Error).message });
    return NextResponse.json({ error: maskSecrets((err as Error).message), scriptPath: SESSIONS_SCRIPT }, { status: 500 });
  }
}
