// One mission as a page of its own (/missions/<slug>): more room for the same record as the panel of the Missions list, and its README.

import { MissionPage } from "@/components/missions/MissionPage";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { NOT_FOUND_TITLES, recordMeta } from "@/lib/page-titles";
import { loadMissionPage } from "@/lib/pages/mission-page";
import { idOf } from "@/lib/pages/words";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props) {
  const slug = idOf((await params).slug);
  const { missing, title } = await loadMissionPage(slug);
  return missing ? { title: NOT_FOUND_TITLES.mission } : recordMeta("/missions", slug, title);
}

export default async function Page({ params }: Props) {
  const slug = idOf((await params).slug);
  return (
    <>
      <RecordTitle own={slug} />
      <MissionPage id={slug} view={loadMissionPage(slug)} />
    </>
  );
}
