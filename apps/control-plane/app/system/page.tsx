// System > Jobs (/system): the scheduled jobs, and under them the health data that modules declare for this page (page: pulse) and that
// no pack page lists. What the address holds (?q=, ?status=, ?source=, ?runner=, the open ?job=) is the list's. Older addresses lead
// here: /pulse (app/pulse/page.tsx), ?tab=jobs and the filters' former names (lib/old-addresses.ts); ?tab=activity is Activity > Feed.
// System > Versions and updates (/system?tab=versions): the core and every pack (components/versions/).
// System > Providers (/system?tab=providers): from which homes Dodd reads the agents' sessions.
// System > Feedback (/system?tab=feedback): the reports kept in this workspace (components/feedback/).

import { redirect } from "next/navigation";
import { Suspense } from "react";
import { JobsList } from "@/components/jobs/JobsList";
import { FeedbackList } from "@/components/feedback/FeedbackList";
import { PageUpdated } from "@/components/page/PageUpdated";
import { ProvidersList } from "@/components/providers/ProvidersList";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { VersionsView } from "@/components/versions/VersionsView";
import { HealthSources } from "@/components/pulse/HealthSources";
import { PageHeading } from "@/components/ui/PageFrame";
import { buildPulseSources } from "@/lib/data/inbound";
import { toHealthSources } from "@/lib/data/health-sources";
import { listsUnderJobs } from "@/lib/data/lists-under-jobs";
import { renamedQuery, systemTabRedirect, withoutUnreadFilter } from "@/lib/old-addresses";
import { pageMeta } from "@/lib/page-titles";
import { loadFeedbackPage } from "@/lib/pages/feedback";
import { loadJobsPage } from "@/lib/pages/jobs";
import { expectedHomes, loadProvidersPage } from "@/lib/pages/providers";

export const dynamic = "force-dynamic";

type Query = Record<string, string | string[] | undefined>;
const tabOf = ({ tab }: Query) => [tab].flat()[0];

/** A source's filter chips link to ?tab=<source>&filter=<id>, as on a pack page. */
async function Health({ query: { tab, filter } }: { query: Query }) {
  const health = await toHealthSources(buildPulseSources);
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  return health.length ? <div className="dodd-jobs-health"><HealthSources health={health} query={{ tab: one(tab), filter: one(filter) }} /></div> : null;
}

export default async function SystemPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const moved = systemTabRedirect(query);
  if (moved) redirect(moved);
  if (query.tab === "versions") return <VersionsView />;
  if (tabOf(query) === "providers") return <ProvidersList view={loadProvidersPage()} expected={expectedHomes()} />;
  if (tabOf(query) === "feedback") {
    const reports = loadFeedbackPage();
    return (
      <>
        <PageHeading title="System" sub={<PageUpdated view={reports} />} />
        <FeedbackList view={reports} />
      </>
    );
  }
  const asked = new URLSearchParams(Object.entries(query).flatMap(([name, value]) => [value ?? []].flat().map((v) => [name, v])));
  const renamed = renamedQuery("/system", asked);
  const leadsTo = (asked.has("filter") ? withoutUnreadFilter(renamed ?? asked, listsUnderJobs()) : null) ?? renamed;
  if (leadsTo !== null) redirect(leadsTo ? `/system?${leadsTo}` : "/system");
  const view = loadJobsPage();
  return (
    <>
      <RecordTitle />
      <PageHeading title="System" sub={<PageUpdated view={view} />} />
      <JobsList view={view} />
      <Suspense><Health query={query} /></Suspense>
    </>
  );
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const tab = tabOf(query);
  return pageMeta("/system", query.tab === "versions" ? query : tab === "providers" || tab === "feedback" ? { tab } : {});
}
