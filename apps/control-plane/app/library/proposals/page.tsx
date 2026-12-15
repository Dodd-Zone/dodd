// Proposals (/library/proposals): improvement ideas from sessions, waiting for a
// decision about where they go.
//
//   pending   ideas from session logs' improvement-candidates (proposals-intake, daily)
//             and, once, the "Improvements" bullets of older summaries; the ideas
//             more sessions raised come first. Filter by layer, or by the action a
//             suggestion (dodd:improve) recommends.
//   sent      ideas sent to an issue or a task, until they are marked done
//   decided   the last 30 decisions and where each went
//
// The data is lib/data/proposals.ts (@dodd/lessons proposals.mjs). docs/shipping.md,
// "Ideas from sessions".

import Link from "next/link";

import { Row, Stack } from "@/components/primitives/layout";
import { Text } from "@/components/primitives/text";
import { Section, ListRow, Dot } from "@/components/primitives/section";
import { MoreRows } from "@/components/primitives/more";
import { ready, empty, failed, type AsyncState } from "@/components/primitives/async";
import { ProposalCard } from "@/components/library/ProposalCard";
import { MergeTargetsProvider } from "@/components/library/MergeTargets";
import { getProposalsState, type ProposalsState } from "@/lib/data/proposals";
import { contentRef } from "@/lib/data/source-paths";
import { ago } from "@/lib/format/display";
import { matchesProposalSource, proposalSourceFilter } from "@/lib/proposal-source-filter";
import type { ProposalItem } from "@dodd/lessons";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

const PAGE = 25;
const itemHref = (id: string) => `/library?item=${encodeURIComponent(id)}`;
const listState = <T,>(rows: T[]): AsyncState<T[]> => (rows.length ? ready(rows) : empty());

