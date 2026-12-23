// The Library's check pages, laid out: Health (/library/health), Next steps
// (/library/next) and Knowledge (/library/knowledge). Dodd's own install is
// System > Versions and updates (components/versions/).
// The checks live in lib/data/content-health.ts and lib/data/lessons.ts;
// this file only lays them out. Every row opens the
// document it came from in the Library reader.

import Link from "next/link";

import { Row, Spacer, Stack } from "@/components/primitives/layout";
import { Text, Mono } from "@/components/primitives/text";
import { Section, ListRow, Dot, Chip } from "@/components/primitives/section";
import { CopyValue } from "@/components/primitives/CopyValue";
import { MidEllipsis } from "@/components/ui/MidEllipsis";
import { MoreRows } from "@/components/primitives/more";
import { NextStepTask, NextStepsAllTasks } from "@/components/library/NextStepTask";
import { RepairLink } from "@/components/library/RepairLink";
import { ready, empty, failed, type AsyncState } from "@/components/primitives/async";
import {
  STALE_DAYS,
  type BrokenLink,
  type HealthReport,
  type MissionStatusProblem,
  type MissionSteps,
  type NextStepsReport,
  type SessionGap,
  type StaleItem,
} from "@/lib/data/content-health";
import { ago, displayTitle, humanizeSlug, plainText } from "@/lib/format/display";
import { healthProblemCount, type KnowledgeHealth } from "@dodd/lessons";
import type { RoadmapHealthProblem } from "@dodd/roadmaps";

const itemHref = (id: string) => `/library?item=${encodeURIComponent(id)}`;

export async function settle<T>(source: string, work: () => Promise<T>): Promise<{ ok: T } | { error: AsyncState<never> }> {
  try {
    return { ok: await work() };
  } catch (e) {
    return { error: failed(source, e instanceof Error ? e.message : String(e)) };
  }
}

/** A section's edge colour says there is something to fix, so it only shows when the section has rows: an empty one is fine. */
const edge = <T,>(state: AsyncState<T>, tone: "warn" | "danger") => (state.status === "ready" ? tone : "none");

/** A list section's state: rows when there are any, otherwise the empty text. */
export const listState = <T,>(rows: T[]): AsyncState<T[]> => (rows.length ? ready(rows) : empty());

// ------------------------------------------------------------------ health

export function HealthTab({ report, error }: { report?: HealthReport; error?: AsyncState<never> }) {
  // One failed scan fails every section, each saying so, rather than the
  // page rendering five empty states that would read as "all healthy".
  const pick = <T,>(rows: (r: HealthReport) => T[]): AsyncState<T[]> =>
    report ? listState(rows(report)) : (error ?? empty());

  return (
    <Stack gap={7}>
      <BrokenLinksSection state={pick((r) => r.brokenLinks)} sources={report?.linkSources ?? 0} />
      <MissionStatusSection
        state={pick((r) => r.missionProblems)}
        missionCount={report?.missionCount ?? 0}
        allowed={report?.allowedStatuses ?? []}
      />
      <SessionGapsSection state={pick((r) => r.sessionGaps)} sessionCount={report?.sessionCount ?? 0} />
      <StaleSection
        title="Unreviewed reports"
        state={pick((r) => r.staleReports)}
        emptyBrief="No unreviewed reports"
        emptyText={`Every report older than ${STALE_DAYS} days has been reviewed. Newer unread reports are in the Library's reading queue.`}
        action={{ label: "Reading queue", href: "/library?view=reading" }}
      />
      <StaleSection
        title="Old inbox items"
        state={pick((r) => r.staleInbox)}
        emptyBrief="The inbox is current"
        emptyText={`Nothing has sat in the inbox for more than ${STALE_DAYS} days. Captures land there until they are filed.`}
        action={{ label: "Inbox", href: "/library?view=all&kind=inbox-item" }}
      />
      <RoadmapHealthSection state={pick((r) => r.roadmapProblems)} />
    </Stack>
  );
}

