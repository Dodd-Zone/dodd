// Overview, the start page (components/overview/Overview.tsx). An address that opened a record on the former start page leads to the
// page that has it now (lib/old-addresses.ts); it is decided before anything is sent.
import { redirect } from "next/navigation";
import { Overview } from "@/components/overview/Overview";
import { startRedirect } from "@/lib/old-addresses";
import { loadOverviewPage } from "@/lib/pages/overview";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/");

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const to = startRedirect(await searchParams);
  if (to) redirect(to);
  return <Overview view={loadOverviewPage()} />;
}
