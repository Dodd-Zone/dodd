// Lessons (/library/lessons): the learning loop's review surface.
//
//   queue      lesson candidates from session logs, improvement reports, new memories and
//              the migration tool, each editable, then Accept / Merge into / Reject
//   lessons    every lesson with its delivery rung, 14-day injections and recurrences
//   recurring  lessons whose problem came back, and the proposed escalation
//   pending    lesson changes waiting for approval: approved fields against current ones,
//              approved with a checkbox and a click (docs/lessons.md, "Approving lesson changes")
//
// The data is lib/data/lessons.ts (@dodd/lessons); the queue is filled by the
// lessons-intake job. See docs/lessons.md.

import Link from "next/link";

import { Columns, Row, Stack } from "@/components/primitives/layout";
import { Text, Mono } from "@/components/primitives/text";
import { Section, ListRow, Dot, Chip } from "@/components/primitives/section";
import { MoreRows } from "@/components/primitives/more";
import { ready, empty, failed, type AsyncState } from "@/components/primitives/async";
import { LessonActions, LessonCandidate } from "@/components/library/LessonCandidate";
import { HeldCandidate } from "@/components/library/HeldCandidate";
import { ApproveCurrentLessons } from "@/components/library/LessonApproval";
import { PendingLesson } from "@/components/library/PendingLesson";
import { SourcePath } from "@/components/library/SourcePath";
import { getLessonsState, type LessonRow, type LessonsState } from "@/lib/data/lessons";
import { candidateRef, contentRef, lessonSourceRefs } from "@/lib/data/source-paths";
import { ago } from "@/lib/format/display";
import { ID_RE, RUNGS, slugify, type Escalation, type PendingReview, type QueueItem } from "@dodd/lessons";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

type Tab = "queue" | "lessons" | "recurring" | "pending";

const itemHref = (id: string) => `/library?item=${encodeURIComponent(id)}`;
const seenIn = (c: QueueItem) => new Set((c.evidence ?? []).map((e) => e.source.session ?? e.source.path)).size;
const listState = <T,>(rows: T[]): AsyncState<T[]> => (rows.length ? ready(rows) : empty());

export default async function LessonsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const raw = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const tab: Tab = raw === "lessons" || raw === "recurring" || raw === "pending" ? raw : "queue";
  const suggested = typeof params.suggested === "string" ? params.suggested : null;

  let data: LessonsState | null = null;
  let error: AsyncState<never> | null = null;
  try {
    data = getLessonsState();
  } catch (e) {
    error = failed("Lessons", e instanceof Error ? e.message : String(e));
  }
  const recurring = data?.escalations ?? [];

  const candidate = typeof params.candidate === "string" ? params.candidate : null;
  const waiting = data?.approvals.length ?? 0;
  const switchTab = (id: Tab, label: string, count: number | undefined) => (
    <Link key={id} href={`/library/lessons?tab=${id}`} className="kn-seg-btn" aria-current={tab === id ? "true" : undefined}>
      {label}
      {count != null ? <span className="kn-seg-count">{count}</span> : null}
    </Link>
  );

  return (
    <Stack gap={6} className="jv-page ll-page">
      <div className="kn-bar">
        <p className="kn-intake">
          Intake: at most {data?.maxNewPerWeek ?? 5} new candidates a week · {data?.held.length ?? 0} held back · a candidate nobody touches expires after {data?.expiryDays ?? 30} days
          {data ? ` · ${data.firedTotal14} injection${data.firedTotal14 === 1 ? "" : "s"} in the last 14 days` : ""}
        </p>
        {waiting > 0 || data?.activation?.status === "none" || data?.activation?.status === "corrupt" ? (
          <Link className="kn-waits" href="/review/lessons">
            {waiting > 0 ? `${waiting} change${waiting === 1 ? "" : "s"} wait${waiting === 1 ? "s" : ""} for approval` : "Lessons are paused"} · Open
          </Link>
        ) : null}
        {/* Candidates, Lessons and Recurring are one switch (Q98); lesson approval has its own page and moves to Review. */}
        <div className="kn-seg" role="group" aria-label="Lesson sections">
          {switchTab("queue", "Candidates", data?.pending.length)}
          {switchTab("lessons", "Lessons", data?.lessons.length)}
          {switchTab("recurring", "Recurring", data ? recurring.length : undefined)}
        </div>
      </div>
      {tab === "pending" ? (
        <p className="kn-intake">
          <Link className="s-link" href="/library/lessons?tab=queue">
            ← Back to the lessons
          </Link>
        </p>
      ) : null}

      {tab === "queue" ? (
        <QueueTab data={data} error={error} suggested={suggested} candidate={candidate} />
      ) : tab === "lessons" ? (
        <LessonsTab data={data} error={error} />
      ) : tab === "pending" ? (
        <PendingTab data={data} error={error} />
      ) : (
        <RecurringTab state={error ?? listState(recurring)} />
      )}
    </Stack>
  );
}

