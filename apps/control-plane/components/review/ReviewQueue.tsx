"use client";

// The Review page (frame 0037, phone 0039): everything that waits for a decision, the one that waits longest on top. A row opens the item
// beside the list, where it is decided (ReviewPanel.tsx), and the owner's action of a roadmap its task or the roadmap. The groups under
// these two are for information and aren't counted, and the last decisions stand under them all (RecentlyDecided.tsx). Several can be rejected or closed at once (several.tsx), and what is paused is approved at its
// notice (PausedNotice.tsx).
// Pinned by scripts/review-page.selftest.ts and e2e/specs/38-review-list.spec.mjs.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { EmptyState, Key, RiskMark, Row, RowFact, Tag, Time, type GroupHeaderProps } from "@dodd/ui";
import { ListPage, type RowClock } from "@/components/page/ListPage";
import { useRecordPanel } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { NONE } from "@/lib/filter-params";
import { choose, search, several, type ListFields } from "@/lib/pages/list-spec";
import type { ReviewPage, ReviewRow } from "@/lib/pages/review";
import type { RecentDecisions } from "@/lib/pages/review-history";
import { isGone } from "@/lib/review-decision";
import { COUNTED, KIND_NAMES, REVIEW_KINDS, type ReviewGroup, type ReviewQueueItem, type WaitingKind } from "@/lib/review-queue";
import { forgetTyped, typedNames } from "@/lib/typed-text";
import { AtLeast, DecisionsContext, useDecisions, useFollow, type Decisions } from "./decisions";
import { PausedNotice } from "./PausedNotice";
import { RecentlyDecided } from "./RecentlyDecided";
import { REVIEW_ITEM, statusOf } from "./ReviewPanel";
import { useDeclineAll, useSeveral } from "./several";

const GROUPS: Record<ReviewGroup, Omit<GroupHeaderProps, "children" | "count">> = {
  waiting: { label: "Waiting", level: 2 },
  owner: { label: "Your roadmap steps", level: 2 },
  leftover: { label: "Can't be applied", level: 2 },
  later: { label: "Can't be decided yet", level: 2 },
  held: { label: "Held back", level: 2 },
};
const ORDER = Object.keys(GROUPS) as ReviewGroup[];
const KINDS: { value: WaitingKind; label: string }[] = [...REVIEW_KINDS.map((value) => ({ value, label: value === "round" ? "Round of questions" : KIND_NAMES[value][0] })), { value: "owner", label: "Your step" }];
const counted = (r: ReviewRow) => COUNTED.includes(r.group);

const projectOf = (r: ReviewRow) => (r.item ? r.item.project : r.action.project) ?? NONE;
const FIELDS = (view: ReviewPage | undefined): ListFields<ReviewRow> => ({
  q: search("Search what waits", (r) => (r.item ? [r.item.title, r.item.note, r.item.effect, r.item.askedBy?.label, r.item.where, r.item.project] : [r.action.title, r.action.why, r.action.roadmap.title, r.action.task?.key, r.action.task?.title, r.action.project])),
  kind: several("Kind", KINDS, (r) => r.item?.kind ?? "owner"),
  project: choose("Project", [...new Set((view?.rows ?? []).map(projectOf))], projectOf, "No project"),
});

function ItemRow({ item, clock, link, pick }: { item: ReviewQueueItem; clock: RowClock; link: Pick<Parameters<typeof Row>[0], "as" | "href" | "selected" | "linkProps">; pick: ReactNode }) {
  return (
    <Row
      {...link} title={item.title} note={item.where ? `${item.where} · ${item.note}` : item.note} lead={<>{pick}<Tag kind="kind" label={KIND_NAMES[item.kind][0]} /></>}
      meta={[
        item.risk ? <RiskMark key="risk" risk={item.risk} /> : null,
        item.askedBy ? <RowFact key="by" as={Link} text={item.askedBy.label} href={item.askedBy.href} /> : null,
        item.waitingSince ? <Time key="since" value={item.waitingSince} {...clock} format="ago" exact="row" /> : null,
        item.project ? <Key key="project" value={item.project} /> : null,
      ]}
      status={statusOf(item)}
    />
  );
}

