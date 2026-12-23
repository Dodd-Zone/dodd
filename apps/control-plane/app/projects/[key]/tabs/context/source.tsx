"use client";

// One source of the Context tab in full, in the panel beside the list (frame 0052): its text as a document or as it is written, where it
// comes from, and the updates that wait to change it. Reading it writes nothing. The dashboard changes no source: agents propose (D26).

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { CodeBlock, CopyButton, Disclosure, Document, InlineAlert, LocalTabs, PanelSection, Path, Row, RowList, TabList, TabPanel, Tag, TextLink, Time, type RecordHeaderProps } from "@dodd/ui";
import type { RecordKind } from "@/components/page/RecordPanel";
import { useProjectPage } from "@/components/projects/project-context";
import type { ContextSource } from "@/lib/data/project-context";
import { watchPictures } from "@/lib/outside-pictures";
import type { OpenedSource, WaitingUpdate } from "./load";

export const tagOf = ({ shared }: ContextSource) => <Tag key="whose" kind="kind" label={shared ? "Shared" : "Own"} />;
export const mainTag = ({ main }: ContextSource) => (main ? <Tag key="main" kind="kind" label="Main" /> : null);

export const waitingCount = (updates: WaitingUpdate[]) => updates.filter((u) => u.counts).length || undefined;

/** An update that waits, on its way to Review, where it is decided. That it waits is said by the heading; a state is said when something is wrong. */
export function WaitingRow({ update: { id, title, effect, waitingSince, state } }: { update: WaitingUpdate }) {
  const { clock } = useProjectPage();
  return (
    <Row
      as={Link} href={`/review?item=${encodeURIComponent(id)}`} title={title} note={effect}
      meta={[waitingSince ? <Time key="since" value={waitingSince} {...clock} format="ago" exact="row" /> : null]} status={state.role === "info" ? undefined : { kind: "attention", label: state.word }}
    />
  );
}

const headerOf = (source: ContextSource): RecordHeaderProps => ({ title: source.title, facts: [tagOf(source), mainTag(source)] });

/** The tabs stand in the header and their panels in the body: both follow the address. */
function Views({ children }: { children: ReactNode }) {
  const view = useSearchParams().get("view") === "raw" ? "raw" : "formatted";
  const show = (to: string) => {
    const at = new URL(window.location.href);
    if (to === "raw") at.searchParams.set("view", to);
    else at.searchParams.delete("view");
    window.history.replaceState(null, "", at);
  };
  return <LocalTabs id="source-view" tabs={[{ id: "formatted", label: "Formatted" }, { id: "raw", label: "Raw" }]} value={view} onValueChange={show}>{children}</LocalTabs>;
}

function Revision({ source: { at, digest, owner, origin, review, library } }: { source: OpenedSource }) {
  const { clock } = useProjectPage();
  return (
    <Disclosure label="Source revision" detail={at ? <Time value={at} {...clock} format="ago" exact={false} /> : undefined}>
      <dl data-part="facts">
        {at ? <><dt>Changed</dt><dd><Time value={at} {...clock} format="ago" /></dd></> : null}
        {digest ? <><dt>Revision</dt><dd data-part="digest"><code>{digest.slice(0, 12)}</code> <CopyButton value={digest} label="Copy the whole revision" words="Copy" /></dd></> : null}
        <dt>Belongs to</dt><dd>{owner === "shared" ? "Several projects" : owner}</dd>
        <dt>Why it is here</dt><dd>{origin}</dd>
        {review ? <><dt>Review</dt><dd>{review}</dd></> : null}
      </dl>
      {library ? <p><TextLink as={Link} href={library} label="Open in the Library" kind="page" /></p> : null}
    </Disclosure>
  );
}

function Text({ source: { html, fields }, level }: { source: OpenedSource; level: 2 | 3 }) {
  const text = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!text.current) return;
    // The other documents a text names open in the Library.
    for (const a of text.current.querySelectorAll<HTMLAnchorElement>("a.wiki-link[data-target-id]")) a.href = `/library?item=${encodeURIComponent(a.dataset.targetId!)}`;
    return watchPictures(text.current);
  }, [html]);
  return <Document ref={text} html={html} headingLevel={level === 2 ? 3 : 4} fields={fields} />;
}

function Source({ source, level }: { source: OpenedSource; level: 2 | 3 }) {
  const raw = useSearchParams().get("view") === "raw";
  const { path, why, waiting, text } = source;
  return (
    <>
      <div className="dodd-panel-section" data-part="source">
        {why ? <InlineAlert tone="error" text="This source can't be shown" sources={[{ name: path, reason: why }]} /> : null}
        <Revision source={source} />
      </div>
      {waiting.length ? <PanelSection title="Waiting updates" count={waitingCount(waiting)} level={level}><RowList label="Waiting updates of this source">{waiting.map((u) => <WaitingRow key={u.id} update={u} />)}</RowList></PanelSection> : null}
      {why ? null : (
        <div className="dodd-panel-section"><Views>
          <TabPanel tab="formatted"><Text source={source} level={level} /></TabPanel>
          {/* Up to 1 MB, line by line: only for who asks for it. */}
          <TabPanel tab="raw">{raw ? <CodeBlock name={path} code={text} /> : null}</TabPanel>
        </Views></div>
      )}
    </>
  );
}

/** `key`: of the project whose tab it is. */
export const sourceKind = (key: string): RecordKind<OpenedSource, ContextSource> => ({
  noun: "source",
  param: "item",
  parts: ["view"],
  words: {
    missing: `${key} has no such source. It may have been moved, renamed or taken out of project-context.yaml.`,
    gone: `${key} doesn't have this source any more. It may have been moved, renamed or taken out of project-context.yaml. What you see is from before.`,
  },
  from: `/api/projects/${encodeURIComponent(key)}/source`,
  all: { href: `/projects/${encodeURIComponent(key)}?tab=context`, label: "All sources" },
  of: (source) => source.id,
  known: headerOf,
  header: (source) => ({ ...headerOf(source), details: <Path path={source.path} />, tabs: source.why ? undefined : <Views><TabList label="How the source is shown" /></Views> }),
  sections: (source, at) => <Source source={source} {...at} />,
});
