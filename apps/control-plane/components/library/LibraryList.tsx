"use client";

// The Library list (frame 0058): every document of the workspace, and which reports wait to be read. A row opens the document beside the
// list. Pinned by scripts/library-list.selftest.ts and e2e/specs/37-library-list.spec.mjs.

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useReducer, useState, type MouseEvent } from "react";
import { Button, InlineAlert, InlineConfirm, Key, Row, Tag, TextLink, Time } from "@dodd/ui";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { ListPage } from "@/components/page/ListPage";
import { useOpenRecord } from "@/components/page/use-open-record";
import type { Loading } from "@/components/page/use-page-view";
import { showNotice } from "@/components/shell/AppDialog";
import { useShellUI } from "@/components/shell/shell-context";
import type { LibraryPage, ListedDocument } from "@/lib/pages/library";
import { isUnread, libraryFields, placeOf, typeLabel } from "@/lib/pages/library-fields";
import type { PageView } from "@/lib/pages/page-view";
import { counted, firstNames } from "@/lib/pages/words";
import { isTypingTarget, pageKeyAllowed } from "@/lib/shortcuts";
import { DocumentPanel } from "./DocumentPanel";
import { recordHref, useHeldRecord } from "./use-held-record";
import { useTextHits } from "./use-text-hits";

/** Another address of this page, without a step for Back and without a read of the page. */
const goTo = (href: string) => window.history.replaceState(null, "", href);

/** What could not be read is looked at again with the next read. */
const reread = () => fetch("/api/library/events", { method: "POST" });

/**
 * The ready-made filters, each with as many documents as it shows; the numbers come with the rows. The open document stays. One that is set
 * is marked, and takes its own filters away.
 */
function Ready({ view }: { view?: PageView<LibraryPage> }) {
  const query = useSearchParams();
  const link = (label: string, filters: Record<string, string>, count?: number | null) => {
    const isCurrent = (q: URLSearchParams) => Object.entries(filters).every(([name, value]) => q.get(name) === value);
    const hrefFrom = (q: URLSearchParams) => {
      const item = q.get("item");
      const current = isCurrent(q);
      const next = new URLSearchParams(current ? q : { ...filters, ...(item ? { item } : {}) });
      if (current) for (const name of Object.keys(filters)) next.delete(name);
      return next.size ? `/library?${next}` : "/library";
    };
    const press = (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a new tab or window
      e.preventDefault();
      goTo(hrefFrom(new URLSearchParams(window.location.search))); // what was typed a moment ago is there first
    };
    return <TextLink kind="filter" href={hrefFrom(query)} label={label} count={count ?? undefined} current={isCurrent(query)} onClick={press} />;
  };
  return (
    <p className="dodd-page-links">
      {link("Unread reports", { type: "report", status: "unread" }, view?.counts.unread)}
      {!view || view.active ? link("Active missions", { type: "mission", ...(view?.active ? { status: view.active } : {}) }, view?.counts.active) : null}
      {link("Last 7 days", { updated: "7d" })}
    </p>
  );
}

