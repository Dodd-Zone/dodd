// System > Jobs (/system): the scheduled jobs, and under them the health data that modules declare for this page (page: pulse) and that
// no pack page lists. What the address holds (?q=, ?status=, ?source=, ?runner=, the open ?job=) is the list's. Older addresses lead
// here: /pulse (app/pulse/page.tsx), ?tab=jobs and the filters' former names (lib/old-addresses.ts); ?tab=activity is Activity > Feed.

import { redirect } from "next/navigation";
import { Suspense } from "react";
import { JobsList } from "@/components/jobs/JobsList";
import { PageUpdated } from "@/components/page/PageUpdated";
import { HealthSources } from "@/components/pulse/HealthSources";
import { PageHeading } from "@/components/ui/PageFrame";
import { buildPulseSources } from "@/lib/data/inbound";
import { toHealthSources } from "@/lib/data/health-sources";
import { renamedQuery, systemTabRedirect } from "@/lib/old-addresses";
import { pageMeta } from "@/lib/page-titles";
import { loadJobsPage } from "@/lib/pages/jobs";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/system");

type Query = Record<string, string | string[] | undefined>;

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
  const renamed = renamedQuery("/system", new URLSearchParams(Object.entries(query).flatMap(([name, value]) => [value ?? []].flat().map((v) => [name, v]))));
  if (renamed !== null) redirect(renamed ? `/system?${renamed}` : "/system");
  const view = loadJobsPage();
  return (
    <>
      <PageHeading title="System" sub={<PageUpdated view={view} />} />
      <JobsList view={view} />
      <Suspense><Health query={query} /></Suspense>
    </>
  );
}
