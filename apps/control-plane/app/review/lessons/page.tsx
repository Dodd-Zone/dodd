// /review/lessons: lesson approval under Review (Q84; frames 0161, phone 0129). It was the Lessons page's Pending
// tab; /library/lessons?tab=pending redirects here (next.config.mjs). The queue of lesson changes is a narrow list;
// the selected change (?lesson=<id>, else the first) is beside it with what is live against what is proposed, the
// evidence, how sessions get it, and the one approval (components/library/PendingLesson.tsx). On a phone the list
// is the page and a change opens on its own with Back. While lessons are paused, "Approve current lessons" comes
// first. docs/lessons.md, "Approving lesson changes". The page reads fresh; opening it writes nothing.

import Link from "next/link";
import { PageHeading } from "@/components/ui/PageFrame";
import { EmptyBlock, ErrorBlock } from "@/components/ui/StateBlocks";
import { ApproveCurrentLessons } from "@/components/library/LessonApproval";
import { PendingLesson } from "@/components/library/PendingLesson";
import { getLessonsState, type LessonsState } from "@/lib/data/lessons";
import { getReviewIndex } from "@/lib/data/review";
import { activationTab } from "@/lib/review-index";
import { lessonSourceRefs } from "@/lib/data/source-paths";
import type { PendingReview } from "@dodd/lessons";
import { ReviewTabs } from "../ReviewTabs";
import { LessonHash } from "./LessonHash";
import { RoleTag } from "../RoleTag";
import type { ReviewRole } from "@/lib/review-state";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

const KIND_WORD: Record<PendingReview["kind"], { word: string; glyph: string; role: string }> = {
  new: { word: "New", glyph: "+", role: "info" },
  change: { word: "Changed", glyph: "~", role: "warn" },
  removal: { word: "Removal", glyph: "−", role: "warn" },
  damaged: { word: "Withheld", glyph: "!", role: "danger" },
  "too-large": { word: "Too large", glyph: "!", role: "danger" },
};

export default async function ReviewLessonsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const want = typeof params.lesson === "string" ? params.lesson : null;
  let data: LessonsState | null = null;
  let failure = "";
  try {
    data = getLessonsState();
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
  }
  const index = await getReviewIndex().catch(() => null);
  const list = data?.approvals ?? [];
  const activation = data?.activation;
  const selected = list.find((p) => p.id === want) ?? list[0] ?? null;
  const counts = { needs: index?.needs.length ?? null, activation: index ? activationTab(index.needs, index.needs.filter((i) => i.kind === "activation").length) : null, history: index?.history.length ?? null };
  return (
    <section aria-label="Lesson approval" className="jv-page rv-page rl-page" data-open={want && selected?.id === want ? "" : undefined}>
      <PageHeading
        title="Review"
        sub={`Lessons · ${list.length} change${list.length === 1 ? "" : "s"} wait${list.length === 1 ? "s" : ""} · approval applies on this machine`}
        back={want ? { href: "/review/lessons", label: "Lesson changes" } : undefined}
      />
      <ReviewTabs current="needs" counts={counts} />
      <LessonHash active={!want} />
      {!data ? <ErrorBlock title="Lessons could not be read" label="Could not load">{failure}</ErrorBlock> : null}
      {activation?.status === "none" ? (
        <p role="alert" className="rv-note">
          Lessons are paused on this machine: no lesson is injected until you approve the current set below, once. After that, each change waits here for its own approval.
        </p>
      ) : null}
      {activation?.status === "corrupt" ? (
        <p role="alert" className="rv-note">
          The lesson approval state (.dodd/lessons/activations.json) is damaged ({activation.error}). No lesson is injected, guards included. Check the recent commits to the lessons, then approve the current set below; the damaged file is kept beside the new one for review.
        </p>
      ) : null}
      {data?.currentSet && activation?.status !== "ok" ? <ApproveCurrentLessons set={data.currentSet} /> : null}
      {want && selected?.id !== want && data ? <p role="status" className="rv-note">Nothing waits for {want}: it was approved, or the lesson changed back.</p> : null}
      {data && !list.length ? (
        <EmptyBlock title="Nothing waits for approval">
          A new lesson, or a change to a lesson&apos;s title, summary, category, status, severity, always, guard or triggers, waits here until you approve it; body and source edits do not.
        </EmptyBlock>
      ) : null}
      {list.length ? (
        <div className="rl-split">
          <nav aria-label="Lesson changes" className="rl-queue">
            <h2 className="rl-queue-head">Lesson changes <span>{list.length}</span></h2>
            <ul>
              {list.map((p) => {
                const k = KIND_WORD[p.kind];
                return (
                  <li key={p.id} className="rl-row" data-selected={selected?.id === p.id ? "" : undefined}>
                    <Link href={`/review/lessons?${new URLSearchParams({ lesson: p.id })}`} aria-current={selected?.id === p.id ? "true" : undefined}>
                      <span className="rl-row-top"><span className="rv-tag" data-kind="lesson">Lesson</span><RoleTag role={k.role as ReviewRole} glyph={k.glyph} word={k.word} /></span>
                      <code className="rl-row-id">{p.id}</code>
                      <span className="rl-row-title">{p.title}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          {selected ? (
            <div className="rl-detail">
              <PendingLesson key={selected.id} review={selected} evidence={lessonSourceRefs(data?.pendingSources[selected.id] ?? [])} disabled={selected.errors.length > 0 || activation?.status !== "ok"} />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export const metadata = pageMeta("/review/lessons");
