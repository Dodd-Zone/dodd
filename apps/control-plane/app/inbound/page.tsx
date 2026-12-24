// Inbound (/inbound): what the installed sources report, as one list. What the address holds (?q=, ?source=, ?status=, the source's own
// ?filter=, the open ?record=) is the list's. A source that a pack page lists is not on it: an old address opens that page instead.

import { redirect } from "next/navigation";
import { InboundList } from "@/components/inbound/InboundList";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { PageHeading } from "@/components/ui/PageFrame";
import { packPageOfSource } from "@/lib/data/packs";
import { renamedQuery } from "@/lib/old-addresses";
import { pageMeta } from "@/lib/page-titles";
import { loadInboundPage } from "@/lib/pages/inbound";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/inbound");

export default async function InboundPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams)) for (const v of [value ?? []].flat()) query.append(name, v);
  // An address such as /inbound?tab=worktrees opens the pack page that lists that source, with its filter.
  const asked = query.get("source") ?? query.get("tab");
  const hosted = asked ? packPageOfSource(asked) : null;
  if (asked && hosted) {
    const to = new URLSearchParams({ tab: asked });
    const filter = query.get("filter");
    if (filter) to.set("filter", filter);
    redirect(`${hosted.href}?${to}`);
  }
  const renamed = renamedQuery("/inbound", query);
  if (renamed !== null) redirect(renamed ? `/inbound?${renamed}` : "/inbound");
  return (
    <>
      <RecordTitle />
      <PageHeading title="Inbound" />
      <InboundList view={loadInboundPage()} />
    </>
  );
}