function OwnerRow({ action }: { action: Extract<ReviewRow, { group: "owner" }>["action"] }) {
  const { title, why, roadmap, project, task } = action;
  return (
    <Row
      as={Link} href={task?.href ?? roadmap.href} title={title} note={why} lead={<Tag kind="kind" label="Your step" />}
      meta={[null, <RowFact key="roadmap" as={Link} text={roadmap.title} href={roadmap.href} />, task ? <Key key="task" value={task.key} /> : null, project ? <Key key="project" value={project} /> : null]}
    />
  );
}

/** What was typed for an item that is gone goes: nobody would find it again. An item that isn't in the list is only a guess, as the list can
 *  be older than the item, or read in part, so its store is asked. Not for the item that is open. */
function ForgetTyped({ rows }: { rows: readonly ReviewRow[] }) {
  const open = useSearchParams().get("item");
  useEffect(() => {
    const listed = new Set([open, ...rows.map((r) => r.id)]);
    for (const id of typedNames("review:")) if (!listed.has(id)) void isGone(id).then((gone) => { if (gone) forgetTyped(`review:${id}`); });
  }, [rows, open]);
  return null;
}

export function ReviewQueue({ view, recent }: { view?: Loading<ReviewPage>; recent?: Loading<RecentDecisions> }) {
  // The latest one: work that began before the last drawing ends with it.
  const latest = useRef<{ go: (id: string) => void; close: () => void } | null>(null);
  const go = useMemo<Decisions["go"]>(() => (id) => (id === null ? latest.current?.close() : latest.current?.go(id)), []);
  const decisions = useDecisions(go);
  const follow = useFollow(decisions);
  const opened = useRecordPanel(useMemo(() => ({ ...REVIEW_ITEM, follow }), [follow]));
  const several = useSeveral(), decline = useDeclineAll();
  useEffect(() => { latest.current = opened; });
  return (
    <DecisionsContext.Provider value={decisions}>
      <ListPage<ReviewPage>
        view={view}
        noun={["item", "items"]}
        none="Nothing waits for you"
        fields={FIELDS}
        layout={{ lead: several.choosing ? 160 : 128, cells: [0, 128, { width: 72, end: true }, 64], wide: true }}
        skeleton={{ rows: 8, note: true }}
        counts={counted}
        groups={({ rows }) => (rows.every((r) => r.group === "waiting") ? undefined : { of: (r) => r.group, order: ORDER, keep: "review", folded: ["held"], head: (id, all) => ({ ...GROUPS[id as ReviewGroup], count: all.length }), top: (id, found) => (id === "leftover" ? decline.all(found) : null) })}
        // Filters find also what is only for information, so with one the count is of all the rows, and fits those that are there.
        toolbar={(_, found, read, narrowed) => ({ ...several.toolbar(found), atLeast: Boolean(read?.atLeast), ...(read && narrowed ? { shown: found.length, total: read.rows.length } : {}) })}
        notes={({ rows, notices, atLeast }, { focusAfter, found }) => (
          <>
            {notices.map((n) => <PausedNotice key={n.id} notice={n} focusAfter={focusAfter} />)}
            {several.notes(found)}
            {found.some((r) => r.group === "leftover") ? null : decline.notes}
            <ForgetTyped rows={rows} />
            {rows.length && !atLeast && !rows.some(counted) ? <EmptyState text="Nothing waits for you" /> : null}
          </>
        )}
        row={(r, clock) => (r.group === "owner" ? <OwnerRow key={r.id} action={r.action} /> : <ItemRow key={r.id} item={r.item} clock={clock} link={r.item.page ? { as: Link, href: r.item.page } : opened.link(r.id)} pick={several.pick(r.item)} />)}
        after={(_, clock) => <RecentlyDecided view={recent} clock={clock} />}
        // The owner's step and a round of questions have no panel; the keys go past them.
        record={{ ...opened.record, open: (id) => { if (!/^(owner|round):/.test(id)) opened.record.open(id); } }}
        widePanel
        panel={opened.panel ? ({ atLeast }) => <AtLeast.Provider value={atLeast}>{opened.panel}</AtLeast.Provider> : undefined}
      />
    </DecisionsContext.Provider>
  );
}
