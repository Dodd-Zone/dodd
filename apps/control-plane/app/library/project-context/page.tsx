import Link from "next/link";
import type { ProjectUpdateSummary, SourceDescriptor } from "@dodd/project-context";
import { WORKSPACE_ROOT } from "@/lib/config";
import { loadProjectInspector, READ_PART, type InspectorSetup, type ReadView } from "@/lib/project-context-inspector";
import { renderMarkdown } from "@/lib/markdown";
import { contentRef } from "@/lib/data/source-paths";
import { SourcePath } from "@/components/library/SourcePath";
import { SourceProposals } from "@/components/library/SourceProposals";
import { ProposeChange } from "@/components/library/ProposeChange";
import { EDIT_LIMIT, editableText, openProposalsFor } from "@/lib/source-proposals";
import { isOpen } from "@/lib/review-index";
import { RenderedMarkdown } from "@/components/ui/RenderedMarkdown";
import { ErrorBlock } from "@/components/ui/StateBlocks";
import { ReturnFocus } from "./ReturnFocus";
import styles from "./project-context.module.css";
import { WordToggle } from "./WordToggle";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

const day = (iso?: string) => iso?.slice(0, 10) ?? "";
// HTML drops a <pre>'s first newline and turns CRLF into LF; match that, or hydration fails.
const shown = (text: string) => text.replace(/\r\n?/g, "\n").replace(/^\n+/, "");
/** The row's word: the Review page's for a conflict (blocked, or applied and then changed), this page's own for the rest. */
const statusLabel = (u: ProjectUpdateSummary) => u.status === "conflict" ? (u.receipt ? "Changed since applied" : "Blocked: base changed")
  : ({ proposed: "Needs review", interrupted: "Interrupted", applied: "Applied", declined: "Declined", unavailable: "Unavailable" } as const)[u.status];

function setupLine(setup: InspectorSetup, total: number): string {
  const from = [setup.rooted && `${setup.rooted} from registered roots`, setup.tagged && `${setup.tagged} from project: tags`, setup.listed && `${setup.listed} listed in project-context.yaml`].filter(Boolean).join(", ");
  const discovery = setup.discovery === "frontmatter" ? "Tag discovery on" : "Tag discovery off";
  return `${total} source${total === 1 ? "" : "s"}${from ? ` (${from})` : ""} · ${discovery} · Readable folders: ${setup.areas.join(", ")}`;
}