function QueueTab({ data, error, suggested, candidate }: { data: LessonsState | null; error: AsyncState<never> | null; suggested: string | null; candidate: string | null }) {
  const ids = (data?.lessons ?? []).map((l) => l.id);
  const all = data?.pending ?? [];
  const actions = new Map<string, number>();
  for (const c of all) actions.set(c.suggestion?.action ?? "none", (actions.get(c.suggestion?.action ?? "none") ?? 0) + 1);
  const rows = all.filter((c) => !suggested || (suggested === "none" ? !c.suggestion : c.suggestion?.action === suggested));
  const pending: AsyncState<QueueItem[]> = error ?? listState(rows);
  // The first candidate is open on a wide screen; a phone shows the list until one is chosen (?candidate=).
  const chosen = rows.find((c) => c.cid === candidate) ?? (candidate ? null : rows[0] ?? null);
  const decided: AsyncState<QueueItem[]> = error ?? listState(data?.decided ?? []);
  const held: AsyncState<QueueItem[]> = error ?? listState(data?.held ?? []);
  return (
    <Stack gap={8}>
      {data?.intake?.errors.length ? <details><summary>{data.intake.errors.length} intake error(s); valid candidates were retained</summary>{data.intake.errors.map((e, i) => <p key={i}>{e.path}: {e.error}</p>)}</details> : null}
      {actions.size > 1 || !actions.has("none") ? (
        <Row gap={3} align="baseline">
          <Text role="meta" tone="faint">
            Suggested:
          </Text>
          <Link className="s-link" href="/library/lessons?tab=queue" data-active={!suggested ? "true" : undefined}>
            all
          </Link>
          {[...actions].sort((a, b) => b[1] - a[1]).map(([a, n]) => (
            <Link key={a} className="s-link" href={`/library/lessons?tab=queue&suggested=${encodeURIComponent(a)}`} data-active={suggested === a ? "true" : undefined}>
              {a === "none" ? "no suggestion" : a} ({n})
            </Link>
          ))}
        </Row>
      ) : null}
      <div className="kn-split" data-detail={candidate && chosen ? "" : undefined} data-solo={chosen ? undefined : ""}>
        <div className="kn-list">
          <Section
            title="Waiting for a decision"
            state={pending}
            count={(v) => v.length}
            countTone="warn"
            attention="warn"
            emptyTitle="No lesson candidates are waiting"
            emptyAction={{ label: "Open lessons", href: "/library/lessons?tab=lessons" }}
            emptyText="Candidates appear when a session log carries a lesson-candidate, an improvement report proposes one, or Claude writes a new feedback or reference memory. The lessons-intake job reads them daily."
            footnote={() => (data?.queueUpdated ? { text: `queue updated ${data.queueUpdated.slice(0, 16).replace("T", " ")}` } : null)}
          >
            {(rows) => (
              <div className="kn-rows" role="list" aria-label="Lesson candidates">
                {rows.map((c) => {
                  const n = seenIn(c);
                  const act = c.suggestion?.action;
                  return (
                    <Link
                      key={c.cid}
                      role="listitem"
                      href={`/library/lessons?tab=queue${suggested ? `&suggested=${encodeURIComponent(suggested)}` : ""}&candidate=${encodeURIComponent(c.cid)}`}
                      className="kn-row"
                      data-selected={c.cid === chosen?.cid ? "true" : undefined}
                    >
                      <span className="kn-row-main">
                        <b>{c.draft.title}</b>
                        <small>{c.cid}</small>
                      </span>
                      <span className="kn-row-seen">{n} session{n === 1 ? "" : "s"}</span>
                      <span className="kn-row-sug" data-action={act}>{act ? act : "none"}</span>
                      <span className="kn-row-age">{ago(c.created)}</span>
                    </Link>
                  );
                })}
              </div>
            )}
          </Section>
        </div>
        {chosen ? (
        <aside className="kn-detail" aria-label="Candidate">
            <>
              <Link className="kn-back" href={`/library/lessons?tab=queue${suggested ? `&suggested=${encodeURIComponent(suggested)}` : ""}`}>
                ← Back to the candidates
              </Link>
              <LessonCandidate
                key={chosen.cid}
                cid={chosen.cid}
                source={candidateRef(chosen)}
                sourceKind={chosen.source.kind}
                why={chosen.why}
                reviewNotice={seenIn(chosen) > 1 ? `Seen in ${seenIn(chosen)} sessions: ${chosen.evidence?.map((e) => e.source.session ?? e.source.path).join(", ")}.` : chosen.supersededBy ? "A newer source revision is queued; compare it before deciding this older draft." : chosen.revises ? "New source revision; the previous review is preserved." : undefined}
                draft={chosen.draft}
                suggestedId={chosen.draft.id ?? slugify(chosen.draft.title)}
                lessonIds={ids}
                suggestion={chosen.suggestion}
              />
            </>
        </aside>
        ) : null}
      </div>
      <Section
        title="Held back"
        state={held}
        count={(v) => v.length}
        emptyText={`Nothing is held back. At most ${data?.maxNewPerWeek ?? 5} new candidates are offered in any 7 days; the rest wait here with their evidence and are offered as places free up, most-seen first. Nothing is deleted: a held-back candidate that expires comes back on new evidence.`}
        footnote={() => ({ text: `At most ${data?.maxNewPerWeek ?? 5} new candidates are offered in any 7 days. A held-back candidate expires 30 days after it was collected.` })}
      >
        {(rows) => (
          <Stack gap={4}>
            {rows.slice(0, 20).map((c) => (
              <HeldCandidate key={c.cid} cid={c.cid} title={c.draft.title} summary={c.draft.summary} why={c.why} source={candidateRef(c)} sourceKind={c.source.kind} seen={seenIn(c)} reopened={!!c.reopens} />
            ))}
            {rows.length > 20 ? <Text role="meta" tone="faint">and {rows.length - 20} more, offered in this order. `lessons.mjs queue --held` lists them all.</Text> : null}
          </Stack>
        )}
      </Section>
      <Section title="Recently decided" state={decided} count={(v) => v.length} emptyText="Nothing decided yet. Accepted, merged and rejected candidates are listed here.">
        {(rows) => (
          <MoreRows limit={8}>
            {rows.map((c) => (
              <ListRow key={c.cid}>
                <Dot tone={c.status === "rejected" ? undefined : "ok"} hollow={c.status === "rejected"} />
                <Stack gap={0} grow>
                  <Text truncate>{c.draft.title}</Text>
                  <Text role="meta" tone="faint" truncate>
                    {c.status}
                    {c.lesson ? ` · ${c.lesson}` : ""} · {c.source.path}
                    {c.evidence && c.evidence.length > 1 ? ` · seen again ${c.evidence.length - 1}×` : ""}
                  </Text>
                </Stack>
              </ListRow>
            ))}
          </MoreRows>
        )}
      </Section>
    </Stack>
  );
}

