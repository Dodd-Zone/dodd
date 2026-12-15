// Sessions page (/sessions) — Claude Code's transcript browser, the first of
// the agent tabs (/sessions/<agent> for the others; app/sessions/[agent]).
// list + deep detail backed by /api/sessions (scripts/claude-sessions.cjs). The body
// is a client component; this server component wraps it in <Suspense> (required
// for useSearchParams in the client tree under Next 15, mirroring Library).
import { Suspense } from "react";
import { SessionsView } from "@/components/sessions/SessionsView";
import PageLoading from "@/components/shell/PageLoading";
import { sessionAgentTabs } from "@/lib/data/sessions";
import { pageMeta, type TitleQuery } from "@/lib/page-titles";

// The tabs depend on which agents have transcripts now.
export const dynamic = "force-dynamic";

export default function SessionsPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <SessionsView agent="claude" tabs={sessionAgentTabs()} />
    </Suspense>
  );
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<TitleQuery> }) {
  return pageMeta("/sessions", await searchParams);
}