function RoadmapHealthSection({ state }: { state: AsyncState<RoadmapHealthProblem[]> }) {
  return (
    <Section
      title="Roadmaps"
      state={state}
      count={(v) => v.length}
      countTone="warn"
      attention={edge(state, "warn")}
      emptyBrief="Roadmaps are consistent"
        emptyText="No broken task links, parse errors, owner actions for closed tasks, or stale active streams in content/roadmaps/."
    >
      {(rows) => (
        <MoreRows limit={12}>
          {rows.map((r, i) => (
            <ListRow key={`${r.slug}-${r.kind}-${i}`}>
              <Dot tone={r.kind === "error" ? "danger" : "warn"} />
              <Link href={`/roadmaps/${encodeURIComponent(r.slug)}`} className="ns-text lh-cell">
                <Stack gap={0} grow>
                  <Text truncate>{r.slug}</Text>
                  <Text role="meta" truncate title={r.message}>
                    {r.message}
                  </Text>
                </Stack>
              </Link>
              <Chip>{r.kind}</Chip>
            </ListRow>
          ))}
        </MoreRows>
      )}
    </Section>
  );
}

function BrokenLinksSection({ state, sources }: { state: AsyncState<BrokenLink[]>; sources: number }) {
  return (
    <Section
      title="Broken wiki-links"
      state={state}
      count={(v) => v.length}
      countTone="warn"
      attention={edge(state, "warn")}
      emptyBrief="No broken wiki-links"
        emptyText={`Every [[wiki-link]] resolves to an existing item (${sources} documents contain links). Code blocks are not checked.`}
      footnote={(v) => ({ text: `${new Set(v.map((b) => b.sourceId)).size} documents affected` })}
    >
      {(rows) => (
        <MoreRows limit={10}>
          {rows.map((b) => (
            <ListRow key={`${b.sourceId}|${b.target}`}>
              <Dot tone="warn" />
              <Link href={itemHref(b.sourceId)} className="ns-text lh-cell" title={`Open ${b.sourceId}`}>
                <Stack gap={0} grow>
                  <Mono truncate title={b.target}>
                    [[{b.target}]]
                  </Mono>
                  <Text role="meta" truncate title={b.sourceId}>
                    in {displayTitle({ title: b.sourceTitle, id: b.sourceId })}
                  </Text>
                </Stack>
              </Link>
              {b.suggestion && (
                <>
                  <Text role="meta" tone="faint" truncate className="lh-suggest" title={b.suggestion.id}>
                    maybe {displayTitle({ title: b.suggestion.title, id: b.suggestion.id })}
                  </Text>
                  <RepairLink sourceId={b.sourceId} target={b.target} to={b.suggestion.id} toTitle={b.suggestion.title} />
                </>
              )}
            </ListRow>
          ))}
        </MoreRows>
      )}
    </Section>
  );
}

function MissionStatusSection({
  state,
  missionCount,
  allowed,
}: {
  state: AsyncState<MissionStatusProblem[]>;
  missionCount: number;
  allowed: string[];
}) {
  return (
    <Section
      title="Missions without a valid status"
      state={state}
      count={(v) => v.length}
      countTone="danger"
      attention={edge(state, "danger")}
      emptyBrief="Every mission has a valid status"
        emptyText={`All ${missionCount} missions carry a status from content.yaml (${allowed.join(", ")}).`}
      footnote={() => ({ text: `Allowed: ${allowed.join(", ")}` })}
    >
      {(rows) => (
        <MoreRows>
          {rows.map((m) => (
            <ListRow key={m.id} href={itemHref(m.id)}>
              <Dot tone="danger" />
              <Text role="body" truncate title={m.id}>
                {displayTitle(m)}
              </Text>
              <Spacer />
              <Chip tone={m.status ? "warn" : "danger"} quiet>
                {m.status ? `status: ${m.status}` : "no status"}
              </Chip>
            </ListRow>
          ))}
        </MoreRows>
      )}
    </Section>
  );
}

function SessionGapsSection({ state, sessionCount }: { state: AsyncState<SessionGap[]>; sessionCount: number }) {
  return (
    <Section
      title="Sessions without a summary"
      state={state}
      count={(v) => v.length}
      emptyBrief="Every session has a summary"
        emptyText={`All ${sessionCount} session folders hold summary.md.`}
      footnote={(v) => ({
        text: `${v.length} of ${sessionCount} sessions. A missing summary.md hides the session from the Library; learnings.md and interaction-log.md are optional (the full log).`,
      })}
    >
      {(rows) => (
        <MoreRows limit={10}>
          {rows.map((s) => {
            const noSummary = s.missing.includes("summary.md");
            return (
              <ListRow key={`${s.openId}#${s.session}`} href={itemHref(s.openId)}>
                <Dot tone={noSummary ? "warn" : undefined} hollow={!noSummary} />
                <Stack gap={0} grow className="lh-cell">
                  <Text role="body" truncate title={s.session}>
                    {humanizeSlug(s.session)}
                  </Text>
                  <Text role="meta" tone="faint" truncate title={s.mission}>
                    {humanizeSlug(s.mission)}
                  </Text>
                </Stack>
                <span className="lh-missing">
                  {s.missing.map((f) => (
                    <Chip key={f} tone={f === "summary.md" ? "warn" : undefined} quiet>
                      {f.replace(/\.md$/, "")}
                    </Chip>
                  ))}
                </span>
              </ListRow>
            );
          })}
        </MoreRows>
      )}
    </Section>
  );
}

