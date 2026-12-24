"use client";

// A page that a pack brings (frame 0065): the trail to the pack, the pack's pages as tabs, and what the page holds (lib/pages/pack-page.ts).
// Styles: app/styles/dodd-document.css. Pinned by scripts/pack-page.selftest.ts and e2e/specs/42-pack-pages.spec.mjs.

import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyState, InlineAlert, Skeleton, TextLink, Time } from "@dodd/ui";
import { DocumentFrame } from "@/components/page/DocumentFrame";
import { useLastView } from "@/components/page/use-last-view";
import { usePageRefresh } from "@/components/page/use-page-refresh";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import { HealthSources } from "@/components/pulse/HealthSources";
import { useRecordName } from "@/components/shell/RecordTitle";
import { PageTitle } from "@/components/shell/TopBar";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { TabStrip } from "@/components/ui/TabStrip";
import { packPageName } from "@/lib/page-titles";
import type { PackPageAround, PackPageBody, Why } from "@/lib/pages/pack-page";
import { SnapshotFrame } from "./SnapshotFrame";

/** The tab that was pressed last. Each page of a pack is drawn anew, so the focus goes to the same tab there. */
let pressed: string | null = null;
const keepFocus = (link: HTMLAnchorElement | null) => {
  if (!link) return;
  if (pressed === link.getAttribute("href") && document.activeElement === document.body) link.focus({ preventScroll: true });
  pressed = null;
};

const BLANK: PackPageBody = { own: false, snapshot: null, sources: [], absent: [], why: { kind: "not installed", reason: "" } };
/** What is missing, over the rows of the other sources and alone. The ids of the sources and the reason stand in the alert's fold. */
const ABSENT: Record<Why["kind"], [some: string, all: string]> = {
  "not installed": ["Some of this page is missing: it is not installed here.", "Nothing to show: what belongs on this page is not installed here."],
  off: ["Some of this page is missing. It may be in a pack that doesn't run.", "Nothing to show. What belongs on this page may be in a pack that doesn't run."],
  unread: ["Some of this page can't be read.", "What belongs on this page can't be read."],
};

/** `query`: the filter that the address names, for a page of sources. */
export function PackPage({ around: { id, label, description, pack, pages }, view: given, query }: { around: PackPageAround; view: Loading<PackPageBody>; query: { tab?: string; filter?: string } }) {
  const { error } = usePageView(given, BLANK) ?? {};
  const view = useLastView(given, BLANK);
  const { now, refreshing, refresh } = usePageRefresh(view?.asOf, undefined, given);
  const timeZone = useWorkspaceZone() ?? "UTC";
  useRecordName(`${pack.id}/${id}`, packPageName(label, pack.label));
  const retry = { onRetry: refresh, retrying: refreshing };

  function body({ own, snapshot, sources, absent }: PackPageBody): ReactNode {
    if (snapshot) {
      return (
        <DocumentFrame label={label} about={<>{pack.label} · snapshot from <Time value={snapshot.at} now={now} timeZone={timeZone} format="ago" /></>} onReload={refresh} reloading={refreshing}>
          <SnapshotFrame key={snapshot.at} title={label} html={snapshot.html} />
        </DocumentFrame>
      );
    }
    if (own) return <EmptyState text={`${pack.label} has not written this page yet. It shows here as soon as the pack does.`} />;
    if (sources.length) return <div className="dodd-pack-sources"><HealthSources health={sources} query={query} /></div>;
    return absent.length ? null : <EmptyState text="This page names no source." />; // the alert says it
  }

  // A retry finds what can be read again. What is not installed or doesn't run is a matter of Versions and updates.
  const missing = view?.partial.length ? { ...view.why, all: !view.sources.length, sources: view.partial } : null;
  return (
    <>
      <PageTitle title={label} trail={[{ href: "/system", label: "System" }, { href: `/system?tab=versions&pack=${encodeURIComponent(pack.id)}`, label: pack.label }]} />
      <div className="dodd-page dodd-pack-page">
        {pages.length > 1 ? (
          <TabStrip className="dodd-tabs" label={`${pack.label}: pages`} current={id}>
            {pages.map((p) => <Link key={p.id} ref={p.id === id ? keepFocus : undefined} href={p.href} replace onNavigate={() => { pressed = p.href; }} aria-current={p.id === id ? "page" : undefined}><span>{p.label}</span></Link>)}
          </TabStrip>
        ) : null}
        {description ? <p data-part="about">{description}</p> : null}
        {error ? <InlineAlert tone="error" text={view ? `${label} can't be read now. This is from before.` : `${label} can't be read`} sources={[error]} {...retry} /> : null}
        {missing ? (
          <InlineAlert
            key={missing.kind} // a retry may find another reason: its button goes then, and the alert gives the focus back
            tone={missing.all && missing.kind !== "unread" ? "info" : "partial"}
            text={ABSENT[missing.kind][missing.all ? 1 : 0]}
            sources={missing.sources}
            action={<TextLink as={Link} href="/system?tab=versions" kind="more" label="Look in Versions and updates" />}
            {...(missing.kind === "unread" ? retry : {})}
          />
        ) : null}
        {view ? body(view) : error ? null : <Skeleton label={`Loading ${label}`} rows={8} />}
      </div>
    </>
  );
}
