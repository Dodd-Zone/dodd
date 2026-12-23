"use client";

// The Review page (frame 0037, phone 0039): everything that waits for a decision, the one that waits longest on top. A row opens the item
// beside the list, where it is decided (ReviewPanel.tsx), and the owner's action of a roadmap its task or the roadmap. The groups under
// these two are for information and aren't counted.
// Pinned by scripts/review-page.selftest.ts and e2e/specs/38-review-list.spec.mjs.

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { EmptyState, InlineAlert, Key, LinkButton, RiskMark, Row, RowFact, Tag, Time, type GroupHeaderProps } from "@dodd/ui";
import { ListPage, type RowClock } from "@/components/page/ListPage";
import { useRecordPanel } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { NONE } from "@/lib/filter-params";
import { choose, search, several, type ListFields } from "@/lib/pages/list-spec";
import type { ReviewPage, ReviewRow } from "@/lib/pages/review";
import { followed } from "@/lib/review-decision";
import { COUNTED, KIND_NAMES, REVIEW_KINDS, type ReviewGroup, type ReviewNotice, type WaitingKind } from "@/lib/review-queue";
import { AtLeast, DecisionsContext, useDecisions, type Decisions } from "./decisions";
import { REVIEW_ITEM, statusOf } from "./ReviewPanel";

const GROUPS: Record<ReviewGroup, Omit<GroupHeaderProps, "children" | "count">> = {
  waiting: { label: "Waiting", level: 2 },
  owner: { label: "Owner actions of roadmaps", level: 2 },
  leftover: { label: "Can't be applied", level: 2 },
  later: { label: "Can't be decided yet", level: 2 },
  held: { label: "Held back", level: 2 },
};
const ORDER = Object.keys(GROUPS) as ReviewGroup[];
const KINDS: { value: WaitingKind; label: string }[] = [...REVIEW_KINDS.map((value) => ({ value, label: KIND_NAMES[value][0] })), { value: "owner", label: "Owner action" }];
const counted = (r: ReviewRow) => COUNTED.includes(r.group);
/** Where the approved set of a paused kind is approved, until it can be done here. */
const SETS: Record<ReviewNotice["kind"], string> = { lesson: "/review/lessons", activation: "/review/activation" };

const projectOf = (r: ReviewRow) => (r.item ? r.item.project : r.action.project) ?? NONE;
const FIELDS = (view: ReviewPage | undefined): ListFields<ReviewRow> => ({
  q: search("Search what waits", (r) => (r.item ? [r.item.title, r.item.effect, r.item.askedBy?.label, r.item.where, r.item.project] : [r.action.title, r.action.why, r.action.roadmap.title, r.action.task?.key, r.action.task?.title, r.action.project])),
  kind: several("Kind", KINDS, (r) => r.item?.kind ?? "owner"),
  project: choose("Project", [...new Set((view?.rows ?? []).map(projectOf))].sort((a, b) => Number(a === NONE) - Number(b === NONE) || a.localeCompare(b)), projectOf, "No project"),
});

function ItemRow({ row, clock, link }: { row: Exclude<ReviewRow, { group: "owner" }>; clock: RowClock; link: Pick<Parameters<typeof Row>[0], "href" | "selected" | "linkProps"> }) {
  const { item } = row;
  return (
    <Row
      {...link} title={item.title} note={item.where ? `${item.where} · ${item.effect}` : item.effect} lead={<Tag kind="kind" label={KIND_NAMES[item.kind][0]} />}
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
      as={Link} href={task?.href ?? roadmap.href} title={title} note={why} lead={<Tag kind="kind" label="Owner action" />}
      meta={[null, <RowFact key="roadmap" as={Link} text={roadmap.title} href={roadmap.href} />, task ? <Key key="task" value={task.key} /> : null, project ? <Key key="project" value={project} /> : null]}
    />
  );
}

export function ReviewQueue({ view }: { view?: Loading<ReviewPage> }) {
  // The latest one: work that began before the last drawing ends with it.
  const latest = useRef<{ go: (id: string) => void; close: () => void } | null>(null);
  const go = useMemo<Decisions["go"]>(() => (id) => (id === null ? latest.current?.close() : latest.current?.go(id)), []);
  const decisions = useDecisions(go);
  // `now` of any drawing says how it is at this moment.
  const [kind] = useState(() => ({ ...REVIEW_ITEM, follow: ((was, now) => followed(was, now, decisions.now(was.item?.id ?? "")?.state)) satisfies typeof REVIEW_ITEM.follow }));
  const opened = useRecordPanel(kind);
  useEffect(() => { latest.current = opened; });
  return (
    <DecisionsContext.Provider value={decisions}>
      <ListPage<ReviewPage>
        view={view}
        noun={["item", "items"]}
        none="Nothing waits for you"
        fields={FIELDS}
        layout={{ lead: 128, cells: [0, 128, { width: 72, end: true }, 64], wide: true }}
        skeleton={{ rows: 8, note: true }}
        counts={counted}
        groups={({ rows }) => (rows.every((r) => r.group === "waiting") ? undefined : { of: (r) => r.group, order: ORDER, keep: "review", folded: ["held"], head: (id, all) => ({ ...GROUPS[id as ReviewGroup], count: all.length }) })}
        notes={({ rows, notices, atLeast }) => (
          <>
            {notices.map((n) => <InlineAlert key={n.id} tone="warning" text={`${n.title}. ${n.effect}`} action={<LinkButton as={Link} href={SETS[n.kind]} label="Look at the set" />} />)}
            {rows.length && !atLeast && !rows.some(counted) ? <EmptyState text="Nothing waits for you" /> : null}
          </>
        )}
        row={(r, clock) => (r.group === "owner" ? <OwnerRow key={r.id} action={r.action} /> : <ItemRow key={r.id} row={r} clock={clock} link={opened.link(r.id)} />)}
        // What stands there for information has no panel; the keys go past it.
        record={{ ...opened.record, open: (id) => { if (!id.startsWith("owner:")) opened.record.open(id); } }}
        widePanel
        panel={opened.panel ? ({ atLeast }) => <AtLeast.Provider value={atLeast}>{opened.panel}</AtLeast.Provider> : undefined}
      />
    </DecisionsContext.Provider>
  );
}