/** Marks the unread reports among the rows that are drawn, and no others. Without one there is no button: "Unread reports" leads to them. */
function MarkAllRead({ shown, found, onChanged }: { shown: ListedDocument[]; found: ListedDocument[]; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const ids = shown.filter(isUnread).map((d) => d.id);
  const more = found.filter(isUnread).length - ids.length;
  const mark = async () => {
    setBusy(true);
    setSaid("");
    try {
      const r = await fetch("/api/bulk-read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
      const { marked = 0, failed = [], error } = (await r.json().catch(() => ({}))) as { marked?: number; failed?: string[]; error?: string };
      if (!r.ok) throw new Error(error ?? `HTTP ${r.status}`);
      if (failed.length) await showNotice(`${counted(marked, "report")} marked read. Not marked, because the file can't be written: ${firstNames(failed)}.`, { title: "Some reports are still unread" });
      else if (marked) setSaid(`${counted(marked, "report")} marked read`);
    } catch (e) {
      await showNotice(e instanceof TypeError ? "The dashboard did not answer. Check the connection, then try again." : (e as Error).message, { title: "Could not mark the reports read" });
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  return (
    <>
      {/* Stays when the button goes: that the reports are marked is said here. */}
      <span className="sr-only" role="status">{said}</span>
      {ids.length || busy ? (
        <InlineConfirm
          trigger={<Button>Mark all read</Button>}
          question={`Mark ${counted(ids.length, "report")} read?${more > 0 ? ` ${more} more are under Show more.` : ""}`}
          confirmLabel="Mark read" busy={busy} busyLabel="Marking…" onConfirm={() => void mark()}
        />
      ) : null}
    </>
  );
}

export function LibraryList({ view }: { view?: Loading<LibraryPage> }) {
  const router = useRouter();
  const query = useSearchParams();
  const { registerRefresh } = useShellUI();
  const { id, open, close, link } = useOpenRecord("item");
  const held = useHeldRecord("item", id);
  const { hits, failed, searching, retry } = useTextHits(query.get("q") ?? "", view);
  const [again, readAgain] = useReducer((n: number) => n + 1, 0);

  const readList = useCallback(() => void refreshWhenBack(router), [router]);
  const readAll = useCallback(() => {
    readAgain();
    readList();
  }, [readList]);
  useEffect(() => {
    registerRefresh(readAll);
    return () => registerRefresh(() => {});
  }, [registerRefresh, readAll]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (!pageKeyAllowed(e)) return; // r, / and m can be switched off
      if (e.key === "r") readAll();
      else if (e.key === "/") document.querySelector<HTMLElement>(".dodd-page input[type='search']")?.focus();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [readAll]);

  const lost = query.get("view");
  return (
    <ListPage<LibraryPage>
      view={view}
      noun={["document", "documents"]}
      layout={{ lead: 104, cells: [72, { width: 88, end: true }] }}
      fields={(read) => libraryFields(read, hits)}
      events="/api/library/events"
      record={{ id, of: (d) => d.id, open }}
      toolbar={(shown, found) => ({ action: <MarkAllRead shown={shown} found={found} onChanged={readAll} /> })}
      ready={(read) => <Ready view={read as PageView<LibraryPage> | undefined} />}
      reread={reread}
      searching={searching ? "Searching the text of the documents…" : undefined}
      notes={(read, { focusAfter }) => (
        <>
          {lost !== null ? (
            <InlineAlert
              tone="info" text="That view no longer exists; showing everything" focusAfter={focusAfter}
              action={<Button onClick={() => {
                const u = new URL(window.location.href);
                u.searchParams.delete("view");
                goTo(`${u.pathname}${u.search}`);
              }}>Dismiss</Button>}
            />
          ) : null}
          {failed ? <InlineAlert tone="partial" text="The text of documents can't be searched now. Titles, types, projects and tags still are." sources={[{ name: "Search", reason: failed }]} onRetry={retry} retrying={searching} focusAfter={focusAfter} /> : null}
          {read.headers.length ? (
            <InlineAlert tone="partial" text={`The details at the top of ${counted(read.headers.length, "document")} can't be read: ${firstNames(read.headers.map((h) => h.name))}. ${read.headers.length === 1 ? "Its" : "Their"} title and project may be missing.`} sources={read.headers} />
          ) : null}
        </>
      )}
      row={(d, clock) => (
        <Row
          key={d.id} {...link(d.id)} title={d.title}
          lead={<span className="dodd-library-type"><Tag label={typeLabel(d.kind)} kind="kind" />{isUnread(d) ? <span data-part="unread" role="img" aria-label="Unread" /> : null}</span>}
          meta={[d.project ? <Key key="project" value={d.project} /> : null, <Time key="at" value={d.at} {...clock} format="ago" exact="row" />]}
        />
      )}
      panel={held ? ({ rows, partial, asOf }) => (
        <DocumentPanel
          key={held} id={held} row={rows.find((d) => d.id === held)} unread={partial.find((p) => `${placeOf(held)}/`.startsWith(`${p.name}/`))?.reason} now={Date.parse(asOf)} again={again}
          onClose={close} onOpen={(to) => window.history.pushState(null, "", recordHref("item", to))} onMoved={(to) => goTo(recordHref("item", to))} onChanged={readAll} onGone={readList} onReread={() => void reread().then(readAll, readAll)}
        />
      ) : undefined}
    />
  );
}
