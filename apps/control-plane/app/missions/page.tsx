// Missions (/missions): the bodies of work under content/missions/, one folder each. The filters are in the address
// (lib/pages/mission-fields.ts), and so is the open mission (?mission=<slug>).

import { MissionsList } from "@/components/missions/MissionsList";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { PageHeading } from "@/components/ui/PageFrame";
import { loadMissionsPage } from "@/lib/pages/missions";
import { pageMeta, type TitleQuery } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export async function generateMetadata({ searchParams }: { searchParams: Promise<TitleQuery> }) {
  return pageMeta("/missions", await searchParams);
}

export default function MissionsPage() {
  return (
    <>
      <RecordTitle />
      <PageHeading title="Missions" />
      <MissionsList view={loadMissionsPage()} />
    </>
  );
}
