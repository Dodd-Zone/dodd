"use client";

// Create task: what a new task needs; the rest (Planned for, Estimate, Waiting on) is set in its panel. It is always the owner's (an agent makes its own tasks). What is typed stays in this
// browser until the task is made or the form is cancelled, also after closing and a reload.

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { Button, Combobox, DatePicker, Dialog, Field, FormRow, FormSection, InlineAlert, InlineConfirm, Select, Textarea, TextField } from "@dodd/ui";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { toast } from "@/components/shell/ToastHost";
import type { TaskLinks } from "@/lib/pages/new-task";
import type { PageView } from "@/lib/pages/page-view";
import { priorityWords, type TasksView } from "@/lib/pages/task-fields";
import { named } from "@/lib/pages/words";
import { ApiError, createTask, type Task } from "@/lib/tasks-client";
import { leave, useKeptText } from "@/components/shell/leave-guard";
import { afterSending, useTyped } from "@/lib/typed-text";
import { fieldsOf, listOf, NEW_TASK, problemsOf, projectOf, typedInto, type FieldName, type NewTask } from "./new-task";
import { PathsField } from "./PathsField";

type Links = PageView<TaskLinks>;
const UNREAD = "Missions and roadmap steps can't be read now. The task can be made without them.";

/** The missions and steps, asked for each time the dialog opens. `null` while they are read. */
function useLinks(open: boolean): { links: Links | null; again: () => void } {
  const [links, setLinks] = useState<Links | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!open) return;
    let live = true;
    fetch("/api/tasks/links", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<Links>) : Promise.reject(new Error(`The dashboard answered ${res.status}`))))
      .catch((err: unknown): Links => ({ missions: [], steps: [], partial: [], counts: {}, asOf: "", error: { name: "Missions and roadmaps", reason: err instanceof TypeError ? "The dashboard did not answer" : (err as Error).message } }))
      .then((got) => { if (live) setLinks(got); });
    return () => { live = false; };
  }, [open, turn]);
  return { links, again: () => { setLinks(null); setTurn((n) => n + 1); } };
}

