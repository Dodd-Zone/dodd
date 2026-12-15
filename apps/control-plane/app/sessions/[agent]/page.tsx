// An agent's Sessions tab (/sessions/codex): the same browser as /sessions,
// over that agent's transcripts (lib/session-agents.ts). /sessions/claude is
// Claude Code's tab too, the same page as /sessions.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { SessionsView } from "@/components/sessions/SessionsView";
import PageLoading from "@/components/shell/PageLoading";
import { sessionAgentTabs } from "@/lib/data/sessions";
import { sessionAgent } from "@/lib/session-agents";
import { NOT_FOUND_TITLES, pageMeta, type TitleQuery } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function AgentSessionsPage({ params }: { params: Promise<{ agent: string }> }) {
  const agent = sessionAgent((await params).agent);
  if (!agent) notFound();
  return (
    <Suspense fallback={<PageLoading />}>
      <SessionsView agent={agent.id} tabs={sessionAgentTabs()} />
    </Suspense>
  );
}

export async function generateMetadata({ params, searchParams }: { params: Promise<{ agent: string }>; searchParams: Promise<TitleQuery> }) {
  const { agent } = await params;
  return sessionAgent(agent) ? pageMeta(`/sessions/${encodeURIComponent(agent)}`, await searchParams) : { title: NOT_FOUND_TITLES.page };
}
