"use client";

// Library right column: rendered markdown + extras (mission sessions / session
// nav) + metadata panel (frontmatter, links, backlinks, session files) +
// superseded banner + report read-toggle + mission status-changer. Contract
// hooks preserved: #reader, .reader-toolbar, .markdown, .extras, .backlinks-list,
// .sessions-list, .wiki-link[data-target-id].
//
// The render endpoint returns HTML that already contains the wiki-link contract
// markup (<a class="wiki-link" data-target-id> / <a class="wiki-link broken"
// data-broken-name>) — we attach click handlers via event delegation on the
// rendered container rather than re-deriving them.

import { useEffect, useRef, useState } from "react";
import { KindChip, StatusBadge } from "@/components/ui/Chips";
import { LinkPreview } from "@/components/library/LinkPreview";
import { MetaPanel, type ReaderExtras } from "@/components/library/MetaPanel";
import { InboxEditor } from "@/components/library/InboxEditor";
import { SafeMarkdown } from "@/components/ui/SafeMarkdown";
import { markReportRead, moveMission } from "@/lib/api-client";
import { plainText } from "@/lib/format/display";
import { contentView } from "@/lib/content-model-client";
import type { Item, RenderResponse } from "@/lib/types";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";
import { DeleteNoteButton } from "@/components/library/DeleteNoteButton";
import { EmptyBlock } from "@/components/ui/StateBlocks";

// The capture dialog takes a slug; a broken link carries the name as written.
function captureSlug(name: string): string {
  return name.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
}


interface ReaderProps {
  item: Item | null; // list-row item (may be undefined for palette deep-links)
  render: RenderResponse | null;
  loading: boolean;
  error: string | null;
  // navigation: open another item by id (wiki-links, backlinks, sessions, breadcrumb)
  onOpen: (id: string) => void;
  // open the capture modal preset to a broken wiki-link name
  onCaptureBroken: (slug: string) => void;
  // mutations re-fetch the page
  onMutated: () => void;
  // re-read this item in place (its links changed) without a loading state
  onReload?: () => void;
  // the id in the address (?item=), named when nothing is found there
  requested?: string | null;
}