/** `project`: the one the list is filtered by. `onCreated` hears of the task only while the page is still there and the dialog open. */
export function CreateTask({ open, view, project, onClose, onCreated }: { open: boolean; view: TasksView; project: string | null; onClose: () => void; onCreated: (task: Task) => void }) {
  const router = useRouter();
  const formId = useId();
  const [form, setForm] = useTyped<NewTask>("create-task", NEW_TASK);
  const { links, again } = useLinks(open);
  const [wrong, setWrong] = useState<Partial<Record<FieldName, string>>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  /** Counts the tries, so that the first wrong field takes the focus once for each. */
  const [refused, setRefused] = useState(0);
  const sending = useRef(false);
  const shown = useRef(open);
  const fields = useRef<HTMLFormElement>(null);
  const title = useRef<HTMLInputElement>(null);
  useEffect(() => {
    shown.current = open;
    return () => { shown.current = false; };
  }, [open]);
  useEffect(() => { if (refused) fields.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus(); }, [refused]);

  const usual = {
    project: view.projects.find((p) => p.value === project)?.value ?? "",
    byDefault: view.defaultProject ?? "",
    status: (view.statuses.find((s) => s.category === "open") ?? view.statuses[0])?.id ?? "todo",
  };
  const typed = JSON.stringify(form) !== JSON.stringify(NEW_TASK);
  useKeptText(open && typed);
  const set = (name: FieldName) => (to: string | null) => {
    if (sending.current) return;
    setFailed(null);
    setWrong(({ [name]: _, ...rest }) => rest);
    setForm((now) => typedInto(now, name, to, usual));
  };
  const refuse = (what: Partial<Record<FieldName, string>>) => {
    setWrong(what);
    setRefused((n) => n + 1);
  };

  /** Something may be typed by now where somebody went on to: then it asks first. */
  const openLater = (href: string) => leave(() => router.push(href), new URL(href, window.location.href));

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending.current) return;
    if (!form.title.trim()) return refuse({ title: "Give the task a title." });
    // A text that is no date says so at its field, and the form does not hear of it.
    if (!event.currentTarget.checkValidity()) return refuse({});
    sending.current = true;
    setBusy(true);
    setFailed(null);
    setWrong({});
    // Back changes the address at once, and this page is still there until the other one is drawn.
    const from = window.location.pathname;
    const stays = () => shown.current && window.location.pathname === from;
    try {
      const task = await createTask(fieldsOf(form, usual));
      setForm(afterSending(form, NEW_TASK));
      const label = `Created ${named(task.title)} · ${view.statuses.find((s) => s.id === task.status)?.label ?? task.status}`;
      if (task.stepError) toast(`${label}. Its roadmap step was not linked: ${task.stepError}`, { tone: "error" });
      if (stays()) {
        if (!task.stepError) toast(label);
        onCreated(task);
      } else {
        // Somebody went on to something else: the task doesn't open over that.
        if (!task.stepError) toast(label, { action: { label: "Open", onSelect: () => openLater(`/tasks?task=${task.id}`) } });
        void refreshWhenBack(router);
      }
      return;
    } catch (err) {
      const { fields: at, rest } = problemsOf(err instanceof ApiError ? err.issues : []);
      const known = Object.values(at), name = `“${form.title.trim()}”`;
      if (!stays()) {
        toast(err instanceof TypeError ? `The dashboard did not answer, so it is not known whether ${name} was created.` : `${name} was not created: ${[...known, ...rest].join("; ") || (err as Error).message}`, { tone: "error" });
        return;
      }
      if (known.length) refuse(at);
      if (at.step) {
        setForm((now) => ({ ...now, step: null }));
        again(); // it is taken: the list of free steps is another one now
      }
      if (err instanceof TypeError) setFailed("The dashboard did not answer, so it is not known whether the task was created. Look in the list before you try again.");
      else if (rest.length || !known.length) setFailed(`The task was not created: ${rest.join("; ") || (err as Error).message}`);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.currentTarget.requestSubmit();
  };
  const give = () => {
    if (!sending.current) {
      setForm(NEW_TASK);
      setWrong({});
      setFailed(null);
    }
    onClose();
  };

  if (!open) return null;
  const bad = links ? [...(links.error ? [links.error] : []), ...links.partial] : [];
  const status = form.status ?? usual.status, chosenProject = projectOf(form, usual), byDefault = view.projects.find((p) => p.value === usual.byDefault)?.name;
  return (
    <Dialog
      className="dodd-create-task" title="Create task" start={title} onClose={onClose}
      footer={(
        <>
          {failed ? <InlineAlert tone="error" text={failed} /> : null}
          <div data-part="buttons">
            {typed && !busy ? (
              <InlineConfirm
                question="Discard what you typed?" confirmLabel="Discard" cancelLabel="Keep editing" tone="destructive" open={discarding} onOpenChange={setDiscarding}
                trigger={<Button variant="quiet">Cancel</Button>} onConfirm={give}
              />
            ) : <Button variant="quiet" onClick={give}>Cancel</Button>}
            {discarding ? null : <Button variant="primary" type="submit" form={formId} busy={busy} busyLabel="Creating…">Create task</Button>}
          </div>
        </>
      )}
    >
      <form ref={fields} id={formId} className="dodd-task-form" noValidate onSubmit={(e) => void create(e)} onKeyDown={onKey}>
        <Field label="Title" required error={wrong.title}>
          <TextField ref={title} value={form.title} readOnly={busy} onChange={(e) => set("title")(e.target.value)} />
        </Field>
        <FormSection title="Properties" level={3}>
          <FormRow>
            <Field label="Status" error={wrong.status}>
              <Select value={status} onValueChange={set("status")} disabled={busy} options={view.statuses.map((s) => ({ value: s.id, label: s.label }))} />
            </Field>
            <Field label="Priority" error={wrong.priority}>
              <Select value={form.priority} onValueChange={set("priority")} disabled={busy} options={[{ value: "", label: "No priority" }, ...view.priorities.map((p) => ({ value: p.id, label: priorityWords(p) }))]} />
            </Field>
          </FormRow>
          <FormRow>
            <Field label="Project" error={wrong.project} help={byDefault ? `Without another choice: ${byDefault}` : undefined}>
              <Combobox value={chosenProject || null} onValueChange={set("project")} disabled={busy} placeholder="No project" options={view.projects.filter((p) => p.group === "project").map((p) => ({ value: p.value, label: p.name, recordKey: p.value }))} />
            </Field>
            <Field label="Due" error={wrong.due}>
              <DatePicker value={form.due} onValueChange={set("due")} today={view.today} disabled={busy} />
            </Field>
          </FormRow>
          <Field label="Labels" error={wrong.labels} help="A new one can be typed. A comma or Enter adds it.">
            <Combobox multiple freeText value={listOf(form.labels)} onValueChange={(to) => set("labels")(to.join("\n"))} disabled={busy} options={view.labels.map((l) => ({ value: l, label: l }))} />
          </Field>
        </FormSection>
        <FormSection title="Linked to" level={3}>
          {bad.length ? <InlineAlert tone="partial" text={links?.error ? UNREAD : "Some missions or roadmaps can't be read"} sources={bad.map(({ name, reason }) => ({ name, reason }))} onRetry={again} /> : null}
          <Field label="Mission" error={wrong.mission}>
            <Combobox value={form.mission || null} onValueChange={set("mission")} loading={!links} disabled={busy} placeholder="No mission" options={(links?.missions ?? []).map((m) => ({ value: m.slug, label: m.title }))} />
          </Field>
          <Field label="Roadmap step" error={wrong.step} help="Steps that are still to do and have no task yet.">
            <Combobox value={form.step || null} onValueChange={set("step")} loading={!links} disabled={busy} placeholder="No step" options={(links?.steps ?? []).map((s) => ({ value: s.key, label: s.title, hint: s.roadmap }))} />
          </Field>
          <PathsField label="Files and folders" error={wrong.refs} value={listOf(form.refs)} onChange={(paths) => set("refs")(paths.join("\n"))} />
        </FormSection>
        <Field label="Notes" error={wrong.notes} help="Markdown. “## Brief” says what an agent should do; “- [ ]” begins an item of the checklist.">
          <Textarea mono rows={5} value={form.notes} readOnly={busy} onChange={(e) => set("notes")(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}
