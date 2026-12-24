"use client";

// What else a task has: its sessions, the files and pages it names, its smaller fields, and the way into the trash.

import Link from "next/link";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, InlineAlert, InlineConfirm, PanelSection, Path, TextLink, Time } from "@dodd/ui";
import { RecordFooter } from "@/components/page/DraftBar";
import { RecordContext, useChange } from "@/components/page/record-context";
import { toast } from "@/components/shell/ToastHost";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import type { RecordView } from "@/lib/pages/record-view";
import type { TaskPath, TaskRecord } from "@/lib/pages/task";
import { named } from "@/lib/pages/words";
import { classifyLink } from "@/lib/task-links";
import { deleteTask, getTaskSessions, restoreFromTrash, type TaskSessionInfo } from "@/lib/tasks-client";

type Props = { record: RecordView<TaskRecord>; level: 2 | 3 };

/** Without a folder its log can't be read; the logs of Antigravity are never read for a title, so nothing is wrong there. */
const nameOf = ({ title, where, agent }: TaskSessionInfo) => title ?? (where ? "Session without a title" : agent === "antigravity" ? "Antigravity session" : "Session with a title that can't be read");

/** The newest first. Their titles come a moment later: reading them takes longer than the task. */
export function TaskSessions({ record: { task }, ...at }: Props) {
  const ids = (task.sessions ?? []).slice(-10).reverse();
  const [found, setFound] = useState<Record<string, TaskSessionInfo> | "loading" | "failed">("loading");
  const wanted = ids.join(" ");
  useEffect(() => {
    let here = true;
    if (wanted) getTaskSessions(task.id).then((r) => { if (here) setFound(r.sessions); }, () => { if (here) setFound("failed"); });
    return () => { here = false; };
  }, [task.id, wanted]);
  if (!ids.length) return null;
  const more = (task.sessions?.length ?? 0) - ids.length;
  return (
    <PanelSection title="Sessions" count={task.sessions!.length} {...at}>
      <ul className="dodd-task-links">
        {ids.map((id) => {
          const info = typeof found === "object" ? found[id] : undefined;
          const short = id.slice(0, 8);
          const lost = typeof found === "object" && !info;
          return (
            <li key={id}>
              {lost ? <span>Its log is not on this computer</span> : <TextLink as={Link} href={`/sessions?id=${encodeURIComponent(id)}`} label={info ? nameOf(info) : `Session ${short}`} />}
              {info || lost ? <code>{info?.where ? `${info.where}:${short}` : short}</code> : null}
            </li>
          );
        })}
      </ul>
      {more > 0 ? <p className="dodd-none">{more} older {more === 1 ? "one is" : "ones are"} in the file of the task.</p> : null}
      {found === "failed" ? <p className="dodd-none">Their titles can&apos;t be read now.</p> : null}
    </PanelSection>
  );
}

export function TaskReferences({ record: { paths, links }, ...at }: Props) {
  return paths.length || links.length ? (
    <PanelSection title="Files and folders" count={paths.length + links.length} {...at}>
      <ul className="dodd-task-links">
        {paths.map(({ path, kind }) => <li key={path}><Path path={path} missing={kind === "missing"} />{kind === "outside" ? <span data-part="outside">Outside the folders Dodd reads</span> : null}</li>)}
        {links.map(({ label, href }) => <li key={`${label} ${href}`}>{href ? <TextLink as={href.startsWith("/") ? Link : undefined} href={href} label={label} /> : <span>{label}</span>}</li>)}
      </ul>
    </PanelSection>
  ) : null;
}

/** A path can be copied, an address opened. */
function Place({ value }: { value: string }) {
  const link = classifyLink(value);
  return link.kind === "path" ? <Path path={value} /> : link.kind === "url" ? <TextLink href={link.href} label={link.label} /> : value;
}

export function TaskDetails({ record: { task, chips, asOf }, ...at }: Props) {
  const timeZone = useWorkspaceZone() ?? "UTC";
  const time = (value: string | undefined, format: "ago" | "date") => (value ? <Time value={value} now={asOf} timeZone={timeZone} format={format} /> : null);
  const facts: [string, ReactNode][] = [
    ["Waiting on", task.waiting_on], ["Labels", task.labels?.join(", ")], ["Planned for", time(task.scheduled, "date")], ["Estimate", task.estimate], ["Jira", task.jira],
    ["Repository", task.repo && <Place value={task.repo} />], ["Branch", task.branch && <code>{task.branch}</code>],
    ["State", chips.filter((c) => c.label.trim() !== task.branch?.trim()).map((c) => c.title ?? c.label).join(" · ")],
    ["Worktree", task.worktree && <Place value={task.worktree} />], ["Pull request", task.pr && <Place value={task.pr} />], ["Agent", task.worker && [task.worker.harness, task.worker.session?.slice(0, 8)].filter(Boolean).join(" · ")], ["From", task.source],
    ["Created", time(task.created, "date")], ["Changed", task.broken ? null : time(task.updated, "ago")], ["Closed", time(task.done_at, "date")], ["File", <Path key="file" path={`content/${task.path}`} />],
  ];
  return (
    <PanelSection title="Details" {...at}>
      <dl className="dodd-linked">{facts.map(([what, value]) => (value ? <div key={what}><dt>{what}</dt><dd>{value}</dd></div> : null))}</dl>
    </PanelSection>
  );
}

/** Delete, in the footer: into the trash, and out of it again from the toast. */
export function TaskDelete({ task }: { task: TaskRecord["task"] }) {
  const { change, busy, error } = useChange();
  const record = useContext(RecordContext);
  const { trashed = false, current = false } = record ?? {};
  /** The task is still the open one. An answer that comes later closes no other. */
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const undo = (): Promise<boolean> => change(async () => {
    await restoreFromTrash("task", task.id);
    toast(`“${task.title}” is back`);
  }, `“${task.title}” is still in the trash`, undefined, () => void undo());
  const remove = () => change(async () => {
    await deleteTask(task.id);
    toast(`“${task.title}” is in the trash`, { action: { label: "Undo", onSelect: () => void undo() } });
    if (here.current) record?.leave();
  }, `“${task.title}” was not deleted`);
  return (
    <RecordFooter>
      <div className="dodd-task-delete">
        {error && !busy ? <InlineAlert tone="error" text={`Could not delete the task: ${error}`} /> : null}
        {current && !trashed ? (
          <InlineConfirm
            question={`Move ${named(task.title)} to trash? You can restore it in Task settings.`} confirmLabel="Move to trash" tone="destructive" busy={busy} busyLabel="Moving to trash…"
            trigger={<Button variant="quiet" icon="trash">Delete</Button>} onConfirm={() => void remove()}
          />
        ) : null}
      </div>
    </RecordFooter>
  );
}
