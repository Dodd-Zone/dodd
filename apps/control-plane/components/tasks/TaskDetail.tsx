"use client";

// One task. It opens in read mode (TaskRead: the notes rendered, links you can
// open or copy); Edit switches to the form below and Done returns to read mode
// (saving unsaved notes first). A task with an unsent notes draft opens in the
// form, so the draft is never hidden.
//
// In the form, every field change is saved at once (PATCH, on disk
// before the reply). The notes text saves on blur, Ctrl+S or the Save button;
// until then an unsent draft is kept in this browser so a reload or a crashed
// dashboard does not lose typing. Each save sends the `updated` it started
// from, so a change made meanwhile (another tab, a Claude session) comes back
// as a conflict to resolve instead of being overwritten.
//
// The notes draft remembers the saved notes it was typed over (`base`). A save
// clears only the text it sent, so typing during a slow save stays a draft. When
// the saved notes move on under a draft (a conflict), nothing saves until the
// user chooses Keep mine or Take theirs.
//
// One frame everywhere: the page frame's Inspector (components/ui/Inspector.tsx:
// beside the Tasks register above 1240px, a sheet below it, a full page with
// Back on a phone), with the controls in its footer. Today and a roadmap have
// no register, so they pass overlay (always the sheet) and keep ?task= in their
// address (lib/use-detail-param.ts), as Tasks does.

import { useCallback, useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { ApiError, deleteTask, getTask, getTaskSessions, launchCommand, patchTask, type ProjectChoice, type Task, type TaskPatch, type TaskPriorityDef, type TaskStatusDef, type TaskSessionInfo } from "@/lib/tasks-client";
import { briefOf, categoryOfTask, checklistOf } from "@dodd/tasks/derive";
import { Select } from "@/components/primitives/Select";
import { TaskComments } from "@/components/tasks/TaskComments";
import { Icon } from "@/components/ui/Icon";
import { DueBadge } from "@/components/ui/Badges";
import { DatePicker } from "@/components/primitives/DatePicker";
import { LabelInput, ProjectPicker } from "@/components/tasks/Pickers";
import { ProjectModal } from "@/components/tasks/ProjectModal";
import { PathList } from "@/components/tasks/PathList";
import { TaskRead } from "@/components/tasks/TaskRead";
import { useWorkspaceToday, useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { askConfirm } from "@/components/shell/AppDialog";
import { Inspector } from "@/components/ui/Inspector";
import { RegisterInspector } from "@/components/register/RegisterInspector";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import Link from "next/link";
import { useRegister } from "@/components/register/RegisterSplit";
import { StatusTag, type TagTone } from "@/components/ui/StatusTag";
import { CopyResume } from "@/components/sessions/CopyResume";
import { sessionAgent } from "@/lib/session-agents";
import { shortDateTime } from "@/lib/format/fixed-date";
import type { DashboardTaskChip } from "@dodd/core-lib/dashboard-table";


function draftKey(id: string) {
  return `dodd.task-draft.${id}`;
}
/** An unsent notes draft kept in this browser: its text and the saved notes it was typed over (null: unknown, an older draft). */
type Draft = { text: string; base: string | null };
function readDraft(id: string): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(id));
    if (raw === null) return null;
    try {
      const d = JSON.parse(raw) as { v?: unknown; text?: unknown; base?: unknown } | null;
      if (d && typeof d === "object" && d.v === 1 && typeof d.text === "string") return { text: d.text, base: typeof d.base === "string" ? d.base : null };
    } catch {
      /* not JSON */
    }
    return { text: raw, base: null }; // a plain-text draft from before the base was stored
  } catch {
    return null;
  }
}
function writeDraft(id: string, draft: Draft | null) {
  try {
    if (draft === null) localStorage.removeItem(draftKey(id));
    else localStorage.setItem(draftKey(id), JSON.stringify({ v: 1, ...draft }));
  } catch {
    /* storage unavailable: the textarea still holds the text */
  }
}

/** Notes as the file stores them: a reply to a notes save carries them as sent, every read without the
 *  leading newline and with one trailing newline. Compare notes only in this form. */
function storedNotes(text: string): string {
  const rest = text.replace(/\r\n/g, "\n").replace(/^\n/, "");
  return rest && !rest.endsWith("\n") ? `${rest}\n` : rest;
}
const sameNotes = (a: string, b: string) => storedNotes(a) === storedNotes(b);

