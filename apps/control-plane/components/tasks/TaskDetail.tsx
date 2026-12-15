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
// One frame everywhere: the page frame's Inspector (components/ui/Inspector.tsx:
// beside the Tasks register above 1240px, a sheet below it, a full page with
// Back on a phone), with the controls in its footer. Today and a roadmap have
// no register, so they pass overlay (always the sheet) and keep ?task= in their
// address (lib/use-detail-param.ts), as Tasks does.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, deleteTask, getTask, getTaskSessions, launchCommand, patchTask, type ProjectChoice, type Task, type TaskPatch, type TaskPriorityDef, type TaskStatusDef, type TaskSessionInfo } from "@/lib/tasks-client";
import { briefOf, categoryOfTask, checklistOf, localDate } from "@dodd/tasks/derive";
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
function readDraft(id: string): string | null {
  try {
    return localStorage.getItem(draftKey(id));
  } catch {
    return null;
  }
}
function writeDraft(id: string, text: string | null) {
  try {
    if (text === null) localStorage.removeItem(draftKey(id));
    else localStorage.setItem(draftKey(id), text);
  } catch {
    /* storage unavailable: the textarea still holds the text */
  }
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
  const [body, setBody] = useState(() => readDraft(id) ?? initial?.body ?? "");
  const [dirty, setDirty] = useState(() => readDraft(id) !== null && readDraft(id) !== initial?.body);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Read mode first, unless an unsent notes draft is waiting in the form.
  const [editing, setEditing] = useState(dirty);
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
        if (cancelled) return;
        setTask(t);
        if (readDraft(id) === null) setBody(t.body);
      })
      .catch((e) => {
        // 404: no such file; 400: not even a valid task id (a stale or mistyped link).
        if (!cancelled && e instanceof ApiError && (e.status === 404 || e.status === 400)) setMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Saves run one after another, each from the `updated` the previous one
  // returned: two quick changes (two labels) never race into a conflict.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const saveNow = useCallback(
    async (patch: TaskPatch): Promise<boolean> => {
      const cur = taskRef.current;
      if (!cur) return false;
      setSaving(true);
      setError(null);
      try {
        const next = await patchTask(id, patch, cur.updated);
        taskRef.current = next;
        setTask(next);
        onChanged();
        return true;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409 && e.current) {
          setTask(e.current);
          setError("This task was changed somewhere else (another tab or a Claude session). It now shows the saved version; make your change again.");
        } else if (e instanceof ApiError && e.issues.length) {
          setError(e.issues.map((i) => `${i.field}: ${i.message}`).join("; "));
        } else {
          setError((e as Error).message);
        }
        return false;
      } finally {
        setSaving(false);
      }
    },
    [id, onChanged],
  );

  const save = useCallback(
    (patch: TaskPatch): Promise<boolean> => {
      pin();
      const run = queue.current.then(() => saveNow(patch));
      queue.current = run;
      return run;
    },
    [saveNow, pin],
  );

  const saveBody = useCallback(async () => {
    if (!dirty) return;
    const ok = await save({ body });
    if (ok) {
      setDirty(false);
      writeDraft(id, null);
    }
  }, [body, dirty, id, save]);

  /** Back to read mode, after saving notes still being typed. */
  const finishEditing = useCallback(async () => {
    if (dirty) {
      const ok = await save({ body });
      if (!ok) return; // the error shows; stay in the form
      setDirty(false);
      writeDraft(id, null);
    }
    setEditing(false);
  }, [body, dirty, id, save]);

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

  const statusLabel = statuses.find((s) => s.id === task.status)?.label ?? task.status;
  const saveState = (
    <span className="tk-save" data-state={saving ? "saving" : dirty ? "dirty" : "saved"}>
      <Icon name={saving ? "refresh" : dirty ? "warning" : "success"} size={14} />
      {saving ? "Saving" : dirty ? "Unsaved notes" : "Saved"}
    </span>
  );
  const editControl = editing ? (
    <button type="button" className="abtn abtn--primary" disabled={saving} onClick={() => void finishEditing()} title="Back to read mode (saves unsaved notes)">
      Done
    </button>
  ) : (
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
      <input
        ref={titleRef}
        className="tk-title-input"
        defaultValue={task.title}
        title={task.title}
        key={`title:${task.updated}`}
        aria-label="Title"
        onBlur={(e) => {
          const v = e.target.value.trim();
          if (v && v !== task.title) void save({ title: v });
        }}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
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
        {field(
          "Who",
          <div className="tk-seg" role="radiogroup" aria-label="Who does it">
            {(["me", "ai"] as const).map((o) => (
              <button key={o} type="button" role="radio" aria-checked={task.owner === o} data-on={task.owner === o ? "true" : undefined} onClick={() => task.owner !== o && void save({ owner: o })}>
                <Icon name={o === "me" ? "user" : "bot"} />
                {o === "me" ? "Me" : "AI"}
              </button>
            ))}
          </div>,
        )}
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
        {field(
          "Estimate",
          <input
            defaultValue={task.estimate ?? ""}
            key={`est:${task.updated}`}
            placeholder="e.g. 30m, 2h, half-day"
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v !== (task.estimate ?? "")) void save({ estimate: v || null });
            }}
          />,
        )}
        {field(
          "Jira",
          <input
            defaultValue={task.jira ?? ""}
            key={`jira:${task.updated}`}
            placeholder="optional, e.g. ABC-123"
            onBlur={(e) => {
              const v = e.target.value.trim().toUpperCase();
              if (v !== (task.jira ?? "")) void save({ jira: v || null });
            }}
          />,
        )}
        {categoryOfTask(task) === "waiting"
          ? field(
              "Waiting on",
              <input
                defaultValue={task.waiting_on ?? ""}
                key={`wait:${task.updated}`}
                placeholder="who or what"
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v !== (task.waiting_on ?? "")) void save({ waiting_on: v || null });
                }}
              />,
            )
          : null}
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
            <input
              defaultValue={task[k] ?? ""}
              key={`${k}:${task.updated}`}
              placeholder={placeholder}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v !== (task[k] ?? "")) void save({ [k]: v || null });
              }}
            />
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
                onChange={async () => {
                  const next = toggleChecklist(body, i);
                  setBody(next);
                  const ok = await save({ body: next });
                  if (ok) {
                    setDirty(false);
                    writeDraft(id, null);
                  }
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
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            setDirty(e.target.value !== task.body);
            writeDraft(id, e.target.value);
          }}
          onBlur={() => void saveBody()}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
              e.preventDefault();
              void saveBody();
            }
          }}
          rows={14}
          aria-label="Notes"
        />
        <div className="tk-notes-bar">
          <button type="button" className="abtn abtn--primary" disabled={!dirty || saving} onClick={() => void saveBody()}>
            Save notes
          </button>
          {dirty ? (
            <button
              type="button"
              className="abtn"
              onClick={() => {
                setBody(task.body);
                setDirty(false);
                writeDraft(id, null);
              }}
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
        <dd>{task.updated ? shortDateTime(new Date(task.updated), zone) : "unknown"}</dd>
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
