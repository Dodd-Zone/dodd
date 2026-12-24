"use client";

// How old the shown pull request states are, and the button that asks GitHub again (POST /api/roadmaps/pr-status).

import { RefreshCached } from "@/components/page/RefreshCached";

export function PullRequestRefresh({ slug, summary }: { slug: string; summary: string }) {
  return <RefreshCached className="rp-refresh" what="pull request states" url="/api/roadmaps/pr-status" body={{ slug, force: true }} summary={summary} after="What you see is from before." />;
}
