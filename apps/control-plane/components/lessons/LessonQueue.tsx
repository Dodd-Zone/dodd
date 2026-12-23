// The queue of lesson candidates (/library/lessons?tab=queue): each one editable, then Accept, Merge into or Reject. It stays here,
// as it was, until Review has it (RD-52). The data is lib/data/lessons.ts; the lessons-intake job fills the queue. See docs/lessons.md.

import Link from "next/link";
import { Row, Stack } from "@/components/primitives/layout";
import { Text } from "@/components/primitives/text";
import { Section, ListRow, Dot } from "@/components/primitives/section";
import { MoreRows } from "@/components/primitives/more";
import { ready, empty, failed, type AsyncState } from "@/components/primitives/async";
import { LessonCandidate } from "@/components/library/LessonCandidate";
import { HeldCandidate } from "@/components/library/HeldCandidate";
import { getLessonsState, type LessonsState } from "@/lib/data/lessons";
import { candidateRef } from "@/lib/data/source-paths";
import { ago } from "@/lib/format/display";
import { inTimes } from "@/lib/pages/words";
import { slugify, type QueueItem } from "@dodd/lessons";

const seenIn = (c: QueueItem) => new Set((c.evidence ?? []).map((e) => e.source.session ?? e.source.path)).size;
const listState = <T,>(rows: T[]): AsyncState<T[]> => (rows.length ? ready(rows) : empty());

export function LessonQueue({ suggested, candidate }: { suggested: string | null; candidate: string | null }) {
  let data: LessonsState | null = null;
  let error: AsyncState<never> | null = null;
  try {
    data = getLessonsState();
  } catch (e) {
    error = failed("Lessons", e instanceof Error ? e.message : String(e));
  }
  return (
    <div className="libpage">
      <div className="libpage-body">
        <Stack gap={6} className="jv-page ll-page">
          <div className="kn-bar">
            <p className="kn-intake">
              <Link className="s-link" href="/library/lessons">← Back to the lessons</Link>
              {" · "}Intake: at most {data?.maxNewPerWeek ?? 5} new candidates a week · {data?.held.length ?? 0} held back · a candidate nobody touches expires after {data?.expiryDays ?? 30} days
            </p>
          </div>
          <Queue data={data} error={error} suggested={suggested} candidate={candidate} />
        </Stack>
      </div>
    </div>
  );
}

function Queue({ data, error, suggested, candidate }: { data: LessonsState | null; error: AsyncState<never> | null; suggested: string | null; candidate: string | null }) {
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
            emptyAction={{ label: "Open lessons", href: "/library/lessons" }}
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
                why={inTimes(chosen.why ?? "")}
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
              <HeldCandidate key={c.cid} cid={c.cid} title={c.draft.title} summary={c.draft.summary} why={inTimes(c.why ?? "")} source={candidateRef(c)} sourceKind={c.source.kind} seen={seenIn(c)} reopened={!!c.reopens} />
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

