"use client";

// The open lesson beside the Lessons list (a sheet at 1240px and below, a full page with Back on a phone): what it says, how sessions
// get it, how often its problem came back, where it comes from, and what the owner can do with it. Opening it writes nothing.

import Link from "next/link";
import type { ReactNode } from "react";
import { InlineAlert } from "@dodd/ui";
import { SourcePath } from "@/components/library/SourcePath";
import { OldPanel } from "@/components/page/OldPanel";
import { LessonActions } from "./LessonActions";
import { RUNG, STATE } from "./words";
import type { ListedLesson } from "@/lib/pages/lessons";
import { reviewHref } from "@/lib/pages/review-links";
import { counted } from "@/lib/pages/words";

const Fact = ({ name, children }: { name: string; children: ReactNode }) => <div><dt>{name}</dt><dd>{children}</dd></div>;

const Lines = ({ name, children }: { name: string; children: ReactNode }) => <div><p className="ib-label">{name}</p><ul className="ll-evidence">{children}</ul></div>;

/** `lesson`: what the list has under this id now; nothing where there is no such lesson, or where it can't be read. `paused`: the whole set is approved at once. */
export function LessonPanel({ id, lesson: l, paused, unreadable, onClose }: { id: string; lesson?: ListedLesson; paused: boolean; unreadable: boolean; onClose: () => void }) {
  if (!l) {
    return (
      <OldPanel title="Lesson" meta={id} open onClose={onClose} closeLabel="Back">
        <p role="status" className="ib-missing">{unreadable ? "This lesson can't be read. See the message above the list." : "There is no lesson with this name."}</p>
      </OldPanel>
    );
  }
  const review = l.state === "waiting" || l.waits;
  // Both presses write into the file, so they are there only where that works. A change that waits stays waiting when it is verified.
  const canChange = l.writable && l.state !== "waiting" && l.state !== "inactive";
  return (
    <OldPanel
      title={l.title} meta={`${l.id} · ${STATE[l.state].label}`} open onClose={onClose} closeLabel="Back"
      actions={review || canChange ? (
        <div className="ib-actions">
          <div className="ib-buttons">
            {review ? <Link className="c-btn c-btn--open c-btn--lg" href={paused ? "/review/lessons" : reviewHref("lesson", [l.id])}>Review</Link> : null}
            {canChange ? <LessonActions id={l.id} {...(l.proposal?.auto && !l.waits ? { escalateTo: l.proposal.next, escalateLabel: RUNG[l.proposal.next] } : {})} /> : null}
          </div>
        </div>
      ) : undefined}
    >
      <div className="ib-process">
        {l.problem ? <InlineAlert tone="warning" text={l.problem} /> : null}
        {l.waits ? <InlineAlert tone="warning" text={l.waits === "change" ? "A change of this lesson waits for your approval. Sessions get the approved version until then." : "This lesson was removed. Sessions get it until you approve that."} /> : null}
        <p className="ib-text">{l.summary}</p>
        <dl className="ib-facts">
          <Fact name="Delivery">{RUNG[l.rung]}</Fact>
          <Fact name="In 14 days">{l.deliveries === null ? "Not known" : counted(l.deliveries, "delivery", "deliveries")}</Fact>
          <Fact name="Category">{l.category}</Fact>
          {l.verified ? <Fact name="Last verified">{l.verified}</Fact> : null}
        </dl>
        <p className="ib-effect">{l.state === "waiting" ? "No session gets it before you approve it." : l.delivery}</p>
        {l.cases.length ? (
          <Lines name={`${counted(l.cases.length, "recurrence")}${l.recurrences !== null && l.recurrences < l.cases.length ? `, ${l.recurrences} since it was made stronger` : ""}`}>
            {l.cases.map((c, i) => <li key={i}><Link className="s-link" href={c.href}>{c.what || "Session log"}</Link>{c.date ? ` · ${c.date}` : ""}</li>)}
          </Lines>
        ) : null}
        {l.proposal ? <p className="ib-effect">Proposed: {RUNG[l.proposal.next]}, because it {l.proposal.reason}.</p> : null}
        <Lines name="Sources">{[l.file, ...l.sources].map((s, i) => <li key={i}><SourcePath {...s} /></li>)}</Lines>
      </div>
    </OldPanel>
  );
}
