"use client";

// The Context tab (frame 0052): what agents are given of this project. The sources with a search in them, beside it what the project is, the
// updates that wait or were decided, and the projects it is related to. A source opens beside them (source.tsx).
// Styles: app/styles/dodd-project.css. Pinned by scripts/project-context-tab.selftest.ts and e2e/specs/39-project-context.spec.mjs.

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useContext, useMemo, useRef, useState, useTransition } from "react";
import { EmptyState, GroupHeader, Icon, Key, Row, RowList, SearchField, SectionHeader, TextLink, Time } from "@dodd/ui";
import { ListContext } from "@/components/page/record-context";
import { useRecordPanel } from "@/components/page/RecordPanel";
import { Part } from "@/components/projects/Part";
import { useLast, useProjectPage } from "@/components/projects/project-context";
import { TabLink } from "@/components/projects/TabLink";
import type { ContextSource, FoundSource } from "@/lib/data/project-context";
import type { PageView } from "@/lib/pages/page-view";
import type { TabProject } from "@/lib/pages/project-tab";
import { counted } from "@/lib/pages/words";
import type { ContextView } from "./load";
import { mainTag, sourceKind, tagOf, waitingCount, WaitingRow } from "./source";

const enc = encodeURIComponent;
const BY = { me: "by me", agent: "by an agent", job: "by a job" } as const;

/** Whose it is, "Main" and its age: the same columns in every list of sources. */
const COLUMNS = { cells: [64, 48, { width: 88, end: true }] } as const;

type Open = ReturnType<typeof useRecordPanel<never, ContextSource>>["link"];
function SourceRow({ source, link, note }: { source: ContextSource; link: Open; note?: string }) {
  const { clock } = useProjectPage();
  return (
    <Row
      {...link(source.id)} title={source.title} note={note} fault={source.trouble}
      meta={[tagOf(source), mainTag(source), source.at ? <Time key="at" value={source.at} {...clock} format="ago" exact="row" /> : null]}
    />
  );
}

function Group({ label, sources, link }: { label: string; sources: ContextSource[]; link: Open }) {
  if (!sources.length) return null;
  return (
    <GroupHeader label={label} count={sources.length} level={3} defaultOpen>
      <RowList label={`${label} sources`} layout={COLUMNS}>{sources.map((s) => <SourceRow key={s.id} source={s} link={link} />)}</RowList>
    </GroupHeader>
  );
}

/** Enter searches; the cross and an empty field show all sources again. */
function Search({ project, query, wholeWord, results, onSearch }: { project: string; query: string; wholeWord: boolean; results?: number; onSearch: (query: string, wholeWord: boolean) => void }) {
  const [typed, setTyped] = useState({ text: query, of: query, asked: [] as string[] });
  // The answer to a search from here leaves the field alone, because somebody may have typed on. Back and Forward change the address under it.
  if (typed.of !== query) {
    const answered = typed.asked.indexOf(query);
    setTyped({ text: answered < 0 ? query : typed.text, of: query, asked: answered < 0 ? [] : typed.asked.slice(answered + 1) });
  }
  /** What the address says once every search from here is answered. */
  const last = typed.asked.at(-1) ?? query;
  const ask = (text: string, q: string) => {
    setTyped({ ...typed, text, asked: q === last ? typed.asked : [...typed.asked, q] });
    onSearch(q, q ? wholeWord : false);
  };
  return (
    <form role="search" onSubmit={(e) => { e.preventDefault(); ask(typed.text, typed.text.trim()); }}>
      <SearchField
        name="q" label={`Search in the sources of ${project}`} maxLength={500} value={typed.text} results={results}
        onChange={(e) => { const text = e.target.value; if (!text && last) ask("", ""); else setTyped({ ...typed, text }); }}
      />
    </form>
  );
}

