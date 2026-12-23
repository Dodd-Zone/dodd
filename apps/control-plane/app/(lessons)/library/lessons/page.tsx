// Lessons (/library/lessons): the list, and under ?tab=queue the candidates that wait for a decision, until Review has them (RD-52).
// ?tab=pending goes to /review/lessons (lib/redirects.mjs). In a route group, because the list scrolls with the page and not inside the
// Library's frame (app/library/layout.tsx).

import { Suspense } from "react";
import { redirect } from "next/navigation";
import { LessonQueue } from "@/components/lessons/LessonQueue";
import { LessonsList } from "@/components/lessons/LessonsList";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { PageHeading } from "@/components/ui/PageFrame";
import { renamedQuery } from "@/lib/old-addresses";
import { pageMeta } from "@/lib/page-titles";
import { loadLessonsPage } from "@/lib/pages/lessons";
import { counted } from "@/lib/pages/words";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/library/lessons");

async function Counts() {
  const { counts: { lessons, deliveries } } = await loadLessonsPage();
  if (typeof lessons !== "number") return null;
  return <>{counted(lessons, "lesson")}{typeof deliveries === "number" ? ` · ${counted(deliveries, "delivery", "deliveries")} in 14 days` : ""}</>;
}

export default async function LessonsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams(Object.entries(await searchParams).flatMap(([name, value]) => [value ?? []].flat().map((v) => [name, v])));
  const [tab, candidate, suggested] = ["tab", "candidate", "suggested"].map((name) => query.get(name));
  // The queue was the first tab, so an old link to a candidate may name no tab.
  if (tab === "queue" || (!tab && (candidate || suggested))) {
    return (
      <>
        <PageHeading title="Lessons" />
        <LessonQueue suggested={suggested ?? null} candidate={candidate ?? null} />
      </>
    );
  }
  const now = renamedQuery("/library/lessons", query);
  if (now !== null) redirect(`/library/lessons${now ? `?${now}` : ""}`);
  return (
    <>
      <RecordTitle />
      <PageHeading title="Lessons" sub={<Suspense fallback={"\u00a0"}><Counts /></Suspense>} />
      <LessonsList view={loadLessonsPage()} />
    </>
  );
}
