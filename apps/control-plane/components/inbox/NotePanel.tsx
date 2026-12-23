"use client";

// The open note beside the Inbox list (frames 0041, 0043). One that waits can be changed, processed, archived and deleted; an archived one
// can go back or be deleted; a processed one says what it became. Opening a note writes nothing.

import Link from "next/link";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button, CopyButton, Disclosure, Document, Field, InlineAlert, InlineConfirm, PanelSection, Tag, Textarea, TextField, TextLink, Time, usePanelForm, type StatusName } from "@dodd/ui";
import { DraftBar, RecordFooter } from "@/components/page/DraftBar";
import { ListContext, RecordContext } from "@/components/page/record-context";
import type { RecordKind } from "@/components/page/RecordPanel";
import { useKeptText } from "@/components/shell/leave-guard";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { agoValue, sourceLabel, type NoteStatus } from "@/lib/inbox-notes";
import { watchPictures } from "@/lib/outside-pictures";
import type { ListedNote, NoteRecord } from "@/lib/pages/inbox";
import { kindLabel } from "@/lib/kind-meta";
import { restoreFromTrash } from "@/lib/tasks-client";
import { afterSending } from "@/lib/typed-text";
import { NO_FORM, nameOf, renameNote, useNoteDraft, useProcessForm, useReason } from "./note-forms";
import { CreateButton, NoteProcess, useProcess, type Process } from "./NoteProcess";
import { useNoteActions, type NoteActions } from "./use-note-actions";

type At = { level: 2 | 3 };
type Draft = ReturnType<typeof useNoteDraft>;

export const STATUS: Record<NoteStatus, { kind: StatusName; label: string }> = {
  waiting: { kind: "todo", label: "Waiting" },
  processed: { kind: "done", label: "Processed" },
  archived: { kind: "skipped", label: "Archived" },
};

const FAILED = { create: "Could not create it", archive: "Could not archive the note", delete: "Could not delete the note", back: "Could not move the note back" };

function useClock() {
  const { asOf } = useContext(ListContext);
  return { now: asOf ?? new Date().toISOString(), timeZone: useWorkspaceZone() ?? "UTC" };
}

function Captured({ note }: { note: ListedNote }) {
  const clock = useClock();
  const phone = usePanelForm() === "page";
  const source = sourceLabel(note.source);
  return (
    <p className="note-captured">
      <span>Captured <Time value={agoValue(note.when)} {...clock} format="ago" />{source && !phone ? ` · ${source}` : null}</span>
      {source && phone ? <Tag label={source} kind="source" /> : null}
    </p>
  );
}

/** What became of a note that has left the Inbox. */
function Result({ note, level }: { note: NoteRecord } & At) {
  const clock = useClock();
  const { filed } = note;
  const processed = note.status === "processed";
  return (
    <PanelSection title={processed ? "Result" : "Archived"} level={level}>
      {filed ? (
        <p className="note-line">
          {note.filedGone ? `Filed as ${kindLabel(filed.kind)}, which has been moved or deleted since.` : <>Filed as {kindLabel(filed.kind)} · <TextLink as={Link} href={`/library?item=${encodeURIComponent(filed.id)}`} label="Open it" /></>}
        </p>
      ) : null}
      {note.became.map((t) => (
        <p key={t.id} className="note-line">
          {t.gone ? `It became the task ${t.id}, which has been deleted since.` : <>Task created{t.title ? `: ${t.title}` : ""} · <TextLink as={Link} href={`/tasks?task=${encodeURIComponent(t.id)}`} label={`Open ${t.key ?? t.id}`} /></>}
        </p>
      ))}
      {processed ? null : <p className="note-line">{note.reason ?? "No reason was given."}</p>}
      {note.left ? <p className="dodd-none">{processed ? "Processed" : "Archived"} <Time value={note.left} {...clock} format="ago" /></p> : null}
    </PanelSection>
  );
}