export function Reader({ item, render, loading, error, onOpen, onCaptureBroken, onMutated, onReload, requested }: ReaderProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // Brain dump notes are edited in place (InboxEditor); another item closes it.
  const [editing, setEditing] = useState(false);
  const renderId = render?.id;
  useEffect(() => setEditing(false), [renderId]);

  // Delegate clicks on wiki-links inside the rendered markdown.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    function follow(a: HTMLAnchorElement) {
      if (a.classList.contains("broken")) {
        onCaptureBroken(captureSlug(a.dataset.brokenName || a.textContent || ""));
      } else if (a.dataset.targetId) {
        onOpen(a.dataset.targetId);
      }
    }
    function onClick(e: MouseEvent) {
      const a = (e.target as HTMLElement).closest("a.wiki-link") as HTMLAnchorElement | null;
      if (!a) return;
      e.preventDefault();
      follow(a);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Enter") return;
      const a = (e.target as HTMLElement).closest("a.wiki-link") as HTMLAnchorElement | null;
      if (!a) return;
      e.preventDefault();
      follow(a);
    }
    el.addEventListener("click", onClick);
    el.addEventListener("keydown", onKeyDown);
    return () => {
      el.removeEventListener("click", onClick);
      el.removeEventListener("keydown", onKeyDown);
    };
  }, [render, onOpen, onCaptureBroken]);

  // The wiki-link renderer emits <a> without href, which the browser neither
  // focuses nor announces as a link, so keyboard users could not reach them or
  // their previews. Its title attribute moves to data-title: the native tooltip
  // would otherwise stack on top of the preview card.
  const html = render?.html ?? "";
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    for (const a of el.querySelectorAll<HTMLAnchorElement>("a.wiki-link")) {
      a.tabIndex = 0;
      a.setAttribute("role", "link");
      const t = a.getAttribute("title");
      if (t != null) {
        a.dataset.title = t;
        a.removeAttribute("title");
      }
    }
  }, [html]);

  // A link to an item that is not there (moved, renamed, deleted): say so, rather than "Select an item".
  if (!item && !render && error && /HTTP 404$/.test(error)) {
    return (
      <section id="reader">
        <EmptyBlock title="Item not found">
          Nothing is at <code>{requested ?? "this address"}</code> any more. It may have been moved, renamed or deleted; search the Library for it.
        </EmptyBlock>
      </section>
    );
  }

  if (!item && !render && !loading && !error) {
    return (
      <section id="reader">
        <ReaderEmpty />
      </section>
    );
  }

  if (loading) {
    return (
      <section id="reader">
        <div className="placeholder">Loading…</div>
      </section>
    );
  }

  if (error || !render) {
    return (
      <section id="reader">
        <div className="placeholder">Failed to load item.</div>
      </section>
    );
  }

  const fm = render.frontmatter || {};
  const title = (fm.title as string) || item?.title || render.relPath;
  const kind = item?.kind;
  const status = (fm.status as string) || item?.status || null;
  const isReport = kind === "report";
  // An initiative (meta/initiatives/) has a mission's statuses and status changer.
  const isMission = kind === "mission" || kind === "initiative";
  // A review's report.md sits in a session folder too (meta/reviews/<s>/).
  const isSession = kind === "session" || kind === "review";
  const reviewed = item?.reviewed ?? fm.reviewed === true;
  const extras = render.extras as ReaderExtras | undefined;
  const parent = extras?.parent;
  const supersededBy = extras?.supersede?.supersededBy ?? [];
  const captureName = (name: string) => onCaptureBroken(captureSlug(name));
  const isInbox = render.relPath.startsWith("inbox/") && render.markdown !== undefined;
  // [[name]] in a note, resolved the way the link index resolved it.
  const resolved = new Map((extras?.outgoing ?? []).map((r) => [r.name.toLowerCase(), r]));

  async function toggleRead() {
    if (!item) return;
    try {
      await markReportRead(item.id, !reviewed);
      onMutated();
    } catch (err) {
      void showNotice((err as Error).message, { title: "Could not change the read state" });
    }
  }

  async function changeStatus(toStatus: string) {
    setMenuOpen(false);
    if (!item?.slug) return;
    const ok = await askConfirm(`"${item.slug}" goes from ${status} to ${toStatus}.\n\nThis updates the status field in its frontmatter.`, {
      title: `Change the status to ${toStatus}?`,
      confirmLabel: `Make it ${toStatus}`,
    });
    if (!ok) return;
    try {
      const result = await moveMission(item.slug, status, toStatus, kind === "initiative" ? "initiative" : undefined);
      onMutated();
      onOpen(result.newId);
    } catch (err) {
      void showNotice((err as Error).message, { title: "Move failed" });
    }
  }

  function copyPath() {
    navigator.clipboard.writeText(render!.relPath);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  }

  return (
    <section id="reader">
      {isSession && parent && (
        <div className="breadcrumb">
          <a className="breadcrumb-link" onClick={() => onOpen(parent.id)}>
            ← {parent.title}
          </a>
          <span className="breadcrumb-sep">/</span>
          <span className="breadcrumb-cur">{item?.session || ""}</span>
        </div>
      )}

      <div className="reader-toolbar">
        {kind && <KindChip kind={kind} />}
        {status && kind !== "report" && kind !== "ops-job" ? (
          isMission ? (
            <span
              id="status-changer"
              className={`status-badge ${String(status).toLowerCase()}`}
              title="Click to change status"
              style={{ cursor: "pointer", position: "relative" }}
              onClick={() => setMenuOpen((v) => !v)}
            >
              {status} ▾
              {menuOpen && (
                <div className="status-menu" onClick={(e) => e.stopPropagation()}>
                  {contentView().statuses.filter((s) => s !== status).map((s) => (
                    <button key={s} data-status={s} onClick={() => changeStatus(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </span>
          ) : (
            <StatusBadge status={status} />
          )
        ) : null}
        <span className="crumbs path">{render.relPath}</span>
        <div className="reader-actions">
          <button className="btn" id="copy-path" onClick={copyPath}>
            {copied ? "Copied!" : "Copy path"}
          </button>
          {isReport && (
            <button className="btn primary" id="toggle-read" onClick={toggleRead}>
              {reviewed ? "Mark unread" : "Mark read"}
            </button>
          )}
          {/* Only notes still in the inbox: triaged ones (inbox/triaged/...) are a record. */}
          {isInbox && !editing && /^inbox\/[^/]+\.md$/.test(render.relPath) && (
            <button className="btn" onClick={() => setEditing(true)} title="Edit the name, properties, content and links">
              Edit
            </button>
          )}
          {isInbox && !editing && /^inbox\/[^/]+\.md$/.test(render.relPath) && (
            <DeleteNoteButton id={render.relPath} title={item?.title ?? render.relPath} className="btn" onDeleted={onMutated} />
          )}
        </div>
      </div>

      {editing ? (
        <div className="reader-body">
          <InboxEditor
            id={render.relPath}
            backlinks={extras?.backlinks ?? []}
            onCancel={() => setEditing(false)}
            onLinked={() => (onReload ?? onMutated)()}
            onSaved={(newId) => {
              setEditing(false);
              if (newId === render.relPath) (onReload ?? onMutated)();
              else {
                onMutated();
                onOpen(newId);
              }
            }}
          />
        </div>
      ) : (
      <div className="reader-body">
        <div className="reader-layout">
          <div className="reader-main">
            {supersededBy.length > 0 && (
              <SupersededBanner refs={supersededBy} onOpen={onOpen} onCaptureBroken={captureName} />
            )}
            {isInbox ? (
              <article ref={bodyRef} className="markdown inbox-body">
                <h1>{title}</h1>
                {render.markdown!.trim() ? (
                  <SafeMarkdown
                    text={render.markdown!}
                    collapse={false}
                    links={{
                      wiki: (target, label, key) => {
                        const ref = resolved.get(target.toLowerCase());
                        return ref?.id ? (
                          <a key={key} className="wiki-link" role="link" tabIndex={0} onClick={() => onOpen(ref.id!)} onKeyDown={(e) => e.key === "Enter" && onOpen(ref.id!)} data-title={ref.title}>
                            {label}
                          </a>
                        ) : (
                          <a key={key} className="wiki-link broken" role="link" tabIndex={0} onClick={() => captureName(target)} title={`No document named "${target}". Click to capture it.`}>
                            {label}
                          </a>
                        );
                      },
                    }}
                  />
                ) : (
                  <p className="inbox-empty">
                    No content yet, only a title.{" "}
                    <button type="button" className="tx-more" onClick={() => setEditing(true)}>
                      Add some
                    </button>
                  </p>
                )}
              </article>
            ) : (
              <article
                ref={bodyRef}
                className="markdown"
                dangerouslySetInnerHTML={{ __html: render.html }}
              />
            )}
            <Extras kind={kind} extras={extras} onOpen={onOpen} />
          </div>
          <MetaPanel
            frontmatter={fm}
            extras={extras}
            onOpen={onOpen}
            onCaptureBroken={captureName}
          />
        </div>
      </div>
      )}
      {!editing && !isInbox ? <LinkPreview containerRef={bodyRef} html={render.html} /> : null}
    </section>
  );
}

// A document someone has marked as replaced still reads as authoritative: its
// "current state" sections are written in the present tense and nothing in the
// body says they stopped being true. The banner says so before the first line.
function SupersededBanner({
  refs,
  onOpen,
  onCaptureBroken,
}: {
  refs: NonNullable<ReaderExtras["supersede"]>["supersededBy"];
  onOpen: (id: string) => void;
  onCaptureBroken: (name: string) => void;
}) {
  return (
    <div className="supersede-banner" role="note">
      <strong>Superseded.</strong> This document has been replaced by{" "}
      {refs.map((r, i) => (
        <span key={r.id ?? r.name}>
          {i > 0 && (i === refs.length - 1 ? " and " : ", ")}
          {r.id ? (
            <button type="button" className="supersede-link" onClick={() => onOpen(r.id!)}>
              {r.title}
            </button>
          ) : (
            <button
              type="button"
              className="supersede-link broken"
              title={`No document named "${r.name}" yet. Click to capture it.`}
              onClick={() => onCaptureBroken(r.name)}
            >
              {r.name}
            </button>
          )}
          {r.date && <span className="supersede-date"> ({r.date.slice(0, 10)})</span>}
        </span>
      ))}
      . Read that first; what follows may be out of date.
    </div>
  );
}

function Extras({
  kind,
  extras,
  onOpen,
}: {
  kind?: string;
  extras?: RenderResponse["extras"];
  onOpen: (id: string) => void;
}) {
  if (!extras) return null;
  const blocks: React.ReactNode[] = [];

  // A mission's or initiative's sessions; for the meta index (meta/README.md),
  // Dodd's own sessions and reviews. Only those carry `sessions`.
  if (kind === "mission" || kind === "initiative" || (kind === "doc" && extras.sessions)) {
    const sessions = extras.sessions || [];
    blocks.push(
      <div className="extras" key="sessions">
        <h3>Sessions ({sessions.length})</h3>
        {sessions.length === 0 ? (
          <p className="placeholder" style={{ textAlign: "left", padding: "8px 0" }}>
            No sessions logged yet for this {kind === "doc" ? "area" : kind === "initiative" ? "initiative" : "mission"}.
          </p>
        ) : (
          <ul className="sessions-list">
            {sessions.map((s) => (
              <li key={s.id}>
                <div className="session-row">
                  <span className="session-date">{s.date || ""}</span>
                  <a className="session-title" onClick={() => onOpen(s.id)}>
                    {s.title}
                  </a>
                  {s.siblings && s.siblings.length > 0 && (
                    <span className="session-siblings">
                      +{s.siblings.length} artifact{s.siblings.length === 1 ? "" : "s"}
                    </span>
                  )}
                </div>
                {s.summary && <div className="session-summary">{plainText(s.summary, 220)}</div>}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  // Session folder files and backlinks live in the MetaPanel; what stays under
  // the document is what you read next (a mission's sessions, older/newer).
  if (kind === "session" || kind === "review") {
    const navParts: React.ReactNode[] = [];
    if (extras.prev)
      navParts.push(
        <a key="prev" className="session-nav-link prev" onClick={() => onOpen(extras.prev!.id)}>
          ← older: {extras.prev.title}
        </a>
      );
    if (extras.next)
      navParts.push(
        <a key="next" className="session-nav-link next" onClick={() => onOpen(extras.next!.id)}>
          newer: {extras.next.title} →
        </a>
      );
    if (navParts.length) {
      blocks.push(
        <div className="extras" key="session-ctx">
          <div className="session-nav">{navParts}</div>
        </div>
      );
    }
  }

  return <>{blocks}</>;
}

function ReaderEmpty() {
  return (
    <div style={{ display: "grid", placeItems: "center", height: "100%", padding: "30px" }}>
      <div style={{ textAlign: "center" }}>
        <div style={{ fontSize: "14px", color: "var(--fg-dim)", marginBottom: "16px" }}>
          Select an item to read.
        </div>
        <div
          style={{
            display: "flex",
            gap: "18px",
            flexWrap: "wrap",
            justifyContent: "center",
            fontFamily: "var(--font-mono)",
            fontSize: "12px",
            color: "var(--fg-soft)",
          }}
        >
          <span>
            <kbd>j</kbd>/<kbd>k</kbd> navigate
          </span>
          <span>
            <kbd>m</kbd> toggle read
          </span>
          <span>
            <kbd>b</kbd> toggle sidebar
          </span>
          <span>
            <kbd>/</kbd> search
          </span>
          <span>
            <kbd>Ctrl</kbd>+<kbd>k</kbd> quick open
          </span>
          <span>
            <kbd>r</kbd> refresh
          </span>
        </div>
      </div>
    </div>
  );
}