function LessonsTab({ data, error }: { data: LessonsState | null; error: AsyncState<never> | null }) {
  const rows: AsyncState<LessonRow[]> = error ?? listState(data?.lessons ?? []);
  const problems = error ?? listState((data?.problems ?? []).filter((p) => p.errors.length || p.warnings.length));
  return (
    <Columns gap={8} col={560}>
      <Section
        title="Lessons"
        state={rows}
        count={(v) => v.length}
        emptyTitle="No lessons yet"
        emptyAction={{ label: "See candidates", href: "/library/lessons?tab=queue" }}
        emptyText="Accept a candidate, or capture one (Capture, then Lesson) and fill in its summary and triggers. The lessons docs explain the format."
      >
        {(list) => (
          <MoreRows limit={40}>
            {list.map((l) => (
              <ListRow key={l.id}>
                <Dot tone={l.status !== "active" ? undefined : l.guard ? "danger" : l.always ? "accent" : "ok"} hollow={l.status !== "active"} />
                <Stack gap={1} grow>
                  <Link href={itemHref(l.path)} className="ns-text lh-cell" title={`Open ${l.path}`}>
                    <Stack gap={0} grow>
                      <Text truncate>{l.title}</Text>
                      <Text role="meta" tone="faint" truncate title={l.summary}>
                        {l.id} · {l.rungLabel} · verified {l.last_verified}
                      </Text>
                    </Stack>
                  </Link>
                  {/* Where it came from: the lesson file itself, then each source, each with copy and "show in Explorer". */}
                  <div className="ll-paths">
                    <SourcePath {...contentRef(l.path)} label="lesson file" />
                    {lessonSourceRefs(l.sources).map((s, i) => (
                      <SourcePath key={`${s.label}-${i}`} {...s} />
                    ))}
                  </div>
                </Stack>
                <span className="ll-chips">
                  <Chip quiet>{l.category}</Chip>
                  <Chip tone={l.fired14 ? "accent" : undefined} quiet={!l.fired14}>
                    {l.fired14} fired
                  </Chip>
                  {l.recurrences ? <Chip tone="warn">{l.recurrences} recurred</Chip> : null}
                </span>
                <LessonActions id={l.id} />
              </ListRow>
            ))}
          </MoreRows>
        )}
      </Section>
      <Section
        title="Lesson problems"
        state={problems}
        count={(v) => v.length}
        countTone="warn"
        attention="warn"
        emptyText="Every lesson validates. A lesson with an error is left out of the hooks until it is fixed (node ops/scripts/lessons.mjs validate)."
      >
        {(list) => (
          <MoreRows limit={10}>
            {list.map((p) => (
              <ListRow key={p.id}>
                <Dot tone={p.errors.length ? "danger" : "warn"} />
                <Link href={ID_RE.test(p.id) ? itemHref(`vault/lessons/${p.id}/README.md`) : "/review/lessons"} className="ns-text lh-cell">
                  <Stack gap={0} grow>
                    <Mono truncate>{p.id}</Mono>
                    <Text role="meta" truncate title={[...p.errors, ...p.warnings].join("\n")}>
                      {[...p.errors, ...p.warnings][0]}
                    </Text>
                  </Stack>
                </Link>
              </ListRow>
            ))}
          </MoreRows>
        )}
      </Section>
    </Columns>
  );
}

