"use client";

// One task, read only: what TaskDetail shows until you press Edit. The notes are
// rendered as markdown (SafeMarkdown: React elements, never HTML), and every
// link is something you can use: a URL (a PR, a Jira issue) opens in a new tab
// with a short label, a path on this machine shows its last two segments and
// copies the whole path on click, a [[wiki-link]] stays a wiki-link.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { categoryOfTask } from "@dodd/tasks/derive";
import { useWorkspaceToday } from "@/components/shell/WorkspaceClock";
import type { ProjectChoice, Task, TaskPriorityDef, TaskStatusDef } from "@/lib/tasks-client";
import { classifyLink, shortPath } from "@/lib/task-links";
import { SafeMarkdown } from "@/components/ui/SafeMarkdown";
import { Icon } from "@/components/ui/Icon";
import { DueBadge, PriorityBadge } from "@/components/ui/Badges";
import type { DashboardTaskChip } from "@dodd/core-lib/dashboard-table";
import { TaskChips } from "@/components/tasks/TaskChips";

/** Copy text: the Clipboard API, else the old execCommand route (an embedded
 *  browser may deny clipboard-write). Resolves whether it worked. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

/** A link from a task, as an element. `onCopy` gets the path and whether the copy worked. */
export function TaskLinkView({ value, label, onCopy }: { value: string; label?: string; onCopy: (path: string, ok: boolean) => void }) {
  const l = classifyLink(value);
  if (l.kind === "url") {
    return (
      <a className="tk-link" href={l.href} target="_blank" rel="noopener noreferrer" title={l.href}>
        <Icon name="link" size={13} />
        {label ?? l.label}
      </a>
    );
  }
  if (l.kind === "path") {
    return (
      <button
        type="button"
        className="tk-link tk-link-path"
        title={`${l.path} (click to copy)`}
        aria-label={`Copy path ${l.path}`}
        onClick={() => {
          void copyText(l.path).then((ok) => onCopy(l.path, ok));
        }}
      >
        <Icon name="folder" size={13} />
        {label ?? l.label}
      </button>
    );
  }
  if (l.kind === "wiki") return <span className="tx-wiki">{label ?? l.label}</span>;
  return <span title={label ? value : undefined}>{label ?? l.text}</span>;
}

export function TaskRead({
  task,
  body,
  statuses,
  priorities,
  projects,
  chips,
}: {
  task: Task;
  /** The notes as shown (a saved draft wins over the file, as in edit mode). */
  body: string;
  statuses: TaskStatusDef[];
  priorities: TaskPriorityDef[];
  projects: ProjectChoice[];
  /** Chips installed packages add (task detail shows them under Work). */
  chips?: DashboardTaskChip[];
}) {
  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const copied = (path: string, ok: boolean) => {
    // When the browser refuses the copy, show the whole path so it can be selected.
    setToast(ok ? { text: `Copied ${shortPath(path)}`, ok } : { text: `Could not copy; the path is ${path}`, ok });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), ok ? 1600 : 6000);
  };
  const today = useWorkspaceToday();
  const status = statuses.find((s) => s.id === task.status);
  const priority = task.priority ? priorities.find((p) => p.id === task.priority)?.label ?? task.priority : null;
  const project = task.project ? projects.find((p) => p.value === task.project) : undefined;

  const fact = (label: string, value: ReactNode) => (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
  const work = [task.repo, task.branch, task.worktree, task.pr, task.worker].some(Boolean) || Boolean(chips?.length);
  // A package's chip that names the branch (a worktree's) is the Branch row itself, with its state: the branch is shown once.
  const branch = task.branch?.trim();
  const branchChip = branch ? chips?.find((c) => c.label.trim() === branch) : undefined;
  const stateChips = branchChip ? chips?.filter((c) => c !== branchChip) : chips;

  return (
    <div className="tk-read">

      <dl className="tk-facts tk-read-facts">
        {fact("Status", <span className="tk-pill" data-status={task.status} data-cat={categoryOfTask(task)}>{status?.label ?? task.status}</span>)}
        {fact("Who", task.owner === "ai" ? "AI" : "Me")}
        {priority ? fact("Priority", <PriorityBadge id={task.priority} rank={priorities.findIndex((p) => p.id === task.priority)} tone={priorities.find((p) => p.id === task.priority)?.tone} label={priority} />) : null}
        {task.project ? fact("Project", project?.name && project.name !== task.project ? `${project.name} (${task.project})` : task.project) : null}
        {task.due ? fact("Due", <span className="tk-date">{task.due} <DueBadge due={categoryOfTask(task) !== "closed" ? task.due : undefined} today={today} /></span>) : null}
        {task.scheduled ? fact("Do it on", task.scheduled) : null}
        {task.labels?.length ? fact("Labels", task.labels.join(", ")) : null}
        {task.estimate ? fact("Estimate", task.estimate) : null}
        {task.jira ? fact("Jira", task.jira) : null}
        {categoryOfTask(task) === "waiting" && task.waiting_on ? fact("Waiting on", task.waiting_on) : null}
      </dl>

      {work ? (
        <section className="tk-read-section" aria-label="Work">
          <div className="tk-field-label">Work</div>
          <dl className="tk-facts">
            {task.repo ? fact("Repo", <TaskLinkView value={task.repo} onCopy={copied} />) : null}
            {task.branch ? fact("Branch", branchChip ? <TaskChips chips={[branchChip]} /> : <code>{task.branch}</code>) : null}
            {stateChips?.length ? fact("State", <TaskChips chips={stateChips} />) : null}
            {task.worktree ? fact("Worktree", <TaskLinkView value={task.worktree} onCopy={copied} />) : null}
            {task.pr ? fact("PR", <TaskLinkView value={task.pr} onCopy={copied} />) : null}
            {task.worker
              ? fact(
                  "Worker",
                  <>
                    {task.worker.harness ? <span>{task.worker.harness}</span> : null}
                    {task.worker.harness && task.worker.session ? " " : null}
                    {task.worker.session ? <a href={`/sessions?id=${encodeURIComponent(task.worker.session)}`}>{task.worker.session.slice(0, 8)}</a> : null}
                  </>,
                )
              : null}
          </dl>
        </section>
      ) : null}

      {task.links?.length || task.refs?.length ? (
        <section className="tk-read-section" aria-label="Links">
          <div className="tk-field-label">Links</div>
          <ul className="tk-read-links">
            {(task.links ?? []).map((l) => (
              <li key={`l:${l}`}><TaskLinkView value={l} onCopy={copied} /></li>
            ))}
            {(task.refs ?? []).map((r) => (
              <li key={`r:${r}`}><TaskLinkView value={r} onCopy={copied} /></li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="tk-read-section" aria-label="Notes">
        <div className="tk-field-label">Notes</div>
        {body.trim() ? (
          <SafeMarkdown
            text={body}
            collapse={false}
            links={{
              path: (path, label, key) => <TaskLinkView key={key} value={path} label={label} onCopy={copied} />,
            }}
          />
        ) : (
          <p className="tk-dim">No notes.</p>
        )}
      </section>

      {/* Frame 0153: checking each step against evidence needs the checklist engine, which is not in this release (Q87). */}
      {/^\s*[-*] \[[ xX]\]/m.test(body) ? <p className="tk-engine">Step verification · arrives with the checklist engine</p> : null}

      <div className="tk-toast" role="status" aria-live="polite">
        {toast ? (
          <span data-ok={toast.ok ? "true" : "false"}>
            <Icon name={toast.ok ? "success" : "warning"} size={14} />
            {toast.text}
          </span>
        ) : null}
      </div>
    </div>
  );
}
