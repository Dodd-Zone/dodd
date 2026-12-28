"use client";

// Notes and brief, and the checklist that stands in them. Edit opens a form with the notes and the smaller fields; what is typed there
// stays in this browser until it is saved or discarded, and a task with such a draft opens with the form.

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button, Checkbox, CheckboxGroup, CopyButton, Disclosure, Field, InlineAlert, InlineConfirm, PanelSection, Textarea, TextField, TextLink } from "@dodd/ui";
import { DraftBar, SavedNow } from "@/components/page/DraftBar";
import { useChange } from "@/components/page/record-context";
import { RenderedDocument } from "@/components/ui/RenderedDocument";
import type { RecordView } from "@/lib/pages/record-view";
import type { TaskRecord } from "@/lib/pages/task";
import { checklistOf, linksIn, notesOf, plainOf, tick, type ChecklistItem, type Detail } from "@/lib/pages/task-text";
import { isRefused } from "@/lib/pages/words";
import type { Task } from "@/lib/tasks-client";
import { ChangedElsewhere, changeTask } from "./change-task";
import { useTaskDraft } from "./use-task-draft";

type At = { level: 2 | 3 };
type OnTick = (index: number, item: ChecklistItem) => void;

const FIELDS: Record<Detail, { label: string; help?: string; lines?: boolean }> = {
  labels: { label: "Labels", help: "Commas between them" }, scheduled: { label: "Planned for", help: "A day, such as 2026-12-24" }, estimate: { label: "Estimate" },
  waiting_on: { label: "Waiting on" }, jira: { label: "Jira" }, repo: { label: "Repository" }, branch: { label: "Branch" }, worktree: { label: "Worktree" },
  pr: { label: "Pull request" }, links: { label: "Links", help: "One in a line", lines: true }, refs: { label: "Files and folders", help: "One in a line", lines: true },
};

const NAMES = Object.keys(FIELDS) as Detail[];

/** Ticks an item of the notes as they are saved. Several can be on their way at once. */
function useTicks(task: Task) {
  const { change, error } = useChange();
  const [sent, setSent] = useState<readonly number[]>([]);
  const send = async (index: number, item: ChecklistItem) => {
    if (sent.includes(index)) return;
    setSent((now) => [...now, index]);
    await change(() => changeTask(task, (now) => {
      const body = tick(notesOf(now.body), index, item);
      if (body === null) throw new ChangedElsewhere();
      return { body };
    }), `“${plainOf(item.text)}” was not ticked`);
    setSent((now) => now.filter((i) => i !== index));
  };
  return { sent, send, error };
}

function Checklist({ items, onTick, sent = [], error, ...at }: { items: ChecklistItem[]; onTick?: OnTick; sent?: readonly number[]; error?: string | null } & At) {
  const done = items.filter((item) => item.done).length;
  return items.length ? (
    <PanelSection title="Checklist" action={`${done} of ${items.length}`} {...at}>
      <CheckboxGroup aria-label="Checklist" className="dodd-task-checklist">
        {items.map((item, i) => {
          const links = linksIn(item.text);
          return (
            <Fragment key={i}>
              <Checkbox label={plainOf(item.text)} checked={sent.includes(i) ? !item.done : item.done} aria-busy={sent.includes(i) || undefined} disabled={!onTick} onChange={() => onTick?.(i, item)} />
              {links.length ? <p data-part="links">{links.map((link, n) => <TextLink key={n} {...link} kind="external" />)}</p> : null}
            </Fragment>
          );
        })}
      </CheckboxGroup>
      {error ? <InlineAlert tone="error" text={`Could not save the checklist: ${error}`} /> : null}
    </PanelSection>
  ) : null;
}

const Notes = ({ html, partial }: { html: TaskRecord["notes"]; partial?: boolean }) =>
  html.trim() ? <RenderedDocument html={html} headingLevel={4} /> : <p className="dodd-none">{partial ? "They can't be read." : "No notes."}</p>;

/** What was typed while the task could still be changed here, such as the brief of one that is an agent's by now. */
function Unsaved({ task, ...at }: { task: Task } & At) {
  const { values, changed, discard } = useTaskDraft(task);
  return changed.length ? (
    <PanelSection title="Typed and not saved" {...at}>
      <p className="dodd-none">{task.broken ? `The file of this task ${isRefused(task.broken) ? "can't be read" : "is damaged"}, so this can't be saved now.` : "Only agents can change this task now. Copy this text, for example into a comment."}</p>
      {changed.map((name) => {
        const { label } = name === "notes" ? { label: "Notes" } : FIELDS[name];
        return (
          <div key={name} className="dodd-task-unsaved">
            <p><strong>{label}</strong><CopyButton value={values[name]} label={`Copy: ${label}`} words="Copy" /></p>
            <pre className="dodd-task-saved">{values[name] || "Emptied."}</pre>
          </div>
        );
      })}
      <InlineConfirm question="Discard what you typed?" confirmLabel="Discard" tone="destructive" trigger={<Button variant="quiet">Discard</Button>} onConfirm={discard} />
    </PanelSection>
  ) : null;
}

