"use client";

// The open note beside the Inbox list (a sheet at 1240px and below, a full page with Back on a phone): its text, and for one that
// waits Process, Archive, Edit and Delete. Processing happens here: a preview that makes nothing, then the result with the counts
// after the change. Archiving moves the note out without making a task. Opening a note writes nothing.
// What is typed stays while the list is read again, filtered or drawn at another width: it is kept here, by the note.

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

/** `note`: what the list has under this address now; nothing once it was deleted or filed as another kind. */
export function NotePanel({ id, note, onClose, onChanged }: { id: string; note?: ListedNote; onClose: () => void; onChanged: () => void }) {
  const zone = useWorkspaceZone();
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<ProcessDraft | null>(null);
  const [outcome, setOutcome] = useState<ProcessOutcome | null>(null);
  const [last, setLast] = useState(note);
  if (note && note !== last) setLast(note);
  const waits = note?.status === "waiting";
  // The result and an unfinished preview outlive the note they are about.
  const shown = note ?? (draft || outcome ? last : undefined);

  // An answer that comes after another note was opened leaves that one open.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  const closeThis = () => { if (here.current) onClose(); };

  async function run(title: string, action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (e) {
      // A browser's own words for "no answer" are "Failed to fetch" and the like.
      await showNotice(e instanceof TypeError ? "The dashboard did not answer. Check the connection, then try again." : (e as Error).message, { title });
    } finally {
      setBusy(false);
    }
  }

  async function archive(n: ListedNote) {
    const ok = await askConfirm(`"${n.title}" leaves the Inbox and no task is created. It stays in the list under Archived, with the reason.`, { title: "Archive this note?", confirmLabel: "Archive" });
    if (!ok) return;
    await run("Could not archive the note", async () => {
      const r = await fetch("/api/inbox/archive", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ noteId: id, reason: "Archived from the Inbox without creating a task" }) });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || `HTTP ${r.status}`);
      closeThis();
    });
  }

  const create = (d: ProcessDraft) => canSubmit(d) && run(d.kind === "@task" ? "Could not create the task" : "Move failed", async () => {
    setOutcome(await processNote(id, d));
    setDraft(null);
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
        <Button size="lg" onClick={onClose}>Close</Button>
        <OpenCreated outcome={outcome} />
      </>
    );
  } else if (draft && shown) {
    body = (
      <>
        {waits ? null : <p role="status" className="ib-missing">{GONE}. What you typed is still here.</p>}
        <ProcessPreview original={shown.text} draft={draft} onDraft={setDraft} onSubmit={() => void create(draft)} />
      </>
    );
    buttons = (
      <>
        <Button size="lg" onClick={() => setDraft(null)}>Cancel</Button>
        <Button variant="primary" size="lg" type="submit" form="ib-process-form" id="process-submit" disabled={busy || !canSubmit(draft)}>
          {submitLabel(draft, busy)}
        </Button>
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
        <Button variant="open" size="lg" onClick={() => setDraft(draftFor(note))}>Process note</Button>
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
    body = <p role="status" className="ib-missing">{GONE}: it was filed as another kind or deleted. A deleted note is in the trash (Tasks, Settings, Trash).</p>;
  }

  return (
    <Inspector
      title={outcome || note?.status === "processed" ? "Processed note" : note?.status === "archived" ? "Archived note" : "Captured note"}
      meta={shown ? `${shown.file.replace(/^inbox\//, "")} · ${noteStampZoned(shown.when, zone)}` : id.replace(/^inbox\//, "")}
      open
      onClose={onClose}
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
