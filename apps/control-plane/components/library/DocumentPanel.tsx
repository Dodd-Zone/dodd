"use client";

// The open document beside the Library list (a sheet at 1240px and below, a full page with Back on a phone): the reader of the page before
// this one, until the Library has its new panel. Opening a document writes nothing. A document on the screen is read again in place when its
// file changes: its text, the scroll position and what is typed in the editor stay.

import { useEffect, useState } from "react";
import { InlineAlert } from "@dodd/ui";
import { OldPanel } from "@/components/page/OldPanel";
import type { RowClock } from "@/components/page/ListPage";
import { showNotice } from "@/components/shell/AppDialog";
import { useShellUI } from "@/components/shell/shell-context";
import { markReportRead, renderItem } from "@/lib/api-client";
import { ago } from "@/lib/format/display";
import { noteDraft } from "@/lib/note-draft";
import type { ListedDocument } from "@/lib/pages/library";
import { isUnread, typeLabel } from "@/lib/pages/library-fields";
import { pageKeyAllowed } from "@/lib/shortcuts";
import type { RenderResponse } from "@/lib/types";
import { InboxEditor } from "./InboxEditor";
import { Reader } from "./Reader";

const GONE = "This record no longer exists";

export interface DocumentPanelProps {
  id: string;
  /** What the list has under this address now. A document that is not listed, such as another file of a session, has none. */
  row?: ListedDocument;
  now: RowClock["now"];
  /** Another number: read it again. */
  again: number;
  onClose: () => void;
  /** Another document, from a link in this one. */
  onOpen: (id: string) => void;
  /** This document has another address now. */
  onMoved: (id: string) => void;
  /** Read the list again, and with it this document. */
  onChanged: () => void;
  /** Read only the list again: this document is gone. */
  onGone: () => void;
}

/** Give it the `id` as its key: another document is another panel. */
export function DocumentPanel({ id, row, now, again, onClose, onOpen, onMoved, onChanged, onGone }: DocumentPanelProps) {
  const { openCapture, openProcess } = useShellUI();
  const [doc, setDoc] = useState<RenderResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // Text that was typed before this page was loaded opens its editor again. Only the browser knows of it.
  useEffect(() => setEditing(Boolean(noteDraft(id))), [id]);

  // It stood in the list and no longer does: it was deleted or moved, and is not asked for again.
  const [listed, setListed] = useState(Boolean(row));
  if (row && !listed) setListed(true);
  const left = listed && !row;
  const version = row?.at;
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (left) return;
    let here = true;
    renderItem(id).then((d) => {
      if (!here) return;
      setDoc(d);
      setError(null);
    }, (e: Error) => here && setError(/HTTP \d+$/.exec(e.message)?.[0] ?? "The dashboard did not answer"));
    return () => { here = false; };
  }, [id, version, again, tries, left]);
  const gone = left || error === "HTTP 404";

  const report = row?.kind === "report" && !gone ? row : undefined;
  useEffect(() => {
    if (!report) return;
    const onKey = (e: KeyboardEvent) => {
      if (!pageKeyAllowed(e)) return; // m can be switched off
      if (e.key !== "m") return;
      e.preventDefault();
      markReportRead(report.id, !report.reviewed).then(onChanged, (err: Error) => showNotice(err.message, { title: "Could not change the read state" }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [report, onChanged]);

  return (
    <OldPanel
      title={row ? typeLabel(row.kind) : "Document"}
      meta={row ? [row.kind === "report" ? (isUnread(row) ? "Unread" : "Read") : null, `changed ${ago(row.at, now)}`].filter(Boolean).join(" · ") : undefined}
      open
      onClose={onClose}
      closeLabel="Back"
    >
      <div className="dodd-document">
        {gone ? (
          <InlineAlert tone="warning" text={editing ? `${GONE}. What you typed is still here.` : GONE} sources={[{ name: id, reason: "It was moved, renamed or deleted. Search the Library for it." }]} />
        ) : error ? (
          <InlineAlert tone={doc ? "partial" : "error"} text={doc ? "This document can't be read now. This is its text from before." : "This document can't be read"} sources={[{ name: id, reason: error }]} onRetry={() => setTries(tries + 1)} />
        ) : null}
        {editing ? (
          <section id="reader">
            <div className="reader-body">
              <InboxEditor
                id={id}
                version={version}
                backlinks={doc?.extras?.backlinks ?? []}
                onCancel={() => setEditing(false)}
                onLinked={onChanged}
                onSaved={(to) => {
                  setEditing(false);
                  if (to === id) return onChanged();
                  onGone();
                  onMoved(to);
                }}
              />
            </div>
          </section>
        ) : gone ? null : doc ? (
          <Reader
            item={row} render={doc} onOpen={onOpen} onMutated={onGone} onReload={onChanged}
            onStatusChanged={(to) => (to === id ? onChanged() : onMoved(to))}
            onCaptureBroken={(slug) => openCapture({ presetSlug: slug })} onEdit={() => setEditing(true)} onProcess={() => openProcess(id)}
          />
        ) : error ? null : (
          <section id="reader">
            <div className="placeholder" role="status">Loading…</div>
          </section>
        )}
      </div>
    </OldPanel>
  );
}