function Text({ note, draft, editing, setEditing, level }: { note: NoteRecord; draft: Draft; editing: boolean; setEditing: (on: boolean) => void } & At) {
  const { values, set, save, dirty, moved, bar } = draft;
  const { gone = false } = useContext(RecordContext) ?? {};
  const waits = note.status === "waiting" && !gone;
  const field = useRef<HTMLTextAreaElement>(null);
  const read = useRef<HTMLElement>(null);
  // The focus goes into the text when somebody asked for it, not when a note with something typed is opened.
  useEffect(() => { if (editing) field.current?.focus(); }, [editing]);
  const open = waits && (editing || dirty);
  useEffect(() => (read.current ? watchPictures(read.current) : undefined), [note.html, open]);
  const action = !waits ? undefined : !open ? <Button variant="quiet" onClick={() => setEditing(true)}>Edit</Button> : dirty ? undefined : <Button variant="quiet" onClick={() => setEditing(false)}>Close</Button>;
  return (
    <PanelSection title="Note" action={action} level={level} className="note-text">
      {open ? (
        <div
          className="dodd-task-form"
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
              e.preventDefault();
              save();
            }
          }}
        >
          <Field label="Text of the note" help="Markdown. The title above is changed by pressing it."><Textarea ref={field} rows={8} value={values.text} onChange={(e) => set("text", e.target.value)} /></Field>
          {moved.length ? <Disclosure label="The text as it is saved now" defaultOpen><pre className="dodd-task-saved">{note.body || "It is empty."}</pre></Disclosure> : null}
        </div>
      ) : note.body ? <Document ref={read} html={note.html} headingLevel={level === 2 ? 3 : 4} /> : <p className="dodd-none">The title is the whole note.</p>}
      {waits ? <DraftBar bar={{ ...bar, onDiscard: () => { bar.onDiscard?.(); setEditing(false); } }} /> : null}
    </PanelSection>
  );
}

/** `button`: on a phone it stands in the footer. */
function Archive({ reason, setReason, button, failed, level }: { reason: string; setReason: (to: string) => void; button: ReactNode; failed: NoteActions["failed"] } & At) {
  return (
    <PanelSection title="Archive" level={level}>
      <Field label="Reason"><TextField placeholder="Why it needs no action" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      {button ? <div className="note-buttons">{button}</div> : null}
      {button && failed?.action === "archive" ? <InlineAlert tone="error" text={`${FAILED.archive}: ${failed.why}`} /> : null}
    </PanelSection>
  );
}

/** What was typed about a note that can't be processed any more: it was archived or deleted elsewhere, for example. */
function Unsent({ note, draft, level }: { note: NoteRecord; draft: Draft } & At) {
  const [form, setForm] = useProcessForm(note);
  const [reason, setReason] = useReason(note);
  const typed = [["Text", draft.dirty ? draft.values.text : ""], ["Title of the task", form.title ?? ""], ["File name", form.slug], ["Reason", reason]].filter(([, text]) => text) as [string, string][];
  if (!typed.length) return null;
  return (
    <PanelSection title="Typed and not saved" level={level}>
      <p className="dodd-none">This note does not wait any more, so this can&apos;t be saved here. Copy what you need.</p>
      {typed.map(([name, text]) => (
        <div key={name} className="dodd-task-unsaved">
          <p><strong>{name}</strong><CopyButton value={text} label={`Copy: ${name}`} words="Copy" /></p>
          <pre className="dodd-task-saved">{text}</pre>
        </div>
      ))}
      <InlineConfirm question="Discard what you typed?" confirmLabel="Discard" tone="destructive" trigger={<Button variant="quiet">Discard</Button>} onConfirm={() => { draft.bar.onDiscard?.(); setForm(NO_FORM); setReason(""); }} />
    </PanelSection>
  );
}

