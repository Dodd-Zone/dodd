"use client";

// The mission inspector (frame 0103 M6, owner decision 28): `?mission=<slug>` on the
// register opens the mission beside the list. It shows the checkpoints (roadmap steps
// that name the mission, erratum E12), what the open ones wait on, a preview of
// whether the mission can be completed, its open tasks and what needs you. It only
// reads: no control here changes a mission, a step or a task.
// Styles: app/styles/missions.css. Pinned by scripts/mission-inspector.selftest.ts.

import Link from "next/link";
import type { ReactNode } from "react";
import { Flag } from "@/components/missions/MissionFlag";
import { Icon } from "@/components/ui/Icon";
import { InspectorFacts, InspectorSection, RegisterInspector } from "@/components/register/RegisterInspector";
import { MissionStatus, keyLine } from "@/components/missions/MissionRegister";
import type { MissionCard } from "@/lib/data/missions";
import { EmptyBlock, PartialBlock } from "@/components/ui/StateBlocks";
import { dependencyPath, unresolved, type Checkpoint, type MissionInspect } from "@/lib/mission-checkpoints";

const STATUS: Record<Checkpoint["status"], { glyph: string; word: string }> = {
  done: { glyph: "✓", word: "Done" },
  doing: { glyph: "◐", word: "In progress" },
  waiting: { glyph: "◌", word: "Waiting" },
  blocked: { glyph: "■", word: "Blocked" },
  todo: { glyph: "○", word: "To do" },
};