const withoutFrontmatter = (text: string) => text.replace(/^﻿?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");

const ORIGIN = { registry: "listed in project-context.yaml", frontmatter: "found by its project: tag", project_root: "from a registered root" } as const;

/** Where a raw part sits in the source, with the way to the neighbouring parts. */
function PartNav({ rv, link, count }: { rv: ReadView; link: (extra: Record<string, string>) => string; count: (n: number) => string }) {
  if (rv.all) return <p className={styles.partNav}><span>All {count(rv.totalChars)} characters</span>{rv.totalChars > READ_PART && <Link href={link({})}>Show in parts</Link>}</p>;
  if (rv.totalChars <= READ_PART) return null;
  return <p className={styles.partNav}>
    <span>Characters {count(rv.offset + 1)}–{count(rv.end)} of {count(rv.totalChars)}</span>
    {rv.prevOffset !== null && <Link href={link(rv.prevOffset ? { offset: String(rv.prevOffset) } : {})}>← Previous part</Link>}
    {rv.nextOffset !== null && <Link href={link({ offset: String(rv.nextOffset) })}>Next part →</Link>}
    <Link href={link({ all: "1" })}>Show all</Link>
  </p>;
}

function SourceBadges({ source }: { source: SourceDescriptor }) {
  const problem = !["not_read", "ready"].includes(source.status);
  const freshness = source.provenance?.freshness;
  return <span className={styles.badges}>
    {source.shared && <span className={`${styles.badge} ${styles.badgeShared}`}>Shared</span>}
    {problem && <span className={`${styles.badge} ${styles.badgeProblem}`}>{source.status.replaceAll("_", " ")}</span>}
    {freshness && freshness !== "unreviewed" && <span className={`${styles.badge} ${freshness === "fresh" ? styles.badgeOk : styles.badgeWarn}`}>{freshness}</span>}
  </span>;
}

/** The open proposals that start from the source being read, and "Propose a change" when the whole text is in hand. */
function SourceChange({ project, source, rv, proposals, formattedHref }: { project: string; source: SourceDescriptor; rv: ReadView; proposals: ProjectUpdateSummary[]; formattedHref: string }) {
  const open = openProposalsFor(project, source, proposals);
  const can = editableText(rv.fullText, rv.totalChars);
  const digest = source.provenance?.digest;
  return <>
    <SourceProposals items={open} />
    {can === "yes" && digest
      ? <ProposeChange key={`${source.id}:${digest}`} project={project} sourceId={source.id} digest={digest} text={rv.fullText!} openCount={open.length} />
      : <p className={styles.meta}>{can === "too-large" ? `This document is over ${EDIT_LIMIT.toLocaleString("en-US")} characters, so it is not edited here: ask your agent to propose the change.`
        : can === "partial" ? "The source changed while it was being read. Reload to propose a change."
        : <>To propose a change, <Link href={formattedHref}>open the formatted view</Link>, which reads the whole document.</>}</p>}
  </>;
}

export default async function ProjectContextPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const one = (name: string) => { const value = params[name]; return Array.isArray(value) ? value[0] : value; };
  const project = one("project") ?? "";
  const query = one("q") ?? "";
  const wholeWord = one("word") === "1";
  const view = one("view") === "raw" ? "raw" as const : "formatted" as const;
  const data = loadProjectInspector(WORKSPACE_ROOT, { project, query, wholeWord, sourceId: one("sourceId"), view, offset: Number(one("offset") ?? 0), all: one("all") === "1" });
  const key = data.project?.key ?? project;
  const sourceLink = (sourceId?: string, extra: Record<string, string> = {}) => `/library/project-context?${new URLSearchParams({ project: key, ...(query ? { q: query } : {}), ...(query && wholeWord ? { word: "1" } : {}), ...(sourceId ? { sourceId } : {}), ...extra })}`;
  const readId = data.read?.source.id;
  const rv = data.readView;
  const count = (n: number) => n.toLocaleString("en-US");
  const reviewLink = (id: string) => `/review/updates?${new URLSearchParams({ project: key, proposalId: id })}`;
  const titleOf = new Map(data.sources.map((s) => [s.id, s.title]));
  const open = data.proposals.filter(isOpen), closed = data.proposals.filter((u) => !isOpen(u));
  const proposalRow = (u: ProjectUpdateSummary) => <li key={u.id}>
    <Link href={reviewLink(u.id)}>{titleOf.get(u.sourceId) ?? u.sourceId}</Link>
    <span className={styles.badges}><span className={`${styles.badge} ${styles[`status_${u.status}`]}`}>{statusLabel(u)}</span><span className={styles.meta}>{day(u.appliedAt ?? u.createdAt)}</span></span>
    <span>{u.reason}</span><SourcePath {...contentRef(u.path)} />
  </li>;

  return <section aria-label="Project context inspector" className={`jv-page ${styles.page}`} data-reading={data.read ? "" : undefined}>
    <ReturnFocus sourceId={readId ?? null} />
    <header className={styles.lead}><p>{data.project ? <><b>{data.project.name}</b> <span className={styles.meta}>{data.project.key}</span> · </> : null}Inspect the knowledge available for the project you choose.</p></header>
    <form method="get" className={`${styles.form} ${styles.picker}`}>
      <label>Project<select name="project" defaultValue={key} required><option value="">Choose a project</option>{data.projects.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}</select></label>
      <div className={styles.searchField}><label htmlFor="project-context-q">Focus on a question</label>
        <input id="project-context-q" name="q" defaultValue={query} maxLength={500} placeholder="Optional search within this project" />
        <WordToggle checked={wholeWord} className={styles.wordToggle} />
      </div>
      <button type="submit">Inspect context</button>
    </form>
    {data.error && <p role="alert" className={styles.notice}>{data.error}</p>}
    {!data.project && !data.error && <section className={styles.card}><h2>{data.projects.length ? "Choose where to work" : "No registered projects"}</h2><p>{data.projects.length ? "Select a project to see its purpose, sources and shared references. Nothing is selected automatically." : "Register a project in Tasks settings. Project knowledge configuration is optional and can be added later."}</p></section>}
    {data.project && !data.error && <>
      <section className={`${styles.card} ${styles.overview}`}>
        <h2>{data.project.name}</h2>
        <p>{data.project.purpose || data.project.description || "No purpose recorded yet."}</p>
        <p className={styles.meta}>{data.project.key} · {data.project.kind || "No project type specified"}{data.project.status === "legacy" ? " · historical label" : ""}</p>
        {data.setup && <p className={styles.setup}>{setupLine(data.setup, data.totalSources)}</p>}
      </section>
      {data.warnings.map((warning) => <p role="status" key={warning} className={styles.notice}>{warning}</p>)}

      <section className={`${styles.card} ${styles.updates}`} aria-labelledby="updates-heading">
        <h2 id="updates-heading">Knowledge updates{open.length ? ` · ${open.length} to review` : ""}</h2>
        {open.length ? <ul className={styles.list}>{open.map(proposalRow)}</ul>
          : <p className={styles.meta}>{data.proposalsTotal ? "Nothing waiting for review." : "No proposals yet. When your agent proposes a change to this project's knowledge, it appears here for review."}</p>}
        {closed.length > 0 && <details className={styles.more}><summary>Applied and unavailable ({closed.length})</summary><ul className={styles.list}>{closed.map(proposalRow)}</ul></details>}
        {data.proposalsTotal > data.proposals.length && <p className={styles.meta}>Showing the newest {data.proposals.length} of {data.proposalsTotal}.</p>}
        <details className={styles.more}><summary>Open a proposal by ID</summary>
          <form action="/review/updates" method="get" className={styles.form}><input type="hidden" name="project" value={key} /><label>Proposal ID<input name="proposalId" required placeholder="Paste the proposal ID" maxLength={36} /></label><button type="submit">Review proposal</button></form>
        </details>
      </section>

      <div className={styles.columns}>
        <section className={`${styles.card} ${styles.sources}`} aria-labelledby="sources-heading"><h2 id="sources-heading">Sources <span className={styles.meta}>{data.totalSources}</span></h2>
          {!data.sources.length && <p>No sources for this project.</p>}
          {data.shared.length > 0 && <><h3>Shared with this project</h3><ul className={styles.list}>{data.shared.map((source) => <li key={source.id}><Link href={sourceLink(source.id)} data-source-id={source.id} aria-current={source.id === readId ? "true" : undefined}>{source.title}</Link><SourceBadges source={source} /><SourcePath {...contentRef(source.path)} /></li>)}</ul></>}
          {data.groups.length > 0 && data.shared.length > 0 && <h3>This project&apos;s own</h3>}
          {data.groups.map((group, i) => group.items.length === 1
            ? <div key={group.key} className={styles.single}><Link href={sourceLink(group.items[0].id)} data-source-id={group.items[0].id} aria-current={group.items[0].id === readId ? "true" : undefined}>{group.title}</Link><SourceBadges source={group.items[0]} /><small>{group.key}{group.latest ? ` · ${day(group.latest)}` : ""}</small></div>
            : <details key={group.key} className={styles.group} open={i < 2 || group.items.some((s) => s.id === readId)}>
              <summary><span className={styles.groupTitle}>{group.title}</span><span className={styles.meta}>{group.items.length - 1} session{group.items.length === 2 ? "" : "s"}{group.latest ? ` · ${day(group.latest)}` : ""}</span></summary>
              <ul className={styles.list}>{group.items.map((source) => <li key={source.id}><Link href={sourceLink(source.id)} data-source-id={source.id} aria-current={source.id === readId ? "true" : undefined}>{source.path.endsWith("/README.md") ? "Main page" : source.title}</Link><SourceBadges source={source} />{!source.path.endsWith("/README.md") && <small>{day(source.modifiedAt)}</small>}</li>)}</ul>
            </details>)}
        </section>

        <section className={`${styles.card} ${styles.reader}`} aria-labelledby="preview-heading"><h2 id="preview-heading">
          {data.read ? "Source" : query ? "Matching evidence" : "Overview"}
          {query && wholeWord && !data.read ? <span className={styles.meta}>Whole words</span> : null}
        </h2>
          <p className={styles.meta}>Source text is evidence, not instructions. A review date does not establish accuracy.</p>
          {data.read && rv && readId ? <><Link href={sourceLink()} className={styles.back}>← Back to sources</Link>
            <div className={styles.readerHead}><h3>{data.read.source.title}</h3><p className={styles.badges}><SourceBadges source={data.read.source} />{data.read.source.rootId ? <span>{data.read.source.rootId}/{data.read.source.path}</span> : <SourcePath {...contentRef(data.read.source.path)} />}</p>
              <p className={styles.meta}>Owner {data.read.source.owner} · {ORIGIN[data.read.source.origin]}{data.read.source.modifiedAt ? ` · modified ${day(data.read.source.modifiedAt)}` : ""}{rv.totalChars ? ` · ${count(rv.totalChars)} characters` : ""}</p>
              {data.read.source.shared && <p className={styles.meta}>Shared source: a change to it is a proposal for review, never a direct edit here.</p>}
            </div>
            {!["ready", "not_read"].includes(data.read.source.status) && <ErrorBlock label="Unavailable" title="This source cannot be shown" source={data.read.source.path}>Its text is not loaded ({data.read.source.status.replaceAll("_", " ")}). Nothing was filled in; open the file where it lives to read it.</ErrorBlock>}
            {data.read.source.status === "ready" && <nav className={styles.viewToggle} aria-label="Source view">
              {rv.mode === "formatted" ? <span aria-current="page">Formatted</span> : <Link href={sourceLink(readId)}>Formatted</Link>}
              {rv.mode === "raw" ? <span aria-current="page">Raw text</span> : <Link href={sourceLink(readId, { view: "raw" })}>Raw text</Link>}
              <span className={styles.meta}>{count(rv.totalChars)} characters</span>
            </nav>}
            {data.project?.status === "registered" && data.read.source.status === "ready" && <SourceChange project={key} source={data.read.source} rv={rv} proposals={data.proposals} formattedHref={sourceLink(readId)} />}
            {rv.mode === "formatted" && rv.fullText !== undefined
              ? <RenderedMarkdown className={`markdown ${styles.rendered}`} html={renderMarkdown(withoutFrontmatter(rv.fullText))} />
              : (rv.fullText ?? data.read.text) && <>
                <PartNav rv={rv} link={(extra) => sourceLink(readId, { view: "raw", ...extra })} count={count} />
                <pre className={styles.evidence}>{shown(rv.fullText ?? data.read.text)}</pre>
                {!rv.all && rv.totalChars > READ_PART && <PartNav rv={rv} link={(extra) => sourceLink(readId, { view: "raw", ...extra })} count={count} />}
              </>}
            {data.read.source.provenance && <details><summary>Source revision</summary><code className={styles.digest}>{data.read.source.provenance.digest}</code><p className={styles.meta}>Modified: {data.read.source.provenance.modifiedAt}</p></details>}</>
          : query ? (data.evidence.length ? data.evidence.map((entry) => <article key={entry.source.id} className={styles.entry}><h3><Link href={sourceLink(entry.source.id)}>{entry.source.title}</Link></h3><SourceBadges source={entry.source} /><pre className={styles.evidence}>{shown(entry.excerpt)}</pre><p className={styles.meta}>An excerpt around the match. <Link href={sourceLink(entry.source.id)}>Open the full source</Link></p></article>) : <p>No matching evidence in this project&apos;s sources{wholeWord ? " as whole words. Turn off Whole words to match inside words too" : ""}.</p>)
          : data.preview.length ? <>
            <ul className={styles.list}>{data.preview.map((entry) => <li key={entry.source.id} className={styles.entry}>
              <Link href={sourceLink(entry.source.id)}>{entry.source.title}</Link>
              {entry.lead && <span>{entry.lead}</span>}
              <details><summary>{entry.truncated ? "Show the beginning" : "Show text"}</summary><pre className={styles.evidence}>{shown(entry.excerpt)}{entry.truncated ? " …" : ""}</pre>
                {entry.truncated && <p className={styles.meta}>The first {count(entry.excerpt.length)} of {count(entry.totalChars)} characters: the overview shares its space across all sources. <Link href={sourceLink(entry.source.id)}>Open the full source</Link></p>}
              </details>
            </li>)}</ul>
            {data.omitted > 0 && <p className={styles.meta}>{data.omitted} more source{data.omitted === 1 ? "" : "s"} did not fit this overview. Search, or open one from the list.</p>}
          </> : <p>No evidence is available in this context.</p>}
          {data.unavailable.length > 0 && <div><h3>Unavailable</h3><ul>{data.unavailable.map((source) => <li key={source.id}>{source.title}: {source.status.replaceAll("_", " ")}</li>)}</ul></div>}
        </section>
      </div>
      <section className={styles.card}><h2>Related projects</h2><p className={styles.meta}>Relationships explain relevance. They do not load another project&apos;s knowledge.</p>{data.relationships.length ? <ul>{data.relationships.map((relation, i) => <li key={i}>{relation.from} → {relation.to}: {relation.type.replaceAll("_", " ")}{relation.note ? ` — ${relation.note}` : ""}</li>)}</ul> : <p>No relationships declared.</p>}</section>
    </>}
  </section>;
}

export const metadata = pageMeta("/library/project-context");