function StaleSection({
  title,
  state,
  emptyText,
  emptyBrief,
  action,
}: {
  title: string;
  state: AsyncState<StaleItem[]>;
  emptyText: string;
  emptyBrief?: string;
  action: { label: string; href: string };
}) {
  return (
    <Section
      title={title}
      state={state}
      count={(v) => v.length}
      action={action}
      emptyText={emptyText}
      emptyBrief={emptyBrief}
      footnote={() => ({ text: `Older than ${STALE_DAYS} days, newest first.` })}
    >
      {(rows) => (
        <MoreRows limit={8}>
          {rows.map((r) => (
            <ListRow key={r.id} href={itemHref(r.id)}>
              <Dot tone="accent" />
              <Text role="body" truncate title={r.id}>
                {displayTitle(r)}
              </Text>
              <Spacer />
              {r.job && <Chip quiet>{r.job}</Chip>}
              <Text role="meta" tone="faint" nowrap title={r.date}>
                {r.ageDays}d old
              </Text>
            </ListRow>
          ))}
        </MoreRows>
      )}
    </Section>
  );
}

// -------------------------------------------------------------- next steps

const STATUS_TONE: Record<string, "ok" | "warn" | "accent" | undefined> = {
  active: undefined, // a status, so not coral (BRAND.md)
  "on-hold": "warn",
  complete: "ok",
};

export function NextTab({ state }: { state: AsyncState<NextStepsReport> }) {
  return (
    <Section
      title="Open next steps"
      state={state}
      count={(v) => v.total}
      emptyText="No mission README or session summary has an unchecked “- [ ]” line. Next steps written as plain bullets are not picked up."
      footnote={(v) => ({
        text: `${v.total} open across ${v.missions.length} missions, most recently active first. Lines inside code blocks are skipped.`,
      })}
    >
      {(report) => (
        <Stack gap={7}>
          {report.missions.map((m) => (
            <MissionGroup key={m.home} group={m} />
          ))}
        </Stack>
      )}
    </Section>
  );
}

/** The open next steps on the Health page: the first missions' steps, and the way to all of them (Q97). */
export function NextPreview({ report }: { report: NextStepsReport }) {
  const state: AsyncState<NextStepsReport> = report.total ? ready(report) : empty();
  return (
    <Section
      title="Open next steps"
      state={state}
      count={(v) => v.total}
      action={{ label: "All in Next steps", href: "/library/next" }}
      emptyText="No mission README or session summary has an unchecked “- [ ]” line."
    >
      {(r) => (
        <Stack gap={7}>
          {r.missions.slice(0, 2).map((m) => (
            <MissionGroup key={m.home} group={m} />
          ))}
        </Stack>
      )}
    </Section>
  );
}

/** How many problems the content checks found (the Health page's header line). */
export const contentCheckCount = (r: HealthReport) =>
  r.brokenLinks.length + r.missionProblems.length + r.sessionGaps.length + r.staleReports.length + r.staleInbox.length + r.roadmapProblems.length;

/** How many problems the knowledge checks found. */
export const knowledgeCheckCount = (r: KnowledgeHealth) => healthProblemCount(r);

