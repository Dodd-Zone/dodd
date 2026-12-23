"use client";

// The open note beside the Inbox list (a sheet at 1240px and below, a full page with Back on a phone): its text, and for one that
// waits Process, Archive, Edit and Delete. Processing happens here: a preview that makes nothing, then the result with the counts
// after the change. Archiving moves the note out without making a task. Opening a note writes nothing.
// What is typed is kept by the list for each note (InboxList.tsx): it stays while the list is read again, filtered or drawn at another
// width, and while another note is open.

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DeleteNoteButton } from "@/components/library/DeleteNoteButton";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { Button } from "@/components/ui/Button";
import { Inspector } from "@/components/ui/Inspector";
import { noteStampZoned } from "@/lib/inbox-notes";
import type { ListedNote } from "@/lib/pages/inbox";
import { canSubmit, draftFor, OpenCreated, ProcessPreview, processNote, ProcessResult, submitLabel, type ProcessDraft, type ProcessOutcome } from "./NoteProcess";

const GONE = "This note is no longer in the Inbox";

/** An unfinished preview, and the note as it was then: the words outlive the note. */
export interface TypedNote {
  draft: ProcessDraft;
  note: ListedNote;
}
interface NotePanelProps {
  id: string;
  /** What the list has under this address now; nothing once it was deleted or filed as another kind. */
  note?: ListedNote;
  /** It is not in the list because its file, or a folder of notes, can't be read. The alert above the list says why. */
  unreadable: boolean;
  typed?: TypedNote;
  onTyped: (typed: TypedNote | null) => void;
  onClose: () => void;
  onChanged: () => void;
}

export function NotePanel({ id, note, unreadable, typed, onTyped, onClose, onChanged }: NotePanelProps) {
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
  // The button that was pressed is gone with the view it stood in: the focus goes to the next thing to do, else to the first control.
  const next = useRef<string>(null);
  useEffect(() => {
    if (!next.current) return;
    const to = document.getElementById(next.current) ?? document.querySelector<HTMLElement>(".c-inspector button");
    if (document.activeElement === document.body) to?.focus();
    next.current = null;
  });
  const type = (t: TypedNote | null) => {
    next.current = t ? "ib-process-title" : "ib-process";
    onTyped(t);
  };
  const closeThis = () => { if (here.current) onClose(); };
  const close = () => {
    onTyped(null);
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
    body = (
      <>
        {original(note.text)}
        <Link className="ib-edit" href={`/library?item=${encodeURIComponent(id)}`}>
          Edit the note in the Library
        </Link>
      </>
    );
    effect = "Opening a note changes nothing. Processing shows a preview first; archiving removes it from the Inbox without creating a task.";
    buttons = (
      <>
        <DeleteNoteButton id={id} title={note.title} className="c-btn c-btn--secondary c-btn--lg" onDeleted={closeThis} />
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
  } else {
    body = <p role="status" className="ib-missing">{unreadable ? `${missing}.` : `${GONE}: it was filed as another kind or deleted. A deleted note is in the trash (Tasks, Settings, Trash).`}</p>;
  }

  return (
    <Inspector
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
      {shown ? <h3 className="ib-note-title">{shown.title}</h3> : null}
      {body}
    </Inspector>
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
