// Health (/library/health): what is structurally wrong, and who fixes it. It writes nothing. The folder in brackets keeps it out of the
// frame of the Library's older pages (app/library/layout.tsx); it can go when that frame does.
// An address from before this page goes on to its new one (lib/old-addresses.ts).

import { redirect } from "next/navigation";
import { HealthList } from "@/components/health/HealthList";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { PageHeading } from "@/components/ui/PageFrame";
import { healthTabRedirect } from "@/lib/old-addresses";
import { pageMeta, type TitleQuery } from "@/lib/page-titles";
import { loadHealthPage } from "@/lib/pages/health";

export const dynamic = "force-dynamic";

export async function generateMetadata({ searchParams }: { searchParams: Promise<TitleQuery> }) {
  return pageMeta("/library/health", await searchParams);
}

export default async function HealthPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const moved = healthTabRedirect((await searchParams).tab);
  if (moved) redirect(moved);
  return (
    <>
      <RecordTitle />
      <PageHeading title="Health" />
      <HealthList view={loadHealthPage()} />
    </>
  );
}