/** The smaller fields. `theirs`: the changes from elsewhere, whose saved text stands in here. One more of them opens a closed fold. */
function MoreFields({ typed, theirs, children }: { typed: boolean; theirs: readonly string[]; children: ReactNode }) {
  const [open, setOpen] = useState(typed);
  const [seen, setSeen] = useState(theirs);
  if (theirs.join() !== seen.join()) {
    setSeen(theirs);
    if (theirs.some((one) => !seen.includes(one))) setOpen(true);
  }
  return <Disclosure label="More fields" open={open} onOpenChange={setOpen}>{children}</Disclosure>;
}

/** For a task that can only be read here: an agent's, or one whose file is damaged. */
export function FixedNotes({ record, ...at }: { record: RecordView<TaskRecord> } & At) {
  return (
    <>
      <Unsaved task={record.task} {...at} />
      <PanelSection title="Notes and brief" {...at}><Notes html={record.notes} partial={Boolean(record.task.broken)} /></PanelSection>
      <Checklist items={checklistOf(notesOf(record.task.body))} {...at} />
    </>
  );
}

export function TaskNotes({ record, ...at }: { record: RecordView<TaskRecord> } & At) {
  const { task } = record;
  const [editing, setEditing] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  const { stored, values, set, save, dirty, theirs, bar } = useTaskDraft(task, () => setEditing(false));
  const ticks = useTicks(task);
  // The focus goes into the notes when somebody asked for them, not when a task with a draft is opened.
  useEffect(() => { if (editing) text.current?.focus(); }, [editing]);

  const open = editing || dirty;
  const edit = useRef<HTMLButtonElement>(null), keyed = useRef(false);
  // Saved with Ctrl+S: the field that had the focus is gone with the form.
  useLayoutEffect(() => {
    if (open || !keyed.current) return;
    keyed.current = false;
    if (document.activeElement === document.body) edit.current?.focus();
  }, [open]);
  const items = checklistOf(open ? values.notes : stored.notes);
  const action = open
    ? dirty ? undefined : <Button ref={edit} variant="quiet" onClick={() => setEditing(false)}>Close</Button>
    : <Button ref={edit} variant="quiet" onClick={() => setEditing(true)}>Edit</Button>;
  return (
    <>
      <PanelSection title="Notes and brief" action={action} {...at}>
        {open ? (
          <div
            className="dodd-task-form"
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                keyed.current = true;
                save();
              }
            }}
          >
            <Field label="Notes" help="Markdown. “## Brief” says what an agent should do; “- [ ]” begins an item of the checklist.">
              <Textarea ref={text} mono rows={14} value={values.notes} onChange={(e) => set("notes", e.target.value)} />
            </Field>
            <SavedNow show={theirs.includes("notes")} label="The notes as they are saved now" text={stored.notes} />
            <MoreFields typed={dirty && NAMES.some((name) => values[name] !== stored[name])} theirs={NAMES.filter((name) => theirs.includes(name)).map((name) => `${name}: ${stored[name]}`)}>
              <div className="dodd-task-form">
                {NAMES.map((name) => {
                  const { label, help, lines } = FIELDS[name];
                  const given = { value: values[name], onChange: (e: { target: { value: string } }) => set(name, e.target.value) };
                  return (
                    <Fragment key={name}>
                      <Field label={label} help={help}>{lines ? <Textarea mono rows={3} {...given} /> : <TextField {...given} />}</Field>
                      <SavedNow show={theirs.includes(name)} label={`${label}, as saved now`} text={stored[name]} />
                    </Fragment>
                  );
                })}
              </div>
            </MoreFields>
          </div>
        ) : <Notes html={record.notes} />}
      </PanelSection>
      {/* An item ticked while the form is open changes the text in it, and is saved with it. */}
      <Checklist items={items} {...(open ? { onTick: (i, item) => set("notes", tick(values.notes, i, item) ?? values.notes) } : { onTick: (i, item) => void ticks.send(i, item), sent: ticks.sent, error: ticks.error })} {...at} />
      <DraftBar bar={{ ...bar, afterSave: () => edit.current, onDiscard: () => { bar.onDiscard?.(); setEditing(false); } }} />
    </>
  );
}