function MissionGroup({ group }: { group: MissionSteps }) {
  const title = displayTitle({ title: group.title, id: group.missionId ?? undefined, slug: group.mission });
  return (
    <div className="lh-group">
      <Row gap={4} align="baseline" className="lh-group-head">
        {group.missionId ? (
          <Link href={itemHref(group.missionId)} className="lh-group-title" title={group.mission}>
            {title}
          </Link>
        ) : (
          <Text role="title" truncate title={group.mission}>
            {title}
          </Text>
        )}
        {group.status && (
          <Chip tone={STATUS_TONE[group.status]} quiet>
            {group.status}
          </Chip>
        )}
        <Spacer />
        <Text role="meta" tone="faint" nowrap>
          {group.steps.length} open · {ago(group.activity)}
        </Text>
        <NextStepsAllTasks stepKeys={group.steps.filter((s) => !s.taskId).map((s) => s.key)} missionTitle={title} />
      </Row>
      <MoreRows limit={8}>
        {group.steps.map((s, i) => (
          <ListRow key={`${s.sourceId}|${i}`}>
            <span className="lh-box" aria-hidden />
            {/* Task lines are raw markdown; a row shows them as text. The text
                opens the file; the button on the right makes a task. */}
            <Link href={itemHref(s.sourceId)} className="ns-text" title={plainText(s.text, 600)}>
              <Text role="body" className="ns-clamp">
                {plainText(s.text, 600)}
              </Text>
            </Link>
            {s.heading && (
              <Text role="meta" tone="faint" truncate className="lh-heading" title={plainText(s.heading, 200)}>
                {plainText(s.heading, 80)}
              </Text>
            )}
            <Text role="meta" tone="faint" truncate className="lh-source" title={s.sourceId}>
              {s.sourceLabel === "README" ? "README" : humanizeSlug(s.sourceLabel)}
            </Text>
            <NextStepTask stepKey={s.key} taskId={s.taskId} />
          </ListRow>
        ))}
      </MoreRows>
    </div>
  );
}

// --------------------------------------------------------------- knowledge

interface KRow {
  key: string;
  title: string;
  meta: string;
  href?: string;
  tone?: "ok" | "warn" | "danger" | "accent";
}

/** Knowledge health (@dodd/lessons knowledgeHealth): is what sessions learn from
 *  still true, findable and loadable? The monthly maintenance review uses the
 *  same checks. */
