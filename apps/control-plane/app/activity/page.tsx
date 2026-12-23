// Activity > Feed (/activity): what changed, newest first. The address holds the search, the filters, the range and how many are shown;
// an address with the names of v0.50 to v0.60 (?days=, ?area=) moves to theirs.

import { redirect } from "next/navigation";
import { Feed } from "@/components/activity/Feed";
import { PageHeading } from "@/components/ui/PageFrame";
import { renamedQuery } from "@/lib/old-addresses";
import { pageMeta } from "@/lib/page-titles";
import { loadFeedPage } from "@/lib/pages/feed";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/activity");

export default async function ActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const address = new URLSearchParams(Object.entries(await searchParams).flatMap(([name, value]) => (value === undefined ? [] : [[name, [value].flat()[0] ?? ""]])));
  const moved = renamedQuery("/activity", address);
  if (moved !== null) redirect(moved ? `/activity?${moved}` : "/activity");
  return (
    <>
      <PageHeading title="Activity" />
      <Feed view={loadFeedPage(address.toString())} />
    </>
  );
}
