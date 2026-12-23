// Library (/library): every document of the workspace. What the address holds (?q=, the filters, the open ?item=) is the list's; an address
// from before this page goes on to its new one (lib/pages/library-fields.ts). In a route group, because the list scrolls with the page and
// not inside the frame of the other Library pages (app/library/layout.tsx).

import { redirect } from "next/navigation";
import { LibraryList } from "@/components/library/LibraryList";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { PageHeading } from "@/components/ui/PageFrame";
import { inboxHref } from "@/lib/inbox-notes";
import { pageMeta, type TitleQuery } from "@/lib/page-titles";
import { loadLibraryPage } from "@/lib/pages/library";
import { libraryQuery } from "@/lib/pages/library-fields";
import { loadViewsConfig } from "@/lib/scan";

export const dynamic = "force-dynamic";

type Query = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ searchParams }: { searchParams: Promise<TitleQuery> }) {
  return pageMeta("/library", await searchParams);
}

export default async function LibraryPage({ searchParams }: { searchParams: Query }) {
  const query = new URLSearchParams(Object.entries(await searchParams).flatMap(([name, value]) => [value ?? []].flat().map((v) => [name, v])));
  // The captured notes have a page of their own. An old link keeps its open note.
  if (query.get("view") === "inbox") redirect(inboxHref(query.get("item") ?? undefined));
  const now = libraryQuery(query, loadViewsConfig);
  if (now !== null) redirect(now ? `/library?${now}` : "/library");
  return (
    <>
      <RecordTitle />
      <PageHeading title="Library" />
      <LibraryList view={loadLibraryPage()} />
    </>
  );
}