function PendingTab({ data, error }: { data: LessonsState | null; error: AsyncState<never> | null }) {
  const rows: AsyncState<PendingReview[]> = error ?? listState(data?.approvals ?? []);
  const activation = data?.activation;
  return (
    <Stack gap={6}>
      {activation?.status === "none" ? (
        <p role="alert" className="ll-alert">
          Lessons are paused on this machine: no lesson is injected until you approve the current set below, once. After that, each change waits here for its
          own approval. See docs/lessons.md.
        </p>
      ) : null}
      {activation?.status === "corrupt" ? (
        <p role="alert" className="ll-alert">
          The lesson approval state (.dodd/lessons/activations.json) is damaged ({activation.error}). No lesson is injected, guards included. Check the recent
          commits to the lessons, then approve the current set below; the damaged file is kept beside the new one for review. See docs/lessons.md.
        </p>
      ) : null}
      {data?.currentSet && activation?.status !== "ok" ? <ApproveCurrentLessons set={data.currentSet} /> : null}
      <Section
        title="Lesson changes waiting for approval"
        state={rows}
        count={(v) => v.length}
        countTone="warn"
        attention="warn"
        emptyText="Nothing waits for approval. A new lesson, or a change to a lesson's title, summary, category, status, severity, always, guard or triggers, waits here until you approve it; body and source edits do not."
      >
        {(list) => (
          <Stack gap={6}>
            {list.map((p) => (
              <PendingLesson key={p.id} review={p} evidence={lessonSourceRefs(data?.pendingSources[p.id] ?? [])} disabled={p.errors.length > 0 || activation?.status !== "ok"} />
            ))}
          </Stack>
        )}
      </Section>
    </Stack>
  );
}

function RecurringTab({ state }: { state: AsyncState<Escalation[]> }) {
  return (
    <Section
      title="Lessons whose problem came back"
      state={state}
      count={(v) => v.length}
      countTone="warn"
      attention="warn"
      emptyText="No lesson has recurred since its last escalation. A recurrence is a session log's friction signal with recurrence-of: <lesson id>; the lessons-intake job counts them, and whether the lesson had been injected in that session."
    >
      {(rows) => (
        <MoreRows limit={20}>
          {rows.map((e) => (
            <ListRow key={e.lesson}>
              <Dot tone={e.afterFire ? "danger" : "warn"} />
              <Link href={itemHref(`vault/lessons/${e.lesson}/README.md`)} className="ns-text lh-cell">
                <Stack gap={0} grow>
                  <Text truncate>{e.title}</Text>
                  <Text role="meta" tone="faint" truncate>
                    {e.lesson} · rung {e.rung} ({RUNGS[e.rung]}) · {e.recurrences} recurrence(s), {e.afterFire} after injection
                    {e.last ? ` · last ${e.last}` : ""}
                  </Text>
                  {e.proposal ? (
                    <Text role="meta" truncate title={e.proposal.reason}>
                      Proposed: rung {e.proposal.next} ({RUNGS[e.proposal.next]}). {e.proposal.reason}
                    </Text>
                  ) : null}
                </Stack>
              </Link>
              <LessonActions id={e.lesson} escalateTo={e.proposal?.auto ? e.proposal.next : undefined} escalateLabel={e.proposal ? RUNGS[e.proposal.next] : undefined} />
            </ListRow>
          ))}
        </MoreRows>
      )}
    </Section>
  );
}

export const metadata = pageMeta("/library/lessons");