const word = (c: Checkpoint) => (c.ready ? "Ready" : STATUS[c.status].word);
const streamHref = (c: Checkpoint) => `/roadmaps/${encodeURIComponent(c.roadmap)}#stream-${c.stream.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
const blockerWord = (b: Checkpoint["blockers"][number]) => b.reason ?? (b.resolved ? "closed" : (b.status ?? "open"));

function CheckpointRow({ c }: { c: Checkpoint }) {
  return (
    <li className="mi-cp" data-status={c.ready ? "ready" : c.status}>
      <span className="mi-status" data-status={c.ready ? "ready" : c.status}>
        <span aria-hidden="true">{c.ready ? "○" : STATUS[c.status].glyph}</span> {word(c)}
      </span>
      <span className="mi-cp-body">
        <b>{c.title}</b>
        {c.task || c.due || c.owner === "me" ? (
          <small>
            {c.task ? (
              <Link href={`/tasks?task=${encodeURIComponent(c.task.id)}`}>{c.task.key ?? c.task.id}</Link>
            ) : null}
            {c.task?.status ? ` ${c.task.status}` : ""}
            {c.owner === "me" ? " · yours" : ""}
            {c.due ? ` · due ${c.due}` : ""}
          </small>
        ) : null}
        {c.drift ? <small className="mi-drift"><Icon name="warning" size={12} /> {c.drift}</small> : null}
      </span>
    </li>
  );
}

/** What the inspector shows, apart from the router: the self-test renders these parts to static markup. */
export function inspectorParts(inspect: MissionInspect, closeHref: string): { title: string; meta: string; children: ReactNode; actions?: ReactNode } {
  const { card, checkpoints } = inspect;
  if (!card) {
    return {
      title: "Mission not found",
      meta: inspect.slug,
      children: (
        <EmptyBlock title={`No mission or initiative called ${inspect.slug}`} actions={<Link className="a-link" href={closeHref}>Back to the register</Link>}>
          The address names a mission that is not in <code>content/missions/</code> or <code>content/meta/initiatives/</code>.
        </EmptyBlock>
      ),
    };
  }

  const done = checkpoints.filter((c) => c.status === "done").length;
  const open = unresolved(checkpoints);
  const waiting = dependencyPath(checkpoints);
  const streams = [...new Map(checkpoints.map((c) => [`${c.roadmap}:${c.stream}`, c])).values()];

  return {
    title: card.title,
    meta: `${card.slug} · ${card.status}${card.project ? ` · ${card.project}` : ""}`,
    actions: (
      <>
        <Link className="a-link" href={card.href}>Open the mission document</Link>
        {streams.length === 1 ? <Link className="a-link" href={streamHref(streams[0])}>Open in the roadmap</Link> : null}
        <small className="mi-note">Reading only: nothing here changes the mission.</small>
      </>
    ),
    children: (
      <>
      {inspect.unreadableRoadmaps > 0 ? (
        <PartialBlock title="Some roadmaps could not be read">
          {inspect.unreadableRoadmaps} roadmap{inspect.unreadableRoadmaps === 1 ? "" : "s"} could not be read, so checkpoints from {inspect.unreadableRoadmaps === 1 ? "it" : "them"} may be missing below.
        </PartialBlock>
      ) : null}

      <section className="mi-sec" aria-labelledby="mi-cp-h">
        <h3 id="mi-cp-h">Checkpoints <small>{checkpoints.length ? `${done} of ${checkpoints.length} done` : "none"}</small></h3>
        {checkpoints.length ? (
          streams.map((s) => (
            <div key={`${s.roadmap}:${s.stream}`} className="mi-stream">
              <p className="mi-stream-head">
                <Link href={streamHref(s)}>{s.streamTitle}</Link>
                <small>{s.roadmapTitle}</small>
              </p>
              <ul className="mi-list">
                {checkpoints.filter((c) => c.roadmap === s.roadmap && c.stream === s.stream).map((c) => <CheckpointRow key={c.id} c={c} />)}
              </ul>
            </div>
          ))
        ) : (
          <EmptyBlock title="No checkpoints yet">
            A checkpoint is a step in a roadmap stream whose <code>mission</code> names this one. No roadmap does, so there is nothing to complete or to wait on here.
          </EmptyBlock>
        )}
      </section>

      {waiting.length ? (
        <section className="mi-sec" aria-labelledby="mi-dep-h">
          <h3 id="mi-dep-h">Dependency path <small>{waiting.length} waiting</small></h3>
          <ul className="mi-list">
            {waiting.map((c) => (
              <li key={c.id} className="mi-dep">
                <b>{c.title}</b>
                <ul>
                  {c.blockers.filter((b) => !b.resolved).map((b, i) => (
                    <li key={`${b.ref}-${i}`}>
                      <span aria-hidden="true">↳ </span>waits on <code>{b.ref}</code>{b.title ? ` ${b.title}` : ""} <small>({blockerWord(b)})</small>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mi-sec mi-preview" aria-labelledby="mi-prev-h" data-ready={checkpoints.length > 0 && !open.length ? "" : undefined}>
        <h3 id="mi-prev-h">Completion preview</h3>
        {!checkpoints.length ? (
          <p>Cannot be previewed: the mission has no checkpoints.</p>
        ) : open.length ? (
          <>
            <p><b>Not ready:</b> {open.length} of {checkpoints.length} checkpoints are not done.</p>
            <ul className="mi-unresolved">
              {open.slice(0, 5).map((c) => <li key={c.id}>{c.title} <small>({word(c).toLowerCase()})</small></li>)}
            </ul>
            {open.length > 5 ? <p className="mi-note">and {open.length - 5} more</p> : null}
          </>
        ) : (
          <p><b>Ready:</b> all {checkpoints.length} checkpoints are done. Completing the mission is still your decision.</p>
        )}
      </section>

      <section className="mi-sec" aria-labelledby="mi-task-h">
        <h3 id="mi-task-h">Open tasks <small>{card.tasks.length}</small></h3>
        {card.tasks.length ? (
          <ul className="mi-list">
            {card.tasks.slice(0, 8).map((t) => (
              <li key={t.id} className="mi-task" data-late={t.late || undefined}>
                <Link href={`/tasks?task=${encodeURIComponent(t.id)}`}>{t.title}</Link>
                <small>{t.id} · {t.owner === "ai" ? "agent can take it" : "yours"} · {t.status}{t.due ? ` · due ${t.due}` : ""}</small>
              </li>
            ))}
            {card.tasks.length > 8 ? <li className="mi-note">and {card.tasks.length - 8} more in <Link href="/tasks">Tasks</Link></li> : null}
          </ul>
        ) : (
          <p className="mi-note">No open task names this mission.</p>
        )}
      </section>

      {card.flags.length ? (
        <section className="mi-sec" aria-labelledby="mi-need-h">
          <h3 id="mi-need-h">Needs you</h3>
          <p className="mr-flags">{card.flags.map((f) => <Flag key={f.rank} f={f} />)}</p>
        </section>
      ) : null}
      </>
    ),
  };
}


/** The mission in the R4 inspector (RegisterSplit gives it its form: a pane, a sheet or a page). */
export function MissionInspector({ inspect, closeHref }: { inspect: MissionInspect; closeHref: string }) {
  const { title, meta, children, actions } = inspectorParts(inspect, closeHref);
  const card = inspect.card;
  return (
    <RegisterInspector recordKey={card?.project ?? (card ? "MISSION" : undefined)} tag={card ? <MissionStatus status={card.status} /> : undefined} title={title} meta={meta} actions={actions} closeLabel="Close the mission">
      <div className="mi-body">{children}</div>
    </RegisterInspector>
  );
}

/** An investigation has no checkpoints here: its facts and the way to its workbench. */
export function InvestigationInspector({ card }: { card: MissionCard }) {
  return (
    <RegisterInspector
      recordKey="INVESTIGATION"
      tag={<MissionStatus status={card.status} />}
      title={card.title}
      meta={keyLine(card)}
      actions={<Link className="s-btn" data-variant="open" href={card.href}>Open in workbench</Link>}
      actionNote="Triage, notes and evidence live on the workbench."
    >
      <InspectorFacts items={[{ label: "Project", value: card.project }, { label: "Open tasks", value: String(card.tasks.length) }, { label: "Next step", value: card.next }]} />
      {card.flags.length ? (
        <InspectorSection label="Needs you">
          <p className="mr-flags">{card.flags.map((f) => <Flag key={f.rank} f={f} />)}</p>
        </InspectorSection>
      ) : null}
    </RegisterInspector>
  );
}