export function KnowledgeTab({ report, error }: { report?: KnowledgeHealth; error?: AsyncState<never> }) {
  const pick = (rows: (r: KnowledgeHealth) => KRow[]): AsyncState<KRow[]> => (report ? listState(rows(report)) : (error ?? empty()));
  const lessonHref = (id: string) => itemHref(`vault/lessons/${id}/README.md`);
  const kb = (b: number) => `${(b / 1024).toFixed(1)} KB`;
  const days = report?.staleDays ?? 90;
  return (
    <Stack gap={7}>
      <KSection
        title="Lesson problems"
        state={pick((r) => [
          ...r.lessons.problems.filter((p) => p.errors.length).map((p) => ({ key: `e:${p.id}`, title: p.id, meta: p.errors.join("; "), href: lessonHref(p.id), tone: "danger" as const })),
          ...r.lessons.deadSources.map((s, i) => ({ key: `s:${s.id}:${i}`, title: s.id, meta: `source: ${s.detail ?? s.source}`, href: lessonHref(s.id), tone: "warn" as const })),
          ...r.lessons.dangling.map((d) => ({ key: `d:${d.id}`, title: d.id, meta: `superseded_by "${d.superseded_by}" is not a lesson`, href: lessonHref(d.id), tone: "warn" as const })),
          ...r.lessons.duplicates.map((d) => ({ key: `u:${d.join()}`, title: d.join(", "), meta: "same title: merge or tell them apart", tone: "warn" as const })),
        ])}
        emptyBrief="Every lesson validates"
        emptyText="Every lesson validates, its sources resolve, and no two share a title. A lesson with an error is left out of the hooks."
        action={{ label: "Lessons", href: "/library/lessons?tab=lessons" }}
      />
      <KSection
        title={`Lessons not verified for ${days} days`}
        state={pick((r) => r.lessons.stale.map((s) => ({ key: s.id, title: s.title, meta: `${s.id} · last verified ${s.last_verified} (${s.days} days)`, href: lessonHref(s.id), tone: "accent" as const })))}
        emptyBrief="No lesson is overdue for a check"
        emptyText={`Every active lesson was confirmed in the last ${days} days. Re-check an old one, then press Verified on the Lessons page.`}
      />
      <KSection
        title={`Known issues open but not seen for ${days} days`}
        state={pick((r) => r.knownIssues.staleOpen.map((k) => ({ key: k.id, title: `${k.id} ${k.title}`, meta: `last seen ${k.lastSeen} (${k.days} days): still open, mitigated or resolved?`, href: itemHref("vault/learnings/known-issues/README.md"), tone: "accent" as const })))}
        emptyBrief="No known issue is stale"
        emptyText="Every open known issue was seen recently."
      />
      <KSection
        title="Session logs failing their schema"
        state={pick((r) => r.logs.invalidV2.map((l) => ({ key: l.rel, title: l.rel, meta: l.errors.join("; "), href: itemHref(l.rel.replace(/interaction-log\.md$/, "summary.md")), tone: "warn" as const })))}
        emptyBrief="Every session log validates"
        emptyText={report ? `Every log validates (${report.logs.v3 ?? 0} lean summaries on v3, ${report.logs.v2} interaction logs on v2, ${report.logs.v1} older, not held to it).` : "Every log validates."}
      />
      <KSection
        title="Vault sources that do not resolve"
        state={pick((r) => r.vaultSources.map((s, i) => ({ key: `${s.item}:${i}`, title: s.item, meta: s.detail ?? s.source, href: itemHref(s.item), tone: "warn" as const })))}
        emptyBrief="Every vault source resolves"
        emptyText="Every sources: entry on vault items resolves (a path exists, its lines are in range, its digest matches)."
      />
      <KSection
        title="Loaded into every session"
        state={pick((r) => [
          ...r.instructions.files.map((f) => ({ key: f.file, title: f.file.split(/[\\/]/).slice(-2).join("/"), meta: f.missing ? "missing: this import does not resolve" : kb(f.bytes), tone: (f.missing ? "danger" : "ok") as KRow["tone"] })),
          ...(r.instructions.importsUnapproved ? [{ key: "imports", title: "External imports not approved", meta: "start claude interactively in the workspace, accept the prompt, check /memory", tone: "danger" as const }] : []),
          ...(r.instructions.memoryIndex
            ? [{ key: "memory", title: "MEMORY.md", meta: `${r.instructions.memoryIndex.lines} lines, ${kb(r.instructions.memoryIndex.bytes)}${r.instructions.memoryIndex.overLimit ? ": over the 200-line / 25 KB load limit" : ""}`, tone: (r.instructions.memoryIndex.overLimit ? "danger" : "ok") as KRow["tone"] }]
            : []),
          { key: "total", title: "In all", meta: `about ${kb(r.instructions.alwaysLoadedBytes)} (~${Math.round(r.instructions.alwaysLoadedBytes / 4000)}K tokens) before the first message`, tone: "accent" as const },
        ])}
        emptyBrief="No CLAUDE.md in the workspace"
        emptyText="No CLAUDE.md in the workspace."
      />
    </Stack>
  );
}

// ----------------------------------------------------------------- sections

function KSection({ title, state, emptyText, emptyBrief, action }: { title: string; state: AsyncState<KRow[]>; emptyText: string; emptyBrief?: string; action?: { label: string; href: string } }) {
  return (
    <Section title={title} state={state} count={(v) => v.length} action={action} emptyText={emptyText} emptyBrief={emptyBrief}>
      {(rows) => (
        <MoreRows limit={10}>
          {rows.map((r) => r.href && r.title.includes("/") ? (
            // A path row: the text opens the document, the copy control takes the whole path (a link cannot hold a button).
            <ListRow key={r.key}>
              <Dot tone={r.tone} />
              <Link href={r.href} className="ns-text lh-cell" title={`Open ${r.title}`}>
                <Stack gap={0} grow>
                  <Text truncate title={r.title}>
                    <MidEllipsis text={r.title} />
                  </Text>
                  <Text role="meta" tone="faint" truncate title={r.meta}>
                    {r.meta}
                  </Text>
                </Stack>
              </Link>
              <CopyValue value={r.title} label="the path" />
            </ListRow>
          ) : (
            <ListRow key={r.key} href={r.href}>
              <Dot tone={r.tone} />
              <Stack gap={0} grow>
                <Text truncate title={r.title}>
                  {r.title.includes("/") ? <MidEllipsis text={r.title} /> : r.title}
                </Text>
                <Text role="meta" tone="faint" truncate title={r.meta}>
                  {r.meta}
                </Text>
              </Stack>
              {r.title.includes("/") ? <CopyValue value={r.title} label="the path" /> : null}
            </ListRow>
          ))}
        </MoreRows>
      )}
    </Section>
  );
}

