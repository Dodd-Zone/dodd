"use client";

// The open note beside the Inbox list (a sheet at 1240px and below, a full page with Back on a phone): its text, and for one that
// waits Process, Archive, Edit and Delete. Processing happens here: a preview that makes nothing, then the result with the counts
// after the change. Archiving moves the note out without making a task. Opening a note writes nothing.
// What is typed in the preview is kept by the list for each note (InboxList.tsx): it stays while the list is read again, filtered or drawn at
// another width, and while another note is open. What is typed in the editor is kept in the browser (lib/note-draft.ts), and closing the note asks.

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { DeleteNoteButton } from "@/components/library/DeleteNoteButton";
import { InboxEditor, type FormPlace } from "@/components/library/InboxEditor";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { Button } from "@/components/ui/Button";
import { OldPanel } from "@/components/page/OldPanel";
import { renderItem } from "@/lib/api-client";
import { noteStampZoned } from "@/lib/inbox-notes";
import { noteDraft } from "@/lib/note-draft";
import type { ListedNote } from "@/lib/pages/inbox";
import type { BacklinkItem } from "@/lib/types";
import { canSubmit, draftFor, OpenCreated, ProcessPreview, processNote, ProcessResult, submitLabel, type ProcessDraft, type ProcessOutcome } from "./NoteProcess";

const GONE = "This note is no longer in the Inbox";

/** The note got another name when it was saved, and with it another panel, which takes the focus. `at`: its text was typed on, so the form opens
 *  there. `asOf`: the list of that moment, which doesn't know the new name yet. */
let renamed: { id: string; at?: FormPlace; asOf: string } | null = null;

/** An unfinished preview, and the note as it was then: the words outlive the note. */
export interface TypedNote {
  draft: ProcessDraft;
  note: ListedNote;
}
interface NotePanelProps {
  id: string;
  /** When the list was read. */
  asOf: string;
  /** What the list has under this address now; nothing once it was deleted or filed as another kind. */
  note?: ListedNote;
  /** It is not in the list because its file, or a folder of notes, can't be read. The alert above the list says why. */
  unreadable: boolean;
  typed?: TypedNote;
  onTyped: (typed: TypedNote | null) => void;
  onClose: () => void;
  /** The note has another address now. */
  onMoved: (id: string) => void;
  onChanged: () => void;
}

