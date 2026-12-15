// Session continuity (frame 0111, contract-activity): the last week's agent
// sessions, how each ended as far as the workspace knows (completed,
// interrupted, unknown: never "running"), and a copy-only resume command in the
// session's own harness (erratum E1). Nothing here starts an agent.
//
// Server-safe: the only client piece is the Copy button (CopyResume).

import Link from "next/link";
import { CopyResume } from "@/components/sessions/CopyResume";
import { EmptyBlock, ErrorBlock } from "@/components/ui/StateBlocks";
import { ago } from "@/lib/format/display";
import { CONTINUITY_DAYS, type Continuity } from "@/lib/data/today-continuity";

export function SessionContinuity({ data, unreadable }: { data: Continuity; unreadable: string[] }) {
  const { rows, total } = data;
  return (
    <section className="s-section td-cont" id="td-cont" aria-labelledby="td-cont-h">
      <header className="s-section-head">
        <h2 id="td-cont-h" className="t-label">
          Session continuity
        </h2>
        {total ? (
          <span className="t-meta t-faint">
            {total} in {CONTINUITY_DAYS} days
          </span>
        ) : null}
        <span className="p-spacer" />
        <Link className="a-link t-meta" href="/sessions">
          All sessions
        </Link>
      </header>
      {rows.length ? (
        <ul className="td-cont-list">
          {rows.map((r) => {
            return (
              <li key={r.key} className="td-cont-item" data-state={r.state}>
                <div className="td-cont-top">
                  <span className="td-cont-id">
                    {r.agentLabel} · {r.shortId}
                  </span>
                  <span className="td-cont-state" data-state={r.state}>
                    {r.word}
                  </span>
                </div>
                <Link className="td-cont-title" href={r.href}>
                  {r.title}
                </Link>
                <div className="td-cont-meta">
                  {r.place ? <span>{r.place}</span> : null}
                  {r.mtime ? <span>{ago(r.mtime)}</span> : null}
                  {r.tasks.length ? <span>{r.tasks.join(", ")}</span> : null}
                </div>
                {r.command ? (
                  <div className="td-cont-cmd">
                    <code title={r.command}>{r.command}</code>
                    <CopyResume session={{ sessionId: r.sessionId, cwd: r.cwd, cwdExists: r.resumable }} agentId={r.agent} label="Copy resume command" className="s-btn td-resume" />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : unreadable.length ? (
        <ErrorBlock title="Sessions could not be read" source={unreadable.join(", ")}>
          Their folders are not readable right now. This is not an empty week.
        </ErrorBlock>
      ) : (
        <EmptyBlock title={`No sessions in the last ${CONTINUITY_DAYS} days`}>Claude Code, Codex and Antigravity sessions show here once they have run.</EmptyBlock>
      )}
      {rows.length && unreadable.length ? (
        <p className="td-cont-note" data-tone="warn">
          Could not read: {unreadable.join(", ")}.
        </p>
      ) : null}
    </section>
  );
}