function Footer({ note, actions, process, archive, phone }: { note: NoteRecord; actions: NoteActions; process: Process; archive: ReactNode; phone: boolean }) {
  const waits = note.status === "waiting";
  const { failed, busy } = actions;
  const mine = failed && (phone || failed.action === "delete" || failed.action === "back") ? failed : null;
  return (
    <RecordFooter>
      <div className="note-footer" data-waits={waits || undefined}>
        {mine ? <InlineAlert tone="error" text={`${FAILED[mine.action]}: ${mine.why}`} /> : null}
        {waits && phone ? <CreateButton process={process} actions={actions} /> : null}
        {waits ? (phone ? archive : <p className="dodd-none">Moves to the trash; restore it in Task settings</p>) : (
          <Button icon="restore" busy={busy === "back"} busyLabel="Moving back…" onClick={() => void actions.back()}>Move back to the Inbox</Button>
        )}
        <InlineConfirm
          question="Move to trash? You can restore it in Task settings." confirmLabel="Move to trash" tone="destructive" busy={busy === "delete"} busyLabel="Moving to trash…"
          trigger={<Button variant="destructive" icon="trash">Delete</Button>} onConfirm={() => void actions.remove()}
        />
      </div>
    </RecordFooter>
  );
}

function Sections({ note, level }: { note: NoteRecord } & At) {
  const { gone = false, footer } = useContext(RecordContext) ?? {};
  const phone = usePanelForm() === "page";
  const [editing, setEditing] = useState(false);
  const draft = useNoteDraft(note, () => setEditing(false));
  const actions = useNoteActions(note);
  const [reason, setReason] = useReason(note);
  const held = draft.dirty ? "Save or discard the text first" : undefined;
  const process = useProcess(note, actions, held);
  useKeptText(reason !== "" || JSON.stringify(process.form) !== JSON.stringify(NO_FORM));
  const waits = note.status === "waiting" && !gone;
  const archive = <Button busy={actions.busy === "archive"} busyLabel="Archiving…" disabledReason={held} onClick={async () => { if (await actions.archive(reason)) setReason(afterSending(reason, "")); }}>Archive</Button>;

  // The button that was pressed goes with its section: the focus goes to what became of the note, else to the top.
  const before = useRef(waits);
  useLayoutEffect(() => {
    if (before.current === waits) return;
    before.current = waits;
    if (document.activeElement && document.activeElement !== document.body) return;
    const sections = footer?.closest(".dodd-panel")?.querySelector<HTMLElement>("[data-part='sections']");
    (sections?.querySelector<HTMLElement>(".note-line > a") ?? sections)?.focus();
  }, [waits, footer]);

  return (
    <>
      {note.status === "waiting" ? null : <Result note={note} level={level} />}
      <Text note={note} draft={draft} editing={editing} setEditing={setEditing} level={level} />
      {waits ? (
        <>
          <NoteProcess note={note} process={process} actions={actions} phone={phone} level={level} />
          <Archive reason={reason} setReason={setReason} button={phone ? null : archive} failed={actions.failed} level={level} />
        </>
      ) : <Unsent note={note} draft={draft} level={level} />}
      {gone || note.status === "processed" ? null : (
        <Footer note={note} actions={actions} process={process} phone={phone} archive={archive} />
      )}
    </>
  );
}

const headerOf = (note: ListedNote) => ({ title: note.title, status: note.status === "waiting" ? undefined : STATUS[note.status], details: <Captured note={note} /> });

export const NOTE: RecordKind<NoteRecord, ListedNote> = {
  noun: "note",
  param: "note",
  from: "/api/inbox/record",
  all: { href: "/inbox", label: "All notes" },
  words: {
    missing: "This note is no longer in the Inbox. It was filed as something else, or deleted for good.",
    gone: "This note is no longer in the Inbox. What you see is from before.",
  },
  restore: (id) => restoreFromTrash("note", `inbox/${id.split("/").at(-1)}`),
  of: (row) => row.id,
  known: headerOf,
  header: headerOf,
  rename: (note) => (note.status === "waiting" ? (title, before) => renameNote(note, title, before) : undefined),
  sections: (note, at) => <Sections key={nameOf(note)} note={note} {...at} />,
};