export function NotePanel({ id, asOf, note, unreadable, typed, onTyped, onClose, onMoved, onChanged }: NotePanelProps) {
  const zone = useWorkspaceZone();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ outcome: ProcessOutcome; note: ListedNote } | null>(null);
  const waits = note?.status === "waiting";
  // A later note can take the name of the one that was processed: then the result is not about the note that is open.
  const outcome = done && !(waits && note.when !== done.note.when) ? done.outcome : null;
  const draft = outcome ? undefined : typed?.draft;
  const shown = note ?? (outcome ? done?.note : typed?.note);
  const missing = unreadable && !note ? "This note can't be read. See the message above the list" : GONE;

  // An answer that comes after another note was opened leaves that one open.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  const next = useRef<string>(null);
  const type = (t: TypedNote | null) => {
    next.current = t ? "ib-process-title" : "ib-process";
    onTyped(t);
  };

  const [came] = useState(() => (renamed?.id === id ? renamed : null));
  const coming = !note && came?.asOf === asOf;
  const [start, setStart] = useState(came?.at);
  const [editing, setEditing] = useState(start !== undefined);
  useEffect(() => {
    // Text that was typed before this page was loaded opens its editor again. Only the browser knows of it.
    if (noteDraft(id)) setEditing(true);
    if (renamed?.id !== id) return;
    renamed = null;
    // After the panel before this one gave the focus back to its row.
    setTimeout(() => {
      const form = document.querySelector<HTMLElement>(".c-inspector .ie");
      if (form ? !form.contains(document.activeElement) : document.activeElement === document.body) (form?.querySelector<HTMLElement>("[data-start]") ?? document.querySelector<HTMLElement>("#ib-edit, .c-inspector button"))?.focus({ preventScroll: true });
    }, 0);
  }, [id]);
  // The button that was pressed is gone with the view it stood in: the focus goes to the next thing to do, else to the first control. Only
  // when the view has changed: an effect of the render before it can still run after the press, and would find the old view.
  const processing = Boolean(draft);
  useEffect(() => {
    if (!next.current) return;
    const to = document.getElementById(next.current) ?? document.querySelector<HTMLElement>(".c-inspector button");
    if (document.activeElement === document.body) to?.focus();
    next.current = null;
  }, [editing, processing]);
  const edit = () => {
    setStart({ name: "title" });
    setEditing(true);
  };
  const stopEditing = () => {
    next.current = "ib-edit";
    setEditing(false);
  };
  const [backlinks, setBacklinks] = useState<BacklinkItem[] | null>();
  const readBacklinks = useCallback(() => void renderItem(id).then((d) => setBacklinks(d.extras?.backlinks ?? []), () => setBacklinks(null)), [id]);
  useEffect(() => { if (editing) readBacklinks(); }, [editing, readBacklinks]);

  const closeThis = () => { if (here.current) onClose(); };
  const close = () => {
    if (!editing) onTyped(null);
    onClose();
  };

  async function run(title: string, { title: name }: ListedNote, action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (e) {
      // A browser's own words for "no answer" are "Failed to fetch" and the like.
      const why = e instanceof TypeError ? "The dashboard did not answer. Check the connection, then try again." : (e as Error).message;
      await showNotice(`The note: "${name}"\n\n${why}`, { title }); // another one can be open by now
    } finally {
      setBusy(false);
    }
  }

  async function archive(n: ListedNote) {
    const ok = await askConfirm(`"${n.title}" leaves the Inbox and no task is created. It stays in the list under Archived.`, { title: "Archive this note?", confirmLabel: "Archive" });
    if (!ok) return;
    await run("Could not archive the note", n, async () => {
      const r = await fetch("/api/inbox/archive", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ noteId: id, reason: "Archived from the Inbox without creating a task" }) });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || `HTTP ${r.status}`);
      closeThis();
    });
  }

  const create = (d: ProcessDraft, n: ListedNote) => waits && canSubmit(d) && run(d.kind === "@task" ? "Could not create the task" : "Move failed", n, async () => {
    setDone({ outcome: await processNote(id, d), note: n });
    onTyped(null);
    onChanged();
  });

  const original = (text: string) => (
    <>
      <p className="ib-label">Original captured text</p>
      <div className="ib-text" tabIndex={0} role="region" aria-label="Original captured text">
        {text}
      </div>
    </>
  );

  let body: ReactNode;
  let buttons: ReactNode;
  let effect: string | undefined;
  if (outcome) {
    body = <ProcessResult outcome={outcome} source={id} />;
    buttons = (
      <>
        <Button size="lg" onClick={close}>Close</Button>
        <OpenCreated outcome={outcome} />
      </>
    );
  } else if (editing) {
    body = (
      <>
        {waits || coming ? null : <p role="status" className="ib-missing">{missing}. What you typed is still here.</p>}
        <InboxEditor
          id={id} version={note?.at} start={start} backlinks={backlinks} onCancel={stopEditing} onLinked={readBacklinks}
          onSaved={(to, more) => {
            if (!more) stopEditing();
            if (to !== id) {
              renamed = { id: to, at: more, asOf };
              onMoved(to);
            }
            onChanged();
          }}
        />
      </>
    );
  } else if (draft && shown) {
    body = (
      <>
        {waits ? null : <p role="status" className="ib-missing">{missing}. What you typed is still here.</p>}
        <ProcessPreview original={shown.text} draft={draft} onDraft={(d) => onTyped({ draft: d, note: shown })} onSubmit={() => void create(draft, shown)} gone={!waits} />
      </>
    );
    buttons = (
      <>
        <Button size="lg" onClick={() => type(null)}>Cancel</Button>
        {waits ? (
          <Button variant="primary" size="lg" type="submit" form="ib-process-form" id="process-submit" disabled={busy || !canSubmit(draft)}>
            {submitLabel(draft, busy)}
          </Button>
        ) : null}
      </>
    );
  } else if (note && waits) {
    body = original(note.text);
    effect = "Opening a note changes nothing. Processing shows a preview first; archiving removes it from the Inbox without creating a task.";
    buttons = (
      <>
        <DeleteNoteButton id={id} title={note.title} className="c-btn c-btn--secondary c-btn--lg" onDeleted={closeThis} />
        <Button size="lg" id="ib-edit" disabled={busy} onClick={edit}>Edit note</Button>
        <Button size="lg" disabled={busy} onClick={() => void archive(note)}>Archive note</Button>
        <Button variant="open" size="lg" id="ib-process" onClick={() => type({ draft: draftFor(note), note })}>Process note</Button>
      </>
    );
  } else if (note) {
    body = (
      <>
        <NoteRecord note={note} zone={zone} />
        {original(note.text)}
      </>
    );
  } else if (coming) {
    body = <p role="status">Loading the note…</p>;
  } else {
    body = <p role="status" className="ib-missing">{unreadable ? `${missing}.` : `${GONE}: it was filed as another kind or deleted. A deleted note is in the trash (Tasks, Settings, Trash).`}</p>;
  }

  return (
    <OldPanel
      title={outcome || note?.status === "processed" ? "Processed note" : note?.status === "archived" ? "Archived note" : "Captured note"}
      meta={shown ? `${shown.file.replace(/^inbox\//, "")} · ${noteStampZoned(shown.when, zone)}` : id.replace(/^inbox\//, "")}
      open
      onClose={close}
      closeLabel="Back"
      actions={buttons ? (
        <div className="ib-actions">
          {effect ? <p className="ib-effect">{effect}</p> : null}
          <div className="ib-buttons">{buttons}</div>
        </div>
      ) : undefined}
    >
      {shown && !(editing && !outcome) ? <h3 className="ib-note-title">{shown.title}</h3> : null}
      {body}
    </OldPanel>
  );
}

/** What became of a note that has left the Inbox. */
function NoteRecord({ note, zone }: { note: ListedNote; zone?: string }) {
  return (
    <dl className="ib-facts">
      {note.became.map((t) => (
        <div key={t.id}>
          <dt>Became</dt>
          <dd>{t.gone ? `${t.id}, a task that has since been deleted` : <Link href={`/tasks?task=${encodeURIComponent(t.id)}`}>{`${t.key ?? t.id} ${t.title ?? ""}`.trim()}</Link>}</dd>
        </div>
      ))}
      {note.reason ? <div><dt>Reason</dt><dd>{note.reason}</dd></div> : null}
      {note.left ? <div><dt>{note.status === "processed" ? "Processed" : "Archived"}</dt><dd>{noteStampZoned(note.left, zone)}</dd></div> : null}
    </dl>
  );
}