/**
 * A text field saved on blur. It stays mounted while other fields save, so typing in it is never reset by
 * another field's save. Untouched (no edit since it got focus, compared in the saved form `normalize`
 * gives) it follows the saved value even while focused, and leaving it saves nothing, so it can never
 * write an old value over a newer one. An edit is saved on blur; once that save succeeds the field shows
 * the saved value. A failed or refused edit stays in the field until it saves or Escape puts back the
 * saved value; leaving the field again retries it. `onCommit` returns the save, or nothing to refuse.
 */
function BlurInput({ value, normalize = (v: string) => v, onCommit, onRevert, onGone, onDraft, inputRef, onKeyDown, ...rest }: {
  value: string;
  normalize?: (v: string) => string;
  onCommit: (v: string) => Promise<boolean> | void;
  /** The field shows the saved value again (Escape, or left untouched). */
  onRevert?: () => void;
  /** The field left the form (a status that hides it, Done): whatever it held is gone. */
  onGone?: () => void;
  onDraft?: (v: string) => void;
  inputRef?: Ref<HTMLInputElement>;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "onBlur" | "onFocus">) {
  const [draft, setDraftState] = useState(value);
  const draftRef = useRef(value);
  const setDraft = (v: string) => {
    draftRef.current = v;
    setDraftState(v);
  };
  const [saved, setSaved] = useState(0);
  // The saved value when focus came in (null: not focused), and whether the text is an edit that did not save.
  const focusValue = useRef<string | null>(null);
  const failed = useRef(false);
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => () => gone.current?.(), []);
  useEffect(() => {
    const at = focusValue.current;
    const typed = normalize(draftRef.current);
    if (at === null) {
      if (!failed.current) setDraft(value);
    } else if (typed === at || typed === value) {
      focusValue.current = value;
      setDraft(value);
    }
  }, [value, saved]); // eslint-disable-line react-hooks/exhaustive-deps -- normalize is a pure helper
  return (
    <input
      {...rest}
      ref={inputRef}
      value={draft}
      onFocus={() => (focusValue.current = value)}
      onChange={(e) => {
        setDraft(e.target.value);
        onDraft?.(e.target.value);
      }}
      onBlur={(e) => {
        const at = focusValue.current;
        focusValue.current = null;
        const v = e.target.value;
        if (normalize(v) === at && !failed.current) {
          setDraft(value);
          return onRevert?.();
        }
        const run = onCommit(v);
        if (!run) failed.current = normalize(v) !== value;
        else
          void run.then((ok) => {
            failed.current = !ok;
            if (ok) setSaved((n) => n + 1);
          });
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && (draft !== value || failed.current)) {
          e.preventDefault();
          failed.current = false;
          setDraft(value);
          if (focusValue.current !== null) focusValue.current = value;
          onRevert?.();
          return;
        }
        onKeyDown?.(e);
      }}
    />
  );
}

/** A status category as the kit's tag tone (StatusTag). */
const TONE: Record<string, TagTone> = { open: "todo", active: "doing", waiting: "waiting", blocked: "blocked", closed: "done" };

/** Flip the n-th checklist item in a body. */
function toggleChecklist(body: string, index: number): string {
  let n = -1;
  let fenced = false;
  return body
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
      if (fenced) return line;
      const m = line.match(/^(\s*[-*]\s+\[)([ xX])(\]\s+.*)$/);
      if (!m) return line;
      n += 1;
      return n === index ? `${m[1]}${m[2] === " " ? "x" : " "}${m[3]}` : line;
    })
    .join("\n");
}

