"use client";

// The Lessons list (frame 0059): what the agents have learned, and whether it works. A row opens the lesson beside the list.
// Pinned by scripts/lessons-list.selftest.ts and e2e/specs/34-lessons-list.spec.mjs.

import Link from "next/link";
import { InlineAlert, Row, Tag, TextLink, Time } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { useOpenRecord } from "@/components/page/use-open-record";
import type { Loading } from "@/components/page/use-page-view";
import type { LessonState, LessonsPage, ListedLesson } from "@/lib/pages/lessons";
import { choose, pick, search, type ListFields } from "@/lib/pages/list-spec";
import { reviewHref } from "@/lib/pages/review-links";
import { counted } from "@/lib/pages/words";
import { LessonPanel } from "./LessonPanel";
import { RUNG, STATE } from "./words";

const word = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
const number = (n: number | null, one: string, many?: string) => (n === null ? `– ${many ?? `${one}s`}` : counted(n, one, many));

const fields = (view?: LessonsPage): ListFields<ListedLesson> => ({
  q: search("Search lessons", (l) => [l.id, l.title, l.summary]),
  status: pick("Status", Object.fromEntries(Object.entries(STATE).filter(([id]) => id !== "unknown").map(([id, { label }]) => [id, label])), (l) => l.state),
  category: choose("Category", [...new Set(view?.rows.map((l) => l.category))].sort(), (l) => l.category),
});

/** What is not on this page: the decisions that wait in Review, and what the intake could not read. */
function Decisions({ waiting: { candidates, approvals }, intake, activation, rows }: LessonsPage) {
  const paused = activation !== "ok" && (activation === "corrupt" || rows.length > 0);
  return (
    <>
      {paused ? (
        <InlineAlert
          tone="warning"
          text={activation === "corrupt" ? "Lessons are paused: the approvals on this machine can't be read, so no session gets a lesson" : "Lessons are paused: no session gets one until you approve them on this machine"}
          action={<TextLink as={Link} href="/review/lessons" kind="more" label="Review" />}
        />
      ) : null}
      {intake.length ? <InlineAlert tone="warning" text={`${counted(intake.length, "session log or report", "session logs or reports")} could not be read for new lessons. Correct what is named, and the next intake reads ${intake.length === 1 ? "it" : "them"} again`} sources={intake} /> : null}
      {candidates?.length || (!paused && approvals.length) ? (
        <p className="dodd-page-links">
          {candidates?.length ? <TextLink as={Link} href={reviewHref("candidate", candidates)} kind="more" label={`${counted(candidates.length, "lesson candidate")} ${candidates.length === 1 ? "waits" : "wait"}`} /> : null}
          {/* While lessons are paused the whole set is approved at once: the line above leads there. */}
          {!paused && approvals.length ? <TextLink as={Link} href={reviewHref("lesson", approvals)} kind="more" label={`${counted(approvals.length, "change")} ${approvals.length === 1 ? "waits" : "wait"} for approval`} /> : null}
        </p>
      ) : null}
    </>
  );
}

export function LessonsList({ view }: { view?: Loading<LessonsPage> }) {
  const { id, open, close, link } = useOpenRecord("lesson");
  return (
    <ListPage<LessonsPage>
      view={view}
      noun={["lesson", "lessons"]}
      none="No lessons yet. A candidate becomes one when you accept it."
      fields={fields}
      layout={{ key: 208, cells: [96, { width: 104, end: true }, { width: 112, end: true }, { width: 88, end: true }], status: 104, statusFirst: true, wide: true }}
      groups={{ of: (l) => l.state, head: (state, _, found) => ({ label: STATE[state as LessonState].label, count: found.length, defaultOpen: true }) }}
      skeleton={{ rows: 11, group: true }}
      notes={(read) => <Decisions {...read} />}
      record={{ id, of: (l) => l.id, open }}
      row={(l, clock) => (
        <Row
          key={l.id} {...link(l.id)} recordKey={l.id} title={l.title}
          note={l.problem ? l.problem.split(":")[0] : l.waits === "change" ? "A change waits for approval" : l.waits ? "Its removal waits for approval" : undefined}
          meta={[
            <Tag key="rung" label={RUNG[l.rung]} />,
            number(l.deliveries, "delivery", "deliveries"),
            number(l.recurrences, "recurrence"),
            l.last ? <Time key="last" value={l.last} {...clock} format="ago" exact="row" /> : l.deliveries === null ? "–" : "Never",
          ]}
          status={l.state === "inactive" ? { kind: "skipped", label: word(l.status) } : l.state === "waiting" ? { kind: "waiting", label: "Waiting" } : STATE[l.state]}
        />
      )}
      panel={id ? ({ rows, partial, activation }) => <LessonPanel key={id} id={id} lesson={rows.find((l) => l.id === id)} paused={activation !== "ok"} unreadable={partial.some((p) => p.item && p.name === id)} onClose={close} /> : undefined}
    />
  );
}
