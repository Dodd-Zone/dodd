"use client";

// The facts at the foot of the panel: file, dates, recorded sessions, source.

import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { CopyResume } from "@/components/sessions/CopyResume";
import { sessionAgent } from "@/lib/session-agents";
import { shortDateTime } from "@/lib/format/fixed-date";
import type { Task, TaskSessionInfo } from "@/lib/tasks-client";

export function TaskFacts({ task, resumable }: { task: Task; resumable: Record<string, TaskSessionInfo> }) {
  const zone = useWorkspaceZone();
  return (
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
  );
}
