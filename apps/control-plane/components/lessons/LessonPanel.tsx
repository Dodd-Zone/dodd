"use client";

// The open lesson beside the Lessons list (frame 0059): what it says, how sessions get it, whether it works, where it comes from, and what
// the owner can do with it. What waits for a decision is decided in Review. Opening a lesson writes nothing.

import Link from "next/link";
import { useContext } from "react";
import { CopyButton, Disclosure, InlineAlert, PanelSection, Tag, TextLink, Time } from "@dodd/ui";
import { RecordFooter } from "@/components/page/DraftBar";
import { ListContext } from "@/components/page/record-context";
import type { RecordKind } from "@/components/page/RecordPanel";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { RenderedDocument } from "@/components/ui/RenderedDocument";
import type { LessonRecord, ListedLesson } from "@/lib/pages/lessons";
import { reviewHref } from "@/lib/pages/review-links";
import { counted } from "@/lib/pages/words";
import { canChange, LessonActions } from "./LessonActions";
import { labelOf, RUNG, statusOf } from "./words";

type At = { level: 2 | 3 };

/** What keeps sessions from getting it as it stands in its file, with the way to the decision. */
function Held({ lesson: { id, state, waits, problem, paused, sources } }: { lesson: LessonRecord }) {
  const waiting = state === "waiting" ? "No session gets it before you approve it."
    : waits === "change" ? "A change of this lesson waits for your approval. Sessions get the approved version until then, which is the one shown here."
    : waits ? "This lesson was removed. Sessions get it until you approve that." : null;
  if (!problem && !waiting) return null;
  // Its own file stands first, but not one that is gone: then there is nothing to correct.
  const [, wrong] = /^Its file (has a problem|could be better|can't be read)/.exec(problem ?? "") ?? [];
  const inFile = wrong && sources[0]?.copy?.endsWith(`/lessons/${id}/README.md`);
  // While lessons are paused the whole set is approved at once, in the notice above the list.
  const review = <TextLink as={Link} href={reviewHref("lesson", paused ? [] : [id])} kind="more" label="Review" />;
  return (
    <div className="dodd-panel-section">
      {problem ? <InlineAlert tone="warning" text={inFile ? `${problem.replace(/\.$/, "")}. ${wrong === "can't be read" ? "Check" : "Correct"} the file, the first one under Sources, or ask an agent to.` : problem} /> : null}
      {waiting ? <InlineAlert tone="warning" text={waiting} action={review} /> : null}
    </div>
  );
}

function Text({ lesson: { summary, text }, level }: { lesson: LessonRecord } & At) {
  return (
    <PanelSection title="The lesson" level={level}>
      <p className="lesson-text">{summary}</p>
      {text === null ? null : <RenderedDocument html={text} headingLevel={level === 2 ? 3 : 4} />}
    </PanelSection>
  );
}

/** How sessions get it and what sets it off. The patterns of its file are folded away: they are exact, and nobody has to read them. */
function Delivery({ lesson: { state, rung, delivery, setOff: { words, tools, inputs, folders } }, level }: { lesson: LessonRecord } & At) {
  const patterns = (name: string, of: string[]) => (of.length ? <><dt>{name}</dt>{of.map((p) => <dd key={p}><code>{p}</code></dd>)}</> : null);
  return (
    <PanelSection title={state === "waiting" ? "Delivery once approved" : "Delivery"} level={level}>
      <p className="lesson-text"><Tag label={RUNG[rung]} /> {delivery}</p>
      {words.length || folders.length ? (
        <dl className="dodd-linked">
          {words.length ? <div><dt>Words in a message</dt><dd>{words.map((w) => `“${w}”`).join(", ")}</dd></div> : null}
          {folders.length ? <div><dt>Only in these folders</dt><dd>{folders.join(", ")}</dd></div> : null}
        </dl>
      ) : null}
      {tools.length ? (
        <Disclosure label="Which tool calls" detail={counted(tools.length + inputs.length, "pattern")}>
          <div className="lesson-rules">
            <p className="lesson-text">{inputs.length ? "A call matches when one pattern fits the tool's name and one fits what the call says." : "A call matches when one pattern fits the tool's name."}</p>
            <dl>{patterns("The tool's name", tools)}{patterns("What the call says", inputs)}</dl>
          </div>
        </Disclosure>
      ) : null}
    </PanelSection>
  );
}

function Numbers({ lesson: { deliveries, last, recurrences, cases, verified, category }, level }: { lesson: LessonRecord } & At) {
  const { asOf } = useContext(ListContext);
  const clock = { now: asOf ?? new Date().toISOString(), timeZone: useWorkspaceZone() ?? "UTC" };
  const since = recurrences !== null && recurrences < cases.length ? `, ${recurrences} since it was made stronger` : "";
  return (
    <PanelSection title="Numbers" level={level}>
      <dl className="dodd-linked">
        <div><dt>Deliveries in 14 days</dt><dd>{deliveries ?? "Not known"}</dd></div>
        <div><dt>Last delivered</dt><dd>{last ? <Time value={last} {...clock} format="ago" /> : deliveries === null ? "Not known" : "Never"}</dd></div>
        <div><dt>Last verified</dt><dd>{verified ? <Time value={verified} {...clock} format="ago" /> : "Not known"}</dd></div>
        <div><dt>Category</dt><dd>{labelOf(category)}</dd></div>
        <div><dt>Recurrences</dt><dd>{recurrences === null ? "Not known" : cases.length ? `${cases.length}${since}` : "None"}</dd></div>
      </dl>
      {cases.length ? (
        <ul className="lesson-list" aria-label={counted(cases.length, "recurrence")}>
          {cases.map((c, i) => <li key={i}><TextLink as={Link} href={c.href} label={c.what || "Session log"} />{c.date ? <Time value={c.date} {...clock} format="date" /> : null}</li>)}
        </ul>
      ) : null}
    </PanelSection>
  );
}

function Sources({ lesson: { sources }, level }: { lesson: LessonRecord } & At) {
  return (
    <PanelSection title="Sources" count={sources.length} level={level}>
      <ul className="lesson-list">
        {sources.map(({ label, href, meta, copy }, i) => (
          <li key={i}>
            <span>{href ? <TextLink as={Link} href={href} label={label} {...(/^https?:/.test(href) ? { kind: "external" } : {})} /> : label}{meta ? ` · ${meta}` : ""}</span>
            {copy ? <CopyButton value={copy} label={`Copy ${copy}`} /> : null}
          </li>
        ))}
      </ul>
    </PanelSection>
  );
}

const headerOf = (lesson: ListedLesson) => ({ title: lesson.title, recordKey: lesson.id, status: statusOf(lesson) });

export const LESSON: RecordKind<LessonRecord, ListedLesson> = {
  noun: "lesson",
  param: "lesson",
  from: "/api/lesson",
  all: { href: "/library/lessons", label: "All lessons" },
  of: (row) => row.id,
  known: headerOf,
  header: headerOf,
  sections: (lesson, at) => (
    <>
      <Held lesson={lesson} />
      <Text lesson={lesson} {...at} />
      <Delivery lesson={lesson} {...at} />
      <Numbers lesson={lesson} {...at} />
      {lesson.proposal ? (
        <PanelSection title={`Proposed: ${RUNG[lesson.proposal.next]}`} {...at}><p className="lesson-text">{lesson.proposal.why}</p></PanelSection>
      ) : null}
      {lesson.sources.length ? <Sources lesson={lesson} {...at} /> : null}
      {canChange(lesson) ? <RecordFooter><LessonActions lesson={lesson} /></RecordFooter> : null}
    </>
  ),
};
