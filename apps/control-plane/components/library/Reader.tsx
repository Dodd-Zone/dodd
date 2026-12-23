"use client";

// A document in the Library's side panel (DocumentPanel.tsx reads it): rendered markdown + extras (mission sessions / session
// nav) + metadata panel (frontmatter, links, backlinks, session files) +
// superseded banner + report read-toggle + mission status-changer. Contract
// hooks preserved: #reader, .reader-toolbar, .markdown, .extras, .backlinks-list,
// .sessions-list, .wiki-link[data-target-id].
//
// The render endpoint returns HTML that already contains the wiki-link contract
// markup (<a class="wiki-link" data-target-id> / <a class="wiki-link broken"
// data-broken-name>) — we attach click handlers via event delegation on the
// rendered container rather than re-deriving them.

import { useEffect, useRef, useState, type RefObject } from "react";
import { StatusBadge } from "@/components/ui/Chips";
import { LinkPreview } from "@/components/library/LinkPreview";
import { MetaPanel, type ReaderExtras } from "@/components/library/MetaPanel";
import { RenderedMarkdown } from "@/components/ui/RenderedMarkdown";
import { SafeMarkdown } from "@/components/ui/SafeMarkdown";
import { markReportRead, moveMission } from "@/lib/api-client";
import { plainText } from "@/lib/format/display";
import { contentView } from "@/lib/content-model-client";
import type { ListedDocument } from "@/lib/pages/library";
import type { RenderResponse } from "@/lib/types";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";
import { DeleteNoteButton } from "@/components/library/DeleteNoteButton";

// The capture dialog takes a slug; a broken link carries the name as written.
function captureSlug(name: string): string {
  return name.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
}

interface ReaderProps {
  item?: ListedDocument; // its row in the list; a file of a session's folder has none
  render: RenderResponse;
  // navigation: open another item by id (wiki-links, backlinks, sessions, breadcrumb)
  onOpen: (id: string) => void;
  // open the capture modal preset to a broken wiki-link name
  onCaptureBroken: (slug: string) => void;
  // the list changed and this document is gone from here (deleted, moved): re-read the list only
  onMutated: () => void;
  // this document changed: read it again in place, and the list
  onReload: () => void;
  // the mission's status was saved
  onStatusChanged: (id: string) => void;
  onEdit: () => void;
  /** The Edit button, which gets the focus back from the editor. */
  editRef?: RefObject<HTMLButtonElement | null>;
  onProcess: () => void;
}

export function Reader({ item, render, onOpen, onCaptureBroken, onMutated, onReload, onStatusChanged, onEdit, editRef, onProcess }: ReaderProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);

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
  const { html } = render;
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

  const fm = render.frontmatter || {};
  const title = (fm.title as string) || item?.title || render.relPath;
  const kind = item?.kind;
  const status = (fm.status as string) || item?.status || null;
  const isReport = kind === "report";
  const isMission = kind === "mission";
  const isSession = kind === "session";
  const reviewed = item?.reviewed ?? fm.reviewed === true;
  const extras = render.extras as ReaderExtras | undefined;
  const parent = extras?.parent;
  const supersededBy = extras?.supersede?.supersededBy ?? [];
  const captureName = (name: string) => onCaptureBroken(captureSlug(name));
  // Only notes still in the inbox can be changed: triaged ones (inbox/triaged/...) are a record.
  const isWaiting = /^inbox\/[^/]+\.md$/.test(render.relPath);
  const isInbox = render.relPath.startsWith("inbox/") && render.markdown !== undefined;
  // [[name]] in a note, resolved the way the link index resolved it.
  const resolved = new Map((extras?.outgoing ?? []).map((r) => [r.name.toLowerCase(), r]));

  async function toggleRead() {
    if (!item) return;
    try {
      await markReportRead(item.id, !reviewed);
      onReload();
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
      const result = await moveMission(item.slug, status, toStatus);
      onStatusChanged(result.newId);
    } catch (err) {
      void showNotice((err as Error).message, { title: "Move failed" });
    }
  }

  function copyPath() {
    navigator.clipboard.writeText(render.relPath);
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
          <span className="breadcrumb-cur">{render.relPath.split("/").at(-2)}</span>
        </div>
      )}

      <div className="reader-toolbar">
        {status && kind !== "report" && kind !== "ops-job" ? (
          isMission ? (
            <span style={{ position: "relative" }}>
              <button
                type="button"
                id="status-changer"
                className={`status-badge ${String(status).toLowerCase()}`}
                title="Change the status"
                aria-label={`Status: ${status}. Change it`}
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
              >
                {status} ▾
              </button>
              {menuOpen && (
                <div className="status-menu">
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
          {isWaiting && (
            <>
              <button className="btn" onClick={onProcess} title="Make a task or another document out of it">
                Process
              </button>
              <button ref={editRef} className="btn" onClick={onEdit} title="Edit the name, properties, content and links">
                Edit
              </button>
              <DeleteNoteButton id={render.relPath} title={item?.title ?? title} className="btn" onDeleted={onMutated} />
            </>
          )}
        </div>
      </div>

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
                    <button type="button" className="tx-more" onClick={onEdit}>
                      Add some
                    </button>
                  </p>
                )}
              </article>
            ) : (
              <RenderedMarkdown bodyRef={bodyRef} className="markdown" html={render.html} />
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
      {!isInbox ? <LinkPreview containerRef={bodyRef} html={render.html} /> : null}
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

  // A mission's sessions. Only missions carry `sessions`.
  if (kind === "mission") {
    const sessions = extras.sessions || [];
    blocks.push(
      <div className="extras" key="sessions">
        <h3>Sessions ({sessions.length})</h3>
        {sessions.length === 0 ? (
          <p className="placeholder" style={{ textAlign: "left", padding: "8px 0" }}>
            No sessions logged yet for this mission.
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
  if (kind === "session") {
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