function query(params: Record<string, string | null>): string {
  const q = Object.entries(params)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`)
    .join("&");
  return `/library/proposals${q ? `?${q}` : ""}`;
}

function cardProps(i: ProposalItem, data: ProposalsState | null, titles: Map<string, string>) {
  return {
    cid: i.cid,
    title: i.draft.title,
    summary: i.draft.summary,
    detail: i.draft.detail,
    layer: i.draft.layer,
    evidence: i.draft.evidence ?? [],
    source: contentRef(i.source.path, i.source.date ?? null),
    mentions: (i.mentions ?? []).map((m) => contentRef(m.path, m.date)),
    openIssue: i.openIssue,
    reviewNotice: [i.supersededBy ? "A newer source revision is queued; compare it before deciding this older draft." : "", i.revises ? "New source revision; the previous review is preserved." : "", i.possibleDuplicates?.length ? "Similar proposals exist. Compare them before merging." : "", i.issueLookup?.status === "error" ? "Issue lookup failed; any issue link below is from the last successful check." : ""].filter(Boolean).join(" "),
    repo: data?.repo ?? null,
    instanceKind: data?.instance?.kind ?? null,
    status: i.status,
    sentTo: i.outcome?.ref,
    suggestion: i.suggestion ? { ...i.suggestion, targetTitle: i.suggestion.target ? titles.get(i.suggestion.target) : undefined } : undefined,
  };
}

export default async function ProposalsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const all = params.all === "1";
  const layer = typeof params.layer === "string" ? params.layer : null;
  const suggested = typeof params.suggested === "string" ? params.suggested : null;
  const source = proposalSourceFilter(params.source);
  const sourceParam = source === "all" ? null : source;

  let data: ProposalsState | null = null;
  let error: AsyncState<never> | null = null;
  try {
    data = getProposalsState();
  } catch (e) {
    error = failed("Proposals", e instanceof Error ? e.message : String(e));
  }
  const pendingAll = data?.pending ?? [];
  const filtered = pendingAll.filter((i) => matchesProposalSource(i.source.kind, source) && (!layer || i.draft.layer === layer) && (!suggested || (suggested === "none" ? !i.suggestion : i.suggestion?.action === suggested)));
  const shown = all ? filtered : filtered.slice(0, PAGE);
  // Merge targets: the ideas on screen plus any a suggestion names, sent once (MergeTargetsProvider), not inside every card.
  const titles = new Map(pendingAll.map((i) => [i.cid, i.draft.title]));
  const wanted = new Set(shown.map((i) => i.suggestion?.target).filter(Boolean) as string[]);
  const others = [...shown, ...pendingAll.filter((i) => wanted.has(i.cid) && !shown.includes(i))].map((i) => ({ cid: i.cid, title: i.draft.title }));
  // One idea is open beside the list (the first on a wide screen); a phone shows the list until one is chosen (?idea=).
  const idea = typeof params.idea === "string" ? params.idea : null;
  const sentAll = data?.sent ?? [];
  const chosen = [...shown, ...sentAll].find((i) => i.cid === idea) ?? (idea ? null : shown[0] ?? sentAll[0] ?? null);
  const ideaHref = (cid: string | null) => {
    const q = query({ layer, suggested, source: sourceParam, all: all ? "1" : null, idea: cid });
    return q;
  };
  const ideaRow = (i: ProposalItem) => {
    const n = 1 + (i.mentions?.length ?? 0);
    return (
      <Link key={i.cid} role="listitem" href={ideaHref(i.cid)} className="kn-row" data-selected={i.cid === chosen?.cid ? "true" : undefined}>
        <span className="kn-row-main">
          <b>{i.draft.title}</b>
          <small>{i.cid}</small>
        </span>
        <span className="kn-row-seen">raised in {n}</span>
        <span className="kn-row-sug">{i.draft.layer}</span>
        <span className="kn-row-age">{ago(i.created)}</span>
      </Link>
    );
  };
  const layers = [...new Set(pendingAll.map((i) => i.draft.layer))].sort();
  const actions = new Map<string, number>();
  for (const i of pendingAll) actions.set(i.suggestion?.action ?? "none", (actions.get(i.suggestion?.action ?? "none") ?? 0) + 1);

  return (
    <Stack gap={6} className="jv-page ll-page">
      <Text role="meta" tone="muted">
        Improvement ideas sessions wrote down (improvement-candidates in their logs, read daily by proposals-intake). Decide where each goes: a
        core proposal opens an issue in {data?.repo ?? "the core repo"} for the ship path, a pack or workspace change becomes a task, knowledge
        becomes a lesson candidate, and an idea that is already built is marked done. A suggestion (left by dodd:improve) says which it recommends
        and why; Apply runs it. Nothing is posted until you press a button.
        {data?.instance?.kind === "work" ? " This is a work install: an issue whose text the leak scan flags is refused." : ""}
      </Text>
      {data?.intake?.errors.length ? <details><summary>{data.intake.errors.length} intake error(s); valid ideas were retained</summary>{data.intake.errors.map((e, i) => <p key={i}>{e.path}: {e.error}</p>)}</details> : null}
      {layers.length > 1 ? (
        <Row gap={3} align="baseline">
          <Text role="meta" tone="faint">
            Layer:
          </Text>
          <Link className="s-link" href={query({ suggested, source: sourceParam })} data-active={!layer ? "true" : undefined}>
            all
          </Link>
          {layers.map((l) => (
            <Link key={l} className="s-link" href={query({ layer: l, suggested, source: sourceParam })} data-active={layer === l ? "true" : undefined}>
              {l}
            </Link>
          ))}
        </Row>
      ) : null}
      {actions.size > 1 || !actions.has("none") ? (
        <Row gap={3} align="baseline">
          <Text role="meta" tone="faint">
            Suggested:
          </Text>
          <Link className="s-link" href={query({ layer, source: sourceParam })} data-active={!suggested ? "true" : undefined}>
            all
          </Link>
          {[...actions].sort((a, b) => b[1] - a[1]).map(([a, n]) => (
            <Link key={a} className="s-link" href={query({ layer, suggested: a, source: sourceParam })} data-active={suggested === a ? "true" : undefined}>
              {a === "none" ? "no suggestion" : a} ({n})
            </Link>
          ))}
        </Row>
      ) : null}

      <Row gap={3} align="baseline">
        <Text role="meta" tone="faint">Source:</Text>
        {([['all', 'all'], ['structured', 'structured logs and reports'], ['summary', 'older summary imports']] as const).map(([value, label]) => (
          <Link key={value} className="s-link" href={query({ layer, suggested, source: value === 'all' ? null : value })} data-active={source === value ? 'true' : undefined}>{label}</Link>
        ))}
      </Row>

      <div className="kn-split" data-detail={idea && chosen ? "" : undefined} data-solo={chosen ? undefined : ""}>
      <div className="kn-list">
      <Section
        title="Waiting for a decision"
        state={error ?? listState(shown)}
        count={() => filtered.length}
        countTone="warn"
        emptyTitle={layer || suggested || sourceParam ? "No waiting ideas match these filters" : "No ideas are waiting"}
        emptyAction={layer || suggested || sourceParam ? { label: "Clear filters", href: "/library/proposals" } : { label: "Open Sessions", href: "/sessions" }}
        emptyText="Sessions add ideas as improvement-candidates in their logs (the session-summary skill writes them); the proposals-intake job reads them daily."
        footnote={() => ({
          text: `${filtered.length > shown.length ? `${shown.length} of ${filtered.length} shown. ` : ""}Ideas raised in more sessions come first.${data?.backfilled ? ` Older summaries imported ${data.backfilled.slice(0, 10)}.` : ""}`,
        })}
        action={!all && filtered.length > shown.length ? { label: "Show all", href: `${query({ layer, suggested, source: sourceParam })}${layer || suggested || sourceParam ? "&" : "?"}all=1` } : undefined}
      >
        {(rows) => <div className="kn-rows" role="list" aria-label="Waiting ideas">{rows.map(ideaRow)}</div>}
      </Section>

      <Section
        title="Sent to an issue or a task"
        state={error ?? listState(sentAll)}
        count={(v) => v.length}
        emptyText="Nothing sent on and still open. An idea that became an issue or a task stays here until it is marked done."
      >
        {(rows) => <div className="kn-rows" role="list" aria-label="Sent ideas">{rows.map(ideaRow)}</div>}
      </Section>

      </div>
      {chosen ? (
      <aside className="kn-detail" aria-label="Idea">
          <>
            <Link className="kn-back" href={ideaHref(null)}>
              ← Back to the ideas
            </Link>
            <MergeTargetsProvider targets={others}>
              <ProposalCard key={chosen.cid} {...cardProps(chosen, data, titles)} />
            </MergeTargetsProvider>
          </>
      </aside>
      ) : null}
      </div>

      <Section title="Recently decided" state={error ?? listState(data?.decided ?? [])} count={(v) => v.length} emptyText="Nothing decided yet.">
        {(rows: ProposalItem[]) => (
          <MoreRows limit={10}>
            {rows.map((i) => (
              <ListRow key={i.cid} href={i.status === "issue" ? undefined : itemHref(i.source.path)}>
                <Dot tone={i.status === "rejected" || i.status === "merged" ? undefined : "ok"} hollow={i.status === "rejected" || i.status === "merged"} />
                <Stack gap={0} grow>
                  <Text truncate>{i.draft.title}</Text>
                  <Text role="meta" tone="faint" truncate title={[i.outcome?.ref, i.outcome?.note].filter(Boolean).join("\n")}>
                    {i.status}
                    {i.outcome?.was ? ` (was ${i.outcome.was})` : ""}
                    {i.outcome?.ref ? ` · ${i.outcome.ref}` : ""}
                    {i.outcome?.note ? ` · ${i.outcome.note}` : ""}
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

export const metadata = pageMeta("/library/proposals");
