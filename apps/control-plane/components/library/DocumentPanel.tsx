"use client";

// The open document beside the Library list (a sheet at 1240px and below, a full page with Back on a phone): the reader of the page before
// this one, until the Library has its new panel. Opening a document writes nothing. A document on the screen is read again in place when its
// file changes: its text and the scroll position stay. A note is edited in the Inbox.

import { useEffect, useRef, useState } from "react";
import { InlineAlert } from "@dodd/ui";
import { OldPanel } from "@/components/page/OldPanel";
import type { RowClock } from "@/components/page/ListPage";
import { showNotice } from "@/components/shell/AppDialog";
import { useShellUI } from "@/components/shell/shell-context";
import { markReportRead, renderItem } from "@/lib/api-client";
import { ago } from "@/lib/format/display";
import type { ListedDocument } from "@/lib/pages/library";
import { isUnread, placeOf, typeLabel } from "@/lib/pages/library-fields";
import { pageKeyAllowed } from "@/lib/shortcuts";
import type { RenderResponse } from "@/lib/types";
import { Reader } from "./Reader";

const GONE = "This document no longer exists. It was moved, renamed or deleted.";

export interface DocumentPanelProps {
  id: string;
  /** What the list has under this address now. A document that is not listed, such as another file of a session, has none. */
  row?: ListedDocument;
  /** Why the list could not read the folder this document stands in. */
  unread?: string;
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
  /** Look at the files again, also at those that could not be read. */
  onReread: () => void;
}

/** Give it the `id` as its key: another document is another panel. */
export function DocumentPanel({ id, row, unread, now, again, onClose, onOpen, onMoved, onChanged, onReread }: DocumentPanelProps) {
  const { openCapture } = useShellUI();
  const body = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<RenderResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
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
  // A document in a folder that can't be read is not listed and not found, and may be there all the same.
  const gone = !unread && !row && (left || error === "HTTP 404");
  const failed = unread ?? (gone ? null : error);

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
      <div ref={body} tabIndex={-1} className="dodd-document dodd-focus">
        {gone ? (
          <InlineAlert tone="warning" text={GONE} sources={[{ name: placeOf(id), reason: "There is no file at this place" }]} />
        ) : failed ? (
          <InlineAlert
            tone={doc ? "partial" : "error"} text={doc ? "This document can't be read now. This is its text from before." : unread ? "This document can't be read now" : "This document can't be read"}
            sources={[{ name: placeOf(id), reason: failed }]} onRetry={() => { if (unread) onReread(); setTries(tries + 1); }} focusAfter={body}
          />
        ) : null}
        {gone ? null : doc ? (
          <Reader
            item={row} render={doc} onOpen={onOpen} onReload={onChanged}
            onStatusChanged={(to) => (to === id ? onChanged() : onMoved(to))}
            onCaptureBroken={(slug) => openCapture({ presetSlug: slug })}
          />
        ) : failed ? null : (
          <section id="reader">
            <div className="placeholder" role="status">Loading…</div>
          </section>
        )}
      </div>
    </OldPanel>
  );
}
