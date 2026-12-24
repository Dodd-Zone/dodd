"use client";

// What a waiting note is to become: a task, or another kind of item. Nothing is written before Create. On a phone Create stands in the
// panel's footer (NotePanel.tsx) and sends the same form.

import { useId, useState, type ReactNode } from "react";
import { Button, Combobox, Field, InlineAlert, PanelSection, Select, TextField } from "@dodd/ui";
import { contentView } from "@/lib/content-model-client";
import { kindDestination, kindLabel } from "@/lib/kind-meta";
import type { NoteRecord } from "@/lib/pages/inbox";
import { afterSending } from "@/lib/typed-text";
import { NO_FORM, TASK, useProcessForm } from "./note-forms";
import { domainOf, type NoteActions } from "./use-note-actions";

/** A note can become every kind that can be captured, but not a note again. */
const kinds = () => [{ value: TASK, label: "Task" }, ...contentView().captureKinds.filter((k) => k !== "inbox-item").map((k) => ({ value: k, label: kindLabel(k) }))];

/** The form of a note, and how to send it. `held`: why it can't be sent now. */
export function useProcess(note: NoteRecord, actions: NoteActions, held?: string) {
  const [typed, setTyped] = useProcessForm(note);
  const form = kinds().some((k) => k.value === typed.kind) ? typed : { ...typed, kind: TASK };
  const title = form.title ?? note.title;
  const project = form.project ?? note.project ?? "";
  const reason = held ?? (form.kind === TASK && !title.trim() ? "Give the task a title" : undefined);
  const send = async () => {
    if (!reason && (await actions.create(form, title.trim(), project))) setTyped(afterSending(typed, NO_FORM));
  };
  return { id: useId(), held, form, set: (to: Partial<typeof typed>) => setTyped((now) => ({ ...now, ...to })), title, project, reason, send };
}
export type Process = ReturnType<typeof useProcess>;

export function CreateButton({ process, actions }: { process: Process; actions: NoteActions }) {
  return <Button variant="primary" type="submit" form={process.id} busy={actions.busy === "create"} busyLabel="Creating…" disabledReason={process.reason}>Create</Button>;
}

function Preview({ note, process: { form, title, project } }: { note: NoteRecord; process: Process }) {
  const { domain } = domainOf(form);
  const facts: [string, ReactNode][] = form.kind === TASK
    ? [["Task", title.trim() || "No title yet"], ["Project", project || "No project"], ["Owner", "Me"]]
    : [[kindLabel(form.kind), note.title], ...(domain ? [["Domain", domain] as [string, string]] : []), ["File name", form.slug.trim() || note.file.replace(/^.*\/|\.md$/g, "")], ["Goes to", kindDestination(form.kind) ?? "The Library"]];
  return (
    <div className="note-preview">
      <dl className="dodd-linked">{facts.map(([what, is]) => <div key={what}><dt>{what}</dt><dd>{is}</dd></div>)}</dl>
      <p className="dodd-none">{form.kind === TASK ? "The note leaves the waiting ones. It stays in the Inbox under Processed, with a link to the task." : "The note leaves the waiting ones. Its title, text and properties go into the new item, and it stays in the Inbox under Processed, with a link to it."}</p>
    </div>
  );
}

export function NoteProcess({ note, process, actions, phone, level }: { note: NoteRecord; process: Process; actions: NoteActions; phone: boolean; level: 2 | 3 }) {
  const { id, form, set, title, project, send } = process;
  const [shown, setShown] = useState(false);
  const { domains, domain } = domainOf(form);
  const task = form.kind === TASK;
  const makes = task ? (project ? `Creates a task for you in ${project}.` : "Creates a task for you, without a project.") : `Moves the note into a new item: ${kindLabel(form.kind)}.`;
  return (
    <PanelSection title="Process" level={level}>
      <form id={id} className="dodd-task-form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <Field label="Kind"><Select options={kinds()} value={form.kind} onValueChange={(kind) => set({ kind })} /></Field>
        {task ? (
          <>
            <Field label="Title"><TextField value={title} onChange={(e) => set({ title: e.target.value })} /></Field>
            <Field label="Project">
              <Combobox
                placeholder="No project" value={project || null} onValueChange={(to) => set({ project: to ?? "" })} empty="No projects yet"
                options={note.projects.map((p) => (p.name === p.value ? { value: p.value, label: p.name } : { value: p.value, recordKey: p.value, label: p.name }))}
              />
            </Field>
          </>
        ) : (
          <>
            {domains ? <Field label="Domain"><Select options={domains.map((d) => ({ value: d, label: d }))} value={domain} onValueChange={(to) => set({ domain: to })} /></Field> : null}
            <Field label="File name" help="Without one it keeps the name of the note."><TextField value={form.slug} onChange={(e) => set({ slug: e.target.value })} /></Field>
          </>
        )}
        {phone ? null : (
          <div className="note-buttons">
            <Button aria-expanded={shown} onClick={() => setShown(!shown)}>Preview</Button>
            <CreateButton process={process} actions={actions} />
          </div>
        )}
        {shown && !phone ? <Preview note={note} process={process} /> : null}
        {!phone && actions.failed?.action === "create" ? <InlineAlert tone="error" text={`Could not create it: ${actions.failed.why}`} /> : null}
        {/* On a phone Create is not there while the bar of the text stands in its place. */}
        <p className="dodd-none">{makes} {phone && process.held ? `${process.held}. Create is here after that.` : "Nothing is written until you choose Create."}</p>
      </form>
    </PanelSection>
  );
}