export function TaskDetail({
  id,
  initial,
  projects,
  chips,
  labels,
  statuses,
  priorities,
  onClose,
  onChanged,
  overlay,
}: {
  id: string;
  initial: Task | null;
  projects: ProjectChoice[];
  /** Chips installed packages add to this task. */
  chips?: DashboardTaskChip[];
  labels: string[];
  statuses: TaskStatusDef[];
  priorities: TaskPriorityDef[];
  onClose: () => void;
  onChanged: () => void;
  /** Always true: RegisterLayout reads it from the element to know the inspector is open. */
  open: true;
  /** A sheet over the page at every width (Today, a roadmap: no register column). */
  overlay?: boolean;
}) {
  // Inside the Tasks register (R4's RegisterSplit) the task is its inspector pane; Today and a roadmap keep the v1 sheet.
  const reg = useRegister();
  const inRegister = Boolean(reg) && !overlay;
  // The register shows its first row when the address names none. Before an edit, name it, so a change that
  // reorders the list (a new due date) cannot swap the inspector to another task mid-edit (review #32-1).
  const regRef = useRef(reg);
  regRef.current = reg;
  const pin = useCallback(() => {
    const r = regRef.current;
    if (r && r.implicit && r.selectedId === id) r.select(id);
  }, [id]);
  const [newProject, setNewProject] = useState<string | null>(null);
  const [task, setTask] = useState<Task | null>(initial);
  const [missing, setMissing] = useState(false);
  // The notes as typed, and the saved notes they were typed over. They differ while a draft is unsent.
  // A stored draft brings its base, so a conflict shown before a reload is still one after it.
  const [stored] = useState(() => readDraft(id));
  const [body, setBodyState] = useState(() => stored?.text ?? initial?.body ?? "");
  const [base, setBaseState] = useState(() => stored?.base ?? initial?.body ?? "");
  const bodyRef = useRef(body);
  const baseRef = useRef(base);
  const baseKnown = useRef(stored?.base != null);
  // The stored draft text this editor wrote (or found), and whether it is still on the page: a reply that lands
  // after the editor closed, or a save of notes another editor of this task stored since, leaves storage alone.
  const owned = useRef<string | null>(stored?.text ?? null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  /** Set the notes (and their base). `persist` false leaves the stored draft alone: another tab may own it. */
  const setNotes = useCallback(
    (text: string, nextBase?: string, persist = true) => {
      bodyRef.current = text;
      setBodyState(text);
      if (nextBase !== undefined) {
        baseRef.current = nextBase;
        setBaseState(nextBase);
      }
      if (!persist) return;
      if (!sameNotes(text, baseRef.current)) {
        if (!alive.current) return; // a closed editor stores no draft
        writeDraft(id, { text, base: baseRef.current });
        owned.current = text;
      } else {
        // Saved (also by a reply that lands after the editor closed): drop the draft this editor stored, if it is still there.
        if (readDraft(id)?.text === owned.current) writeDraft(id, null);
        owned.current = null;
      }
    },
    [id],
  );
  const dirty = !sameNotes(body, base);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // An empty title is refused where it was typed; Done waits until it is fixed or put back.
  const [titleError, setTitleError] = useState(false);
  const titleBad = useRef(false);
  const [titleResets, setTitleResets] = useState(0);
  const flagTitle = (bad: boolean) => {
    titleBad.current = bad;
    setTitleError(bad);
  };
  // Text fields whose edit did not save, with why: shown beside each until it saves or is put back.
  const [unsaved, setUnsaved] = useState<Record<string, string>>({});
  const unsavedRef = useRef(unsaved);
  const markUnsaved = (k: string, why: string | null) => {
    const next = { ...unsavedRef.current };
    if (why === null) delete next[k];
    else next[k] = why;
    unsavedRef.current = next;
    setUnsaved(next);
  };
  const [copied, setCopied] = useState(false);
  // Read mode first, unless an unsent notes draft is waiting in the form.
  const [editing, setEditing] = useState(dirty);
  const openedForDraft = useRef(dirty); // the form opened only because a stored draft was waiting
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  // Keyboard focus follows the switch: to the title in the form, back to Edit after Done.
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (editing && !wasEditing.current) titleRef.current?.focus();
    if (!editing && wasEditing.current) editButtonRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  const taskRef = useRef(task);
  taskRef.current = task;

  /**
   * Show a saved version of the task. Notes without a draft follow it. `sent` marks the reply to our own
   * notes save: those notes are the new base, and text typed since stays a draft. `rebase` (the first read
   * from disk) takes an older stored draft, saved without its base, as typed over the file's notes.
   * Otherwise a draft keeps its base, and saved notes that moved on under it are a conflict to resolve.
   */
  const adopt = useCallback(
    (next: Task, opts: { sent?: string; rebase?: boolean } = {}) => {
      taskRef.current = next;
      setTask(next);
      const typed = bodyRef.current;
      if (opts.sent !== undefined) setNotes(typed === opts.sent ? next.body : typed, next.body);
      // No draft: follow the saved notes. On the first read, also drop a stored draft that holds nothing new
      // (a plain-text draft from before the base was stored, equal to the notes it was typed over).
      else if (sameNotes(typed, baseRef.current)) setNotes(next.body, next.body, Boolean(opts.rebase));
      // The draft is already what is saved (its save landed but the reply was lost, or another tab saved the same).
      else if (sameNotes(typed, next.body)) {
        setNotes(next.body, next.body);
        // A leftover draft opened the form; nothing is left to edit, so show the task as usual (unless typing began).
        const inForm = document.activeElement instanceof HTMLElement && document.activeElement.closest(".tk-detail");
        if (opts.rebase && openedForDraft.current && !inForm) setEditing(false);
      } else if (opts.rebase && !baseKnown.current) setNotes(typed, next.body);
      openedForDraft.current = false;
    },
    [setNotes],
  );
  // The agent and folder of each recorded session, for its copy-only resume command (E1). Unknown until the server has looked.
  const [resumable, setResumable] = useState<Record<string, TaskSessionInfo>>({});
  const sessionKey = (task?.sessions ?? []).join(",");
  useEffect(() => {
    if (!sessionKey) return;
    let cancelled = false;
    getTaskSessions(id)
      .then((r) => !cancelled && setResumable(r.sessions))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [id, sessionKey]);

  // Always start from the file on disk, not only the list's copy.
  useEffect(() => {
    let cancelled = false;
    getTask(id)
      .then((t) => {
        if (!cancelled) adopt(t, { rebase: true });
      })
      .catch((e) => {
        // 404: no such file; 400: not even a valid task id (a stale or mistyped link).
        if (!cancelled && e instanceof ApiError && (e.status === 404 || e.status === 400)) setMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id, adopt]);

  // Saves run one after another, each from the `updated` the previous one
  // returned: two quick changes (two labels) never race into a conflict.
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const inflight = useRef(0);
  const failures = useRef(0); // saves that failed, so Done can tell whether one in its batch did
  const lastFailure = useRef(""); // why the last save failed, for a text field to show beside itself
  const saveNow = useCallback(
    async (patch: TaskPatch, field?: string): Promise<boolean> => {
      const cur = taskRef.current;
      if (!cur) return false;
      if (!field) setError(null);
      // Notes that already are the saved notes go nowhere (the same notes queued twice, the second after the first landed).
      if (patch.body !== undefined && sameNotes(patch.body, cur.body)) {
        adopt(cur, { sent: patch.body });
        return true;
      }
      // Notes go out only over the saved notes they were typed on: after a conflict the user chooses first.
      if (patch.body !== undefined && !sameNotes(baseRef.current, cur.body)) return false;
      try {
        const next = await patchTask(id, patch, cur.updated);
        adopt(next, patch.body !== undefined ? { sent: patch.body } : {});
        onChanged();
        return true;
      } catch (e) {
        // A conflict whose saved notes already are the notes sent (a lost reply, or the same text saved elsewhere) is a save.
        if (e instanceof ApiError && e.status === 409 && e.current && patch.body !== undefined && sameNotes(e.current.body, patch.body)) {
          adopt(e.current, { sent: patch.body });
          onChanged();
          return true;
        }
        failures.current += 1;
        let message: string;
        if (e instanceof ApiError && e.status === 409 && e.current) {
          adopt(e.current);
          // A text field keeps the edit and saves it over the other change when you leave it again (last writer wins);
          // notes keep the draft; everything else shows the saved version.
          message = field
            ? `Saved elsewhere meanwhile (another tab or a Claude session). Your edit to ${field} is not saved yet: leave the field again to save it over that change, or press Escape for the saved value.`
            : patch.body !== undefined
              ? "This task was changed somewhere else meanwhile (another tab or a Claude session). Your notes are kept here and are not saved yet."
              : "This task was changed somewhere else meanwhile (another tab or a Claude session). It now shows the saved version; make your change again.";
        } else if (e instanceof ApiError && e.issues.length) {
          message = e.issues.map((i) => `${i.field}: ${i.message}`).join("; ");
        } else {
          message = (e as Error).message;
        }
        lastFailure.current = message;
        if (!field) setError(message);
        return false;
      }
    },
    [id, onChanged, adopt],
  );

  /** Queue a save. `field`: a text field's label, which shows its own failure beside itself. */
  const save = useCallback(
    (patch: TaskPatch, field?: string): Promise<boolean> => {
      pin();
      inflight.current += 1;
      setSaving(true);
      const run = queue.current.then(() => saveNow(patch, field)).finally(() => {
        inflight.current -= 1;
        setSaving(inflight.current > 0);
      });
      queue.current = run;
      return run;
    },
    [saveNow, pin],
  );

  /** Save the notes as typed now (or `text`). False when they did not save (an error or a conflict shows). */
  const saveBody = useCallback(
    (text: string = bodyRef.current): Promise<boolean> => (sameNotes(text, baseRef.current) ? Promise.resolve(true) : save({ body: text })),
    [save],
  );

  /** Back to read mode once every save has landed: one tap, even when it also ends a blur save. */
  const closing = useRef(false);
  const finishEditing = useCallback(async () => {
    if (closing.current) return;
    closing.current = true;
    try {
      // Any save that fails from here on (those still out, the blur save below) keeps the form open with its error.
      const failed = failures.current;
      // Commit the field being typed in (its blur save), then wait for every save that is out.
      const typing = document.activeElement;
      if (typing instanceof HTMLElement && typing.matches("input,textarea")) typing.blur();
      await queue.current;
      if (titleBad.current) return titleRef.current?.focus();
      // A save that failed in this batch, or a field edit that did not save earlier, keeps the form open with its
      // error. Focus goes to the marked field, where leaving it again retries the save.
      if (failures.current !== failed || Object.keys(unsavedRef.current).length) {
        return document.querySelector<HTMLElement>(".tk-detail [aria-invalid='true']")?.focus();
      }
      // Notes typed while an earlier save was out go now.
      for (let i = 0; i < 3 && !sameNotes(bodyRef.current, baseRef.current); i++) {
        if (!(await saveBody())) return;
      }
      if (sameNotes(bodyRef.current, baseRef.current)) {
        setError(null); // a notice about the form (a dropped edit) does not outlive it
        setEditing(false);
      }
    } finally {
      closing.current = false;
    }
  }, [saveBody]);

  /** A conflict: keep the draft over the newer saved notes (and save it), or drop it for them. Focus stays in the notes. */
  const keepMine = () => {
    const cur = taskRef.current;
    if (!cur) return;
    setNotes(bodyRef.current, cur.body);
    notesRef.current?.focus();
    void saveBody();
  };
  const takeTheirs = () => {
    const cur = taskRef.current;
    if (cur) setNotes(cur.body, cur.body);
    setError(null);
    notesRef.current?.focus();
  };

  if (missing || !task) {
    // D25 (DESIGN.md): a task that is gone says so in the kit's empty block, with the way back.
    const body = missing ? (
      <div role="status">
        <EmptyBlock
          title="This task is no longer here"
          actions={overlay ? <Link href="/tasks" className="abtn">Back to Tasks</Link> : <button type="button" className="abtn" onClick={onClose}>Back to Tasks</button>}
        >
          No task {id}. It may have been renamed or removed on disk.
        </EmptyBlock>
      </div>
    ) : (
      <p className="tk-empty">Loading {id}…</p>
    );
    if (inRegister) {
      return (
        <RegisterInspector title={missing ? "Task not found" : id} recordKey={missing ? id : undefined} onClose={onClose} backLabel="Tasks">
          <div className="tk-detail tk-detail--inspector tk-detail--register">{body}</div>
        </RegisterInspector>
      );
    }
    return (
      <Inspector title={missing ? "Task not found" : id} meta={missing ? id : undefined} open onClose={onClose} closeLabel="Back" overlay={overlay}>
        {body}
      </Inspector>
    );
  }

  const today = useWorkspaceToday();
  const zone = useWorkspaceZone();
  const cl = checklistOf(body);
  const brief = briefOf(body);
  const checklistItems: { text: string; done: boolean }[] = [];
  {
    let fenced = false;
    for (const line of body.split("\n")) {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
      if (fenced) continue;
      const m = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
      if (m) checklistItems.push({ done: m[1] !== " ", text: m[2] });
    }
  }

  const field = (label: string, control: ReactNode) => (
    <label className="tk-field">
      <span>{label}</span>
      {control}
    </label>
  );

  /** Save a text field's edit; a failure stays marked beside the field (Done waits for it) until it saves or is put back. */
  const commitField = (k: string, label: string, patch: TaskPatch): Promise<boolean> =>
    save(patch, label).then((ok) => {
      markUnsaved(k, ok ? null : lastFailure.current);
      return ok;
    });
  const unsavedNote = (k: string) =>
    unsaved[k] ? (
      <span className="tk-field-error" id={`tk-unsaved-${k}-${id}`} role="alert">
        Not saved. {unsaved[k]}
      </span>
    ) : null;

  /** A text field of the task, saved on blur; keyed by its name so another field's save never resets it. */
  const TEXT_LABEL = { estimate: "Estimate", jira: "Jira", waiting_on: "Waiting on", repo: "Repo", branch: "Branch", worktree: "Worktree", pr: "Pull request" } as const;
  const textField = (k: keyof typeof TEXT_LABEL, placeholder: string, upper = false) => {
    const norm = (raw: string) => (upper ? raw.trim().toUpperCase() : raw.trim());
    return (
      <>
        <BlurInput
          key={k}
          value={task[k] ?? ""}
          normalize={norm}
          placeholder={placeholder}
          aria-invalid={unsaved[k] ? true : undefined}
          aria-describedby={unsaved[k] ? `tk-unsaved-${k}-${id}` : undefined}
          onCommit={(raw) => {
            const v = norm(raw);
            if (v !== (taskRef.current?.[k] ?? "")) return commitField(k, TEXT_LABEL[k], { [k]: v || null });
            markUnsaved(k, null);
            return Promise.resolve(true);
          }}
          onRevert={() => markUnsaved(k, null)}
          onGone={() => {
            // A status that hides the field (Waiting on) drops an edit that did not save: say so.
            if (unsavedRef.current[k]) setError(`Your ${TEXT_LABEL[k]} edit did not save and was dropped: the field is hidden for this status.`);
            markUnsaved(k, null);
          }}
        />
        {unsavedNote(k)}
      </>
    );
  };

  const statusLabel = statuses.find((s) => s.id === task.status)?.label ?? task.status;
  // The saved notes moved on under a draft (another tab, a Claude session): nothing saves until the user picks one.
  const notesConflict = dirty && !sameNotes(base, task.body) && !sameNotes(body, task.body);
  const [state, stateIcon, stateText] = saving
    ? (["saving", "refresh", "Saving"] as const)
    : titleError
      ? (["invalid", "error", "Title needed"] as const)
      : notesConflict
        ? (["invalid", "warning", "Notes conflict"] as const)
        : dirty
          ? (["dirty", "warning", "Unsaved notes"] as const)
          : (["saved", "success", "Saved"] as const);
  const saveState = (
    <span className="tk-save" data-state={state}>
      <Icon name={stateIcon} size={14} />
      {stateText}
    </span>
  );
  // One press or tap of Done saves and closes (V60-80). Focus stays put on mousedown: a blur save there would
  // relabel the footer, shifting Done from under the pointer before the click. Done saves the field itself and
  // waits for any save that is out, so it is never disabled while saving.
  const editControl = editing ? (
    <button type="button" className="abtn abtn--primary" onMouseDown={(e) => e.preventDefault()} onClick={() => void finishEditing()} title="Back to read mode (saves unsaved notes)">
      Done
    </button>
  ) : task.broken ? null : ( // a broken file is repaired by hand; every edit here would be refused
    <button type="button" ref={editButtonRef} className="abtn" onClick={() => { pin(); setEditing(true); }} title="Edit this task">
      <Icon name="edit" size={14} /> Edit
    </button>
  );
  const deleteControl = (
    <button
      type="button"
      className="abtn"
      aria-label="Delete task"
      title="Delete (moves it to the trash)"
      onClick={async () => {
        const ok = await askConfirm(
          `${task.key ?? task.id} "${task.title}" and its comments move to the trash (content/.trash/tasks/). You can restore it from Tasks, Settings, Trash.`,
          { title: "Delete this task?", confirmLabel: "Delete" },
        );
        if (!ok) return;
        try {
          await deleteTask(task.id);
          writeDraft(id, null);
          onChanged();
          onClose();
        } catch (e) {
          setError((e as Error).message);
        }
      }}
    >
      <Icon name="trash" />
      Delete
    </button>
  );

  const content = (
    <>
      {editing ? (
      <>
      <BlurInput
        inputRef={titleRef}
        className="tk-title-input"
        value={task.title}
        title={task.title}
        key={`title:${titleResets}`}
        aria-label="Title"
        normalize={(raw) => raw.trim()}
        aria-invalid={titleError || unsaved.title ? true : undefined}
        aria-describedby={titleError ? `tk-title-error-${id}` : unsaved.title ? `tk-unsaved-title-${id}` : undefined}
        onCommit={(raw) => {
          const v = raw.trim();
          flagTitle(!v);
          if (!v) return;
          if (v !== taskRef.current?.title) return commitField("title", "Title", { title: v });
          markUnsaved("title", null);
          return Promise.resolve(true);
        }}
        onRevert={() => {
          flagTitle(false);
          markUnsaved("title", null);
        }}
        onGone={() => markUnsaved("title", null)}
        onDraft={(v) => titleBad.current && v.trim() && flagTitle(false)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      {unsavedNote("title")}
      {titleError ? (
        <div className="tk-error" id={`tk-title-error-${id}`}>
          <Icon name="error" size={14} />
          <span role="alert">A task needs a title. Type one, or put back “{task.title}”.</span>
          <button
            type="button"
            className="abtn"
            onClick={() => {
              flagTitle(false);
              markUnsaved("title", null);
              setTitleResets((n) => n + 1);
              requestAnimationFrame(() => titleRef.current?.focus());
            }}
          >
            Put back
          </button>
        </div>
      ) : null}
      </>
      ) : null}

      {error ? <div className="tk-error" role="alert"><Icon name="error" size={14} />{error}</div> : null}

      {!editing ? (
        <TaskRead task={task} body={body} statuses={statuses} priorities={priorities} projects={projects} chips={chips} />
      ) : (
      <>
      <div className="tk-fields">
        {field(
          "Status",
          <Select
            aria-label="Status"
            value={task.status}
            options={statuses.map((s) => ({ value: s.id, label: s.label, hint: s.label.toLowerCase() === s.category ? undefined : s.category }))}
            onChange={(status) => void save({ status })}
          />,
        )}
        <div className="tk-field">
          <span>Who</span>
          <div className="tk-seg" role="radiogroup" aria-label="Who does it">
            {(["me", "ai"] as const).map((o) => (
              <button key={o} type="button" role="radio" aria-checked={task.owner === o} data-on={task.owner === o ? "true" : undefined} onClick={() => task.owner !== o && void save({ owner: o })}>
                <Icon name={o === "me" ? "user" : "bot"} />
                {o === "me" ? "Me" : "AI"}
              </button>
            ))}
          </div>
        </div>
        {field(
          "Priority",
          <Select
            aria-label="Priority"
            value={task.priority ?? ""}
            options={[{ value: "", label: "None" }, ...priorities.map((p) => ({ value: p.id, label: p.label }))]}
            onChange={(v) => void save({ priority: v || null })}
          />,
        )}
        {field(
          "Due",
          <span className="tk-date">
            <DatePicker aria-label="Due" value={task.due ?? ""} onChange={(v) => void save({ due: v || null })} />
            <DueBadge due={task.due} today={today} />
          </span>,
        )}
        {field("Do it on", <DatePicker aria-label="Do it on" value={task.scheduled ?? ""} onChange={(v) => void save({ scheduled: v || null })} />)}
        {/* A div, not a <label>: a click on a label goes to its first button (a chip's x). */}
        <div className="tk-field">
          <span>Project</span>
          <ProjectPicker
            value={task.project}
            projects={projects}
            onChange={(v) => {
              if ((v ?? "") !== (task.project ?? "")) void save({ project: v });
            }}
            onAdd={(name) => setNewProject(name)}
          />
        </div>
        <div className="tk-field">
          <span>Labels</span>
          <LabelInput
            value={task.labels ?? []}
            options={labels}
            onChange={(v) => void save({ labels: v.length ? v : null })}
          />
        </div>
        {field("Estimate", textField("estimate", "e.g. 30m, 2h, half-day"))}
        {field("Jira", textField("jira", "optional, e.g. ABC-123", true))}
        {categoryOfTask(task) === "waiting" ? field("Waiting on", textField("waiting_on", "who or what")) : null}
        {(
          [
            ["repo", "Repo", "checkout path or owner/name"],
            ["branch", "Branch", "e.g. feat/my-change"],
            ["worktree", "Worktree", "absolute path"],
            ["pr", "Pull request", "https://github.com/…/pull/1"],
          ] as const
        ).map(([k, label, placeholder]) => (
          <label key={k} className="tk-field">
            <span>{label}</span>
            {textField(k, placeholder)}
          </label>
        ))}
      </div>

      <div className="tk-refs">
        <div className="tk-field-label">
          References <span className="tk-dim">(files and folders on this machine the task is about; paths only)</span>
        </div>
        <PathList
          paths={task.refs ?? []}
          onChange={(refs) => void save({ refs: refs.length ? refs : null })}
          addLabel="Add files or folders"
          pickerTitle={`References for ${task.key ?? task.id}`}
          start={projects.find((p) => p.value === task.project)?.dir}
        />
      </div>

      {task.owner === "ai" ? (
        <div className="tk-ai">
          <Icon name="bot" />
          <span>
            <strong>AI-covered.</strong>{" "}
            {brief ? (
              <>Ready to hand to an agent you start yourself.</>
            ) : (
              <>Add a <code>## Brief</code> section to the notes below (what to do, where, what done looks like) to make it ready for an agent.</>
            )}
          </span>
          {brief ? (
            <>
              <button
                type="button"
                className="abtn abtn--primary"
                onClick={() => {
                  void navigator.clipboard?.writeText(launchCommand(task)).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  });
                }}
              >
                {copied ? "Copied" : "Copy launch command"}
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {checklistItems.length ? (
        <div className="tk-checklist">
          <div className="tk-field-label">Checklist {cl.done}/{cl.total}</div>
          {checklistItems.map((c, i) => (
            <label key={i} className="tk-check">
              <input
                type="checkbox"
                checked={c.done}
                onChange={() => {
                  const next = toggleChecklist(body, i);
                  setNotes(next);
                  void saveBody(next);
                }}
              />
              <span>{c.text}</span>
            </label>
          ))}
        </div>
      ) : null}

      <div className="tk-notes">
        <div className="tk-field-label">
          Notes <span className="tk-dim">(markdown: <code>## Brief</code> for agents, <code>- [ ]</code> for a checklist)</span>
        </div>
        <textarea
          ref={notesRef}
          value={body}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => !notesConflict && void saveBody()}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
              e.preventDefault();
              if (!notesConflict) void saveBody();
            }
          }}
          rows={14}
          aria-label="Notes"
        />
        {notesConflict ? (
          <div className="tk-error tk-conflict">
            <Icon name="warning" size={14} />
            <span className="tk-conflict-text">
              <span role="alert">These notes were changed somewhere else while you were editing them. Your text is kept above; choose which version to keep.</span>
              <details>
                <summary>Show the saved notes</summary>
                <pre>{task.body || "(empty)"}</pre>
              </details>
            </span>
            <span className="tk-conflict-actions">
              <button type="button" className="abtn abtn--primary" onClick={keepMine}>Keep mine</button>
              <button type="button" className="abtn" onClick={takeTheirs}>Take theirs</button>
            </span>
          </div>
        ) : null}
        <div className="tk-notes-bar">
          <button type="button" className="abtn abtn--primary" disabled={!dirty || saving || notesConflict} onClick={() => void saveBody()}>
            Save notes
          </button>
          {dirty && !notesConflict ? (
            <button
              type="button"
              className="abtn"
              onClick={() => setNotes(task.body, task.body)}
            >
              Discard changes
            </button>
          ) : null}
        </div>
      </div>

      {newProject !== null ? (
        <ProjectModal
          initialName={newProject}
          takenKeys={projects.filter((p) => p.group === "project").map((p) => p.value)}
          onClose={() => setNewProject(null)}
          onCreated={(p) => {
            setNewProject(null);
            void save({ project: p.key });
          }}
        />
      ) : null}
      </>
      )}

      <TaskComments taskId={task.id} />

      <dl className="tk-facts">
        <dt>File</dt>
        <dd><code>content/{task.path}</code></dd>
        <dt>Created</dt>
        <dd>{task.created ? shortDateTime(new Date(task.created), zone) : "unknown"}</dd>
        <dt>Updated</dt>
        <dd>{task.updated && !task.broken ? shortDateTime(new Date(task.updated), zone) : "unknown"}</dd>
        {task.done_at ? (
          <>
            <dt>Closed</dt>
            <dd>{shortDateTime(new Date(task.done_at), zone)}</dd>
          </>
        ) : null}
        {task.sessions?.length ? (
          <>
            <dt>Sessions</dt>
            <dd>
              {task.sessions.map((s) => {
                const info = resumable[s];
                const agent = sessionAgent(info?.agent);
                return (
                  <div key={s} className="tk-session">
                    <a href={`/sessions?id=${encodeURIComponent(s)}`}>{s.slice(0, 8)}</a>
                    {/* Copy-only: the command goes to the clipboard, nothing is launched. A session with no known agent shows none. */}
                    {agent ? (
                      <>
                        <span className="tk-dim">{agent.label}</span>
                        <CopyResume session={{ sessionId: s, cwd: info?.cwd, cwdExists: info?.cwdExists }} agent={agent} />
                      </>
                    ) : null}
                  </div>
                );
              })}
            </dd>
          </>
        ) : null}
        {task.source ? (
          <>
            <dt>From</dt>
            <dd>{task.source}</dd>
          </>
        ) : null}
      </dl>
    </>
  );

  if (inRegister) {
    return (
      <RegisterInspector
        recordKey={task.key ?? task.id}
        tag={<StatusTag tone={TONE[categoryOfTask(task)] ?? "todo"}>{statusLabel}</StatusTag>}
        title={task.title}
        meta={task.key ? <span title="the file's id">{task.id}</span> : undefined}
        onClose={onClose}
        backLabel="Tasks"
        actions={
          <>
            {editControl}
            {deleteControl}
            {saveState}
          </>
        }
      >
        <div className="tk-detail tk-detail--inspector tk-detail--register">{content}</div>
      </RegisterInspector>
    );
  }

  return (
    <Inspector
      title={task.title}
      meta={
        <>
          {task.key ?? task.id}
          {task.key ? <span title="the file's id"> · {task.id}</span> : null} · <span className="tk-pill" data-status={task.status} data-cat={categoryOfTask(task)}>{statusLabel}</span>
        </>
      }
      open
      onClose={onClose}
      closeLabel="Back"
      overlay={overlay}
      actions={
        <>
          {editControl}
          {deleteControl}
          {saveState}
        </>
      }
    >
      <div className="tk-detail tk-detail--inspector">{content}</div>
    </Inspector>
  );
}