export function ContextTab({ project, view }: { project: TabProject; view: PageView<ContextView> }) {
  const { key } = project;
  const { clock } = useProjectPage();
  const { asOf, changed } = useContext(ListContext);
  const { purpose, folders, byHeader, sources, total, found, related, moreRelated, query, wholeWord, partial } = view;
  const updates = useLast(view.updates);
  const list = useRef<HTMLDivElement>(null);
  const kind = useMemo(() => sourceKind(key), [key]);
  const { link, panel } = useRecordPanel(kind);
  const host = useMemo(() => ({ list, rows: sources, asOf, changed }), [sources, asOf, changed]);
  const own = sources.filter((s) => !s.shared), shared = sources.filter((s) => s.shared);
  const router = useRouter();
  const address = useSearchParams();
  const [searching, start] = useTransition();
  /** The open source stays open. */
  const at = (from: URLSearchParams | string, q: string, word: boolean) => {
    const to = new URLSearchParams(from);
    for (const [name, value] of [["q", q], ["word", q && word ? "1" : ""]] as const) if (value) to.set(name, value); else to.delete(name);
    return `/projects/${enc(key)}?${to}`;
  };
  const search = (q: string, word: boolean) => start(() => router.push(at(window.location.search, q, word), { scroll: false }));
  const history = `/review?${new URLSearchParams({ tab: "history", kind: "update", project: key })}`;
  return (
    <div className="dodd-page dodd-project-context" data-panel={panel ? "" : undefined}>
      <div data-part="list"><div data-part="columns">
        <div data-part="sources">
          <Search project={key} query={query} wholeWord={wholeWord} results={found?.total} onSearch={search} />
          <div ref={list} data-part="rows" role="group" aria-label="Sources" tabIndex={-1} className="dodd-focus" aria-busy={searching || undefined}>
            {found ? (
              <section aria-label="Matching evidence" data-part="found">
                <SectionHeader level={2} title="Matching evidence" count={found.total} action={<TextLink as={Link} kind="filter" href={at(address.toString(), query, !wholeWord)} label={wholeWord ? "Parts of words, too" : "Whole words only"} />} />
                {found.rows.length ? <RowList label="Matching evidence" layout={COLUMNS}>{found.rows.map((s: FoundSource) => <SourceRow key={s.id} source={s} link={link} note={s.words} />)}</RowList>
                  : partial.length ? null : <EmptyState text={`No source holds “${query}”${wholeWord ? " as a whole word" : ""}`} />}
                {found.total > found.rows.length ? <p data-part="more">The first {found.rows.length} of {found.total}. More words find fewer.</p> : null}
              </section>
            ) : null}
            <section aria-label="Sources" data-part="all">
              <SectionHeader level={2} title="Sources" />
              {sources.length ? <><Group label="Shared" sources={shared} link={link} /><Group label="Own" sources={own} link={link} /></>
                : partial.length ? null : <EmptyState text={`${key} has no sources yet. A document becomes one when ${byHeader ? "its header names the project, or " : ""}project-context.yaml lists it.`} />}
              {total > sources.length ? <p data-part="more">{sources.length} of {total} sources; a newer one may be missing here. The search looks into all of them.</p> : null}
            </section>
          </div>
        </div>
        <div data-part="about">
          <section aria-label="Purpose and summary" data-part="purpose">
            <SectionHeader level={2} title="Purpose and summary" />
            <div data-part="box">
              <p>{purpose ?? <>No purpose is written down yet. <TextLink as={TabLink} href={`/projects/${enc(key)}?tab=settings`} label="Write it in Settings" /></>}</p>
              <p data-part="setup">{counted(total, "source")}{total === sources.length && total ? `: ${own.length} own, ${shared.length} shared` : ""} · readable folders: {folders.length ? folders.map((f, i) => <span key={f}>{i ? ", " : ""}<code>{f}</code></span>) : "none"}</p>
            </div>
          </section>
          <Part id="updates" title="Waiting updates" view={updates} count={(v) => waitingCount(v.waiting)} none={(v) => (v.waiting.length ? null : `No updates wait for ${key}`)} rows={2}>
            {(v) => <RowList label="Waiting updates">{v.waiting.map((u) => <WaitingRow key={u.id} update={u} />)}</RowList>}
          </Part>
          {updates && !updates.error && updates.total ? <p data-part="decided"><TextLink as={Link} href={history} kind="more" label={`${updates.total}${updates.atLeast ? "+" : ""} decided ${updates.total === 1 && !updates.atLeast ? "update" : "updates"}`} /></p> : null}
          <section aria-label="Related projects" data-part="related">
            <SectionHeader level={2} title="Related projects" />
            {related.length ? (
              <RowList label="Related projects" layout={{ key: 88 }}>
                {related.map((r, i) => <Row key={`${r.key} ${i}`} as={Link} href={`/projects/${enc(r.key)}?tab=context`} recordKey={r.key} title={r.name ?? r.key} note={r.why} meta={[<Icon key="away" name="chevron-right" />]} />)}
              </RowList>
            ) : <EmptyState text="No project is named as related" />}
            {moreRelated ? <p data-part="more">{moreRelated} more in project-context.yaml.</p> : null}
          </section>
          {updates && !updates.error && updates.decided.length ? (
            <section aria-label="Recent" data-part="recent">
              <SectionHeader level={2} title="Recent" action={<TextLink as={Link} href={`/activity?project=${enc(key)}`} label="All activity" kind="more" />} />
              <RowList label="Recent updates">
                {updates.decided.map((u) => (
                  <Row
                    key={u.id} as={Link} href={`/review?tab=history&item=${enc(u.id)}`} title={u.title} status={{ kind: u.outcome === "applied" ? "done" : "off", label: u.outcome === "applied" ? "Applied" : "Declined" }}
                    meta={[u.decidedBy ? BY[u.decidedBy] : null, u.decidedAt ? <Time key="at" value={u.decidedAt} {...clock} format="ago" exact="row" /> : null, <Icon key="away" name="chevron-right" />]}
                  />
                ))}
              </RowList>
            </section>
          ) : null}
        </div>
      </div></div>
      {panel ? <div data-part="panel"><ListContext.Provider value={host}>{panel}</ListContext.Provider></div> : null}
    </div>
  );
}
