"use client";

// One item of the Review page in full (frame 0037, phone 0040): what is asked, what it rests on, the files, and the Decision bar. What can be
// decided and what it does is the item's own (lib/review-decision.ts); this only draws it, and says what became of it.
// A decision belongs to the item and to the revision that are on the page. Reading an item writes nothing.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useContext, useEffect, useRef, useState } from "react";
import {
  CodeBlock, Combobox, CopyButton, DecisionBar, Field, InlineAlert, LinkButton, NOTHING_TYPED, PanelSection, Path, RiskMark, TabList, TabPanel, Tag, TextLink, timeWords,
  type Decision, type DecisionTyped, type RecordHeaderProps, type StatusName,
} from "@dodd/ui";
import { RecordFooter } from "@/components/page/DraftBar";
import { ListContext, RecordContext } from "@/components/page/record-context";
import type { RecordKind } from "@/components/page/RecordPanel";
import { useKeptText } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import type { OpenedItem, ReviewRow } from "@/lib/pages/review";
import { historyHref, itemHref } from "@/lib/pages/review-links";
import { counted } from "@/lib/pages/words";
import { barOf, lookUp, NOT_POSTED, readPosting, requestOf, sendDecision, unshown, type Outcome, type Posting } from "@/lib/review-decision";
import { ADVICE, COUNTED, KIND_NAMES, READ_FIRST, type ReviewGroup, type ReviewQueueItem } from "@/lib/review-queue";
import type { ReviewRole } from "@/lib/review-state";
import { cutAtAddresses } from "@/lib/safe-href";
import { afterSending, useTyped } from "@/lib/typed-text";
import { AtLeast, DecisionsContext } from "./decisions";
import { decidedHeader } from "./ReviewHistory";
import { Asked, Compare, Facts, Files, Panes, Part, Revision, Since, Texts, useClock, Words } from "./parts";

const ROLE: Record<ReviewRole, StatusName> = { info: "todo", active: "running", warn: "attention", danger: "blocked", ok: "done", muted: "off" };
/** What the store says about an item, where that is more than that it waits. */
export const statusOf = ({ state }: ReviewQueueItem) => (state.word === "Waiting" ? undefined : { kind: ROLE[state.role], label: state.word });

const headerOf = (item: ReviewQueueItem): RecordHeaderProps => ({
  title: item.title, recordKey: item.project ?? undefined, status: statusOf(item),
  facts: [
    <Tag key="kind" kind="kind" label={KIND_NAMES[item.kind][0]} />,
    item.askedBy ? <Asked key="by" kind={item.kind} by={item.askedBy} /> : null,
    item.waitingSince ? <Since key="since" value={item.waitingSince} format="waited" /> : null,
    item.risk ? <RiskMark key="risk" risk={item.risk} /> : null,
  ],
});

export const REVIEW_ITEM: RecordKind<OpenedItem, ReviewRow> = {
  noun: "item",
  idIsNoName: true,
  param: "item",
  parts: ["pane", "file"],
  words: {
    missing: "Nothing waits under this address. It never did, or nothing records what became of it. Close it to see what waits.",
    gone: "This item doesn't wait any more, and nothing records a decision about it. What you see is from before.",
  },
  from: "/api/review/record",
  all: { href: "/review", label: "What waits" },
  page: itemHref,
  of: (row) => row.id,
  known: (row) => (row.item ? headerOf(row.item) : { title: row.action.title }),
  header: ({ item, files, past }) => (item ? { ...headerOf(item), tabs: files.length ? <Panes files={files}><TabList label="Parts of this item" /></Panes> : undefined } : past ? decidedHeader(past) : { title: "Already decided" }),
  barYields: ({ item }) => Boolean(item && READ_FIRST.has(item.kind)),
  sections: (opened, at) => (opened.item ? <Item key={opened.item.id} opened={opened} item={opened.item} {...at} /> : <Decided at={opened.decided?.at ?? opened.past?.decidedAt ?? null} />),
};

/** Something is typed: a field that was filled and emptied again holds nothing. */
const holdsText = ({ note, texts }: DecisionTyped) => Boolean(note.trim() || Object.values(texts).some((t) => t.trim()));
/** Without the fields that are empty again, so that a form in which nothing is left isn't kept. */
const withoutEmpty = (typed: DecisionTyped): DecisionTyped => ({ ...typed, texts: Object.fromEntries(Object.entries(typed.texts).filter(([, t]) => t !== "")) });

/** What is typed for an item, kept by its id: nothing asks before somebody leaves, and it stands there again, also after the page was loaded anew. */
const useTypedFor = (id: string) => useTyped(`review:${id}`, NOTHING_TYPED);
/** An item that is decided needs no words any more, whoever decided it. */
function useNothingTyped(id: string, over: boolean) {
  const [, setTyped] = useTypedFor(id);
  useEffect(() => { if (over) setTyped(NOTHING_TYPED); }, [over, setTyped]);
}

function Decided({ at }: { at: string | null }) {
  const { id } = useContext(RecordContext)!;
  useNothingTyped(id, true);
  const { queue } = useContext(DecisionsContext)!;
  return (
    <div className="dodd-panel-section">
      <p className="rq-line">{at ? <>It was decided <Since value={at} format="ago" />.</> : "It was decided. When isn't recorded."}</p>
      <p className="rq-line rq-ways">
        {queue ? <TextLink as={Link} href={queue} label="What waits" /> : null}
        <TextLink as={Link} href={historyHref(id)} label="Open in History" />
      </p>
    </div>
  );
}

function Item({ opened, item, level }: { opened: OpenedItem; item: ReviewQueueItem; level: 2 | 3 }) {
  const [kept, setPosting] = useState<{ shown: string; text: Posting } | null>(null);
  // The text belongs to the revision it was made from.
  const posting = kept?.shown === opened.shown ? kept.text : null;
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!posting) return;
    top.current?.scrollIntoView({ block: "start" });
    top.current?.focus({ preventScroll: true });
  }, [posting]);
  const { files } = opened;
  const summary = (
    <>
      {posting ? <div ref={top} tabIndex={-1} className="dodd-focus" data-part="posting"><ToPost posting={posting} level={level} /></div> : null}
      <Summary opened={opened} item={item} level={level} />
    </>
  );
  return (
    <>
      {files.length ? (
        <Panes files={files}>
          <TabPanel tab="summary">{summary}</TabPanel>
          <TabPanel tab="compare"><Compare files={files} after="Proposed" /></TabPanel>
        </Panes>
      ) : summary}
      {item.actions.length ? <RecordFooter><Bar opened={opened} item={item} posting={posting} onPosting={(text) => setPosting(text && { shown: opened.shown, text })} /></RecordFooter> : null}
    </>
  );
}

function ToPost({ posting: { repo, title, body, findings, lines, earlier }, level }: { posting: Posting; level: 2 | 3 }) {
  return (
    <PanelSection title={`What would be posted in ${repo}`} level={level}>
      {earlier ? <InlineAlert tone="warning" text={earlier.words} action={<TextLink kind="external" href={earlier.issues} label="Look at the issues" />} /> : null}
      {findings ? <InlineAlert tone="warning" text={`The leak scan found ${counted(findings, "place")} in this text that should not be public`} sources={lines.map((line) => ({ name: line, reason: "" }))} /> : <p className="rq-line">The leak scan found nothing in it. Anybody can read it once it is posted.</p>}
      <CodeBlock name="Title" code={title} />
      <CodeBlock name="Text" code={body} numbers={false} />
    </PanelSection>
  );
}

function Summary({ opened: { text, evidence: { references, sessions, said }, facts, texts, changes, remark, revision, files }, item, level }: { opened: OpenedItem; item: ReviewQueueItem; level: 2 | 3 }) {
  const { changesAsked, suggested } = item;
  const clock = useClock();
  const advised = suggested && (item.actions.find((a) => a.id === suggested.action)?.label ?? ADVICE[suggested.action]);
  return (
    <>
      {item.decidable ? null : <div className="dodd-panel-section"><InlineAlert tone="warning" text={item.effect} /></div>}
      {changesAsked ? <div className="dodd-panel-section"><InlineAlert tone="info" text={`You asked for changes ${timeWords({ value: changesAsked.at, ...clock, format: "ago" })?.text ?? ""}: “${changesAsked.note}”`} /></div> : null}
      {text !== null ? <Words kind={item.kind} text={text} asked="What is asked" level={level} /> : null}
      {remark ? <div className="dodd-panel-section"><p className="rq-line rq-by">{remark}</p></div> : null}
      <Facts facts={facts} />
      <Texts texts={texts} level={level} />
      {changes.length ? (
        <PanelSection title="What changes" count={changes.length} level={level}>
          <dl className="rq-facts">{changes.map((c) => <div key={c.label}><dt>{c.label}</dt><dd><del>{c.before || "none"}</del> <ins>{c.after || "none"}</ins></dd></div>)}</dl>
        </PanelSection>
      ) : null}
      <Files files={files} words={["new", "goes away", "changes"]} level={level} />
      {suggested && advised ? (
        <PanelSection title="Suggested by the monthly review" level={level}>
          <p className="rq-line">{`${advised}${suggested.target ? `: ${suggested.target.title}` : ""}`}</p>
          {suggested.note ? <p className="rq-line">{suggested.note}</p> : null}
          {suggested.edits?.length ? <dl className="rq-facts">{suggested.edits.map((e) => <div key={e.label}><dt>{e.label}</dt><dd>{e.value}</dd></div>)}</dl> : null}
        </PanelSection>
      ) : null}
      {references.length + sessions.length + said.length ? (
        <PanelSection title="Evidence" count={references.length + sessions.length + said.length} level={level}>
          {references.length ? <Part name="Files" level={level}>{references.map((r) => <li key={r.path} className="rq-file">{r.href ? <TextLink as={Link} href={r.href} label={r.path} className="rq-way" /> : <Path path={r.path} copy={false} />}<CopyButton value={r.path} label={`Copy path: ${r.path}`} words="Copy path" /></li>)}</Part> : null}
          {sessions.length ? <Part name="Sessions" level={level}>{sessions.map((s) => <li key={s.ref}>{s.href ? <TextLink as={Link} href={s.href} label={s.label} className="rq-way" /> : s.label}</li>)}</Part> : null}
          {said.length ? <Part name="What was said" level={level}>{said.map((s, i) => <li key={`${i} ${s}`} dir="auto">{cutAtAddresses(s).map((part, at, all) => (at % 2 ? <TextLink key={at} kind="external" href={part} label={part} className={all.join("").trim() === part ? "rq-way" : undefined} /> : part))}</li>)}</Part> : null}
        </PanelSection>
      ) : null}
      <Revision revision={revision} />
    </>
  );
}

function Bar({ opened, item, posting, onPosting }: { opened: OpenedItem; item: ReviewQueueItem; posting: Posting | null; onPosting: (text: Posting | null) => void }) {
  const { id, current, read } = useContext(RecordContext)!;
  const { found = [], rows, asOf, changed } = useContext(ListContext);
  const decisions = useContext(DecisionsContext)!;
  const atLeast = useContext(AtLeast);
  const router = useRouter();
  const clock = useClock();
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useTypedFor(id);
  // The words of the confirmation have stood long enough.
  const [announced, setAnnounced] = useState(false);
  const target = opened.targets.find((t) => t.id === picked) ?? null;
  const bar = barOf(item, opened.files, { target, posting });
  const when = (at: string | null) => (at ? `Already decided ${timeWords({ value: at, ...clock, now: new Date(), format: "ago" })?.text ?? ""}`.trim() : "Already decided");
  const sent = decisions.of(id);
  // Decided elsewhere while it was open, or before the answer to what was sent here could come.
  const shown = opened.decided && !(sent && (sent.state === "applied" || sent.state === "already" || sent.state === "busy")) ? { state: "already" as const, message: `${when(opened.decided.at)}. Nothing was written again` } : sent;

  useNothingTyped(id, Boolean(opened.decided));
  useKeptText(holdsText(typed));

  // The order at the moment of the decision: the row is gone from the list by the time the next one opens.
  const order = useRef<string[]>([]);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      if (decisions.now(id)?.state !== "busy") decisions.set(id, null);
    };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when this item goes

  // After one that can only be closed comes the next of these, and else the next that waits.
  const mine: ReviewGroup = item.leftover ? "leftover" : "waiting";
  const besides = (all: readonly unknown[], groups: readonly ReviewGroup[]) => (all as ReviewRow[]).filter((r) => groups.includes(r.group) && r.id !== id && !decisions.isDecided(r.id, asOf));
  // A round of questions has a page of its own and can't be answered here: going on passes it, and with nothing else left the bar leads to it.
  const inPanel = (groups: readonly ReviewGroup[]) => besides(found, groups).filter((r) => !r.item?.page).map((r) => r.id);
  const same = inPanel([mine]), left = same.length ? same : inPanel(["waiting"]);
  const paged = left.length ? undefined : besides(found, ["waiting"]).find((r) => r.item?.page)?.item?.page;
  const next = () => decisions.go(order.current.slice(order.current.indexOf(id) + 1).find((r) => left.includes(r)) ?? left[0] ?? null);
  // By itself it goes on only after a press here, and not past something that somebody has to read. With nothing left the last words stay;
  // an item that waits further, because only changes were asked for, is offered again once that is read.
  const waitsOn = Boolean(sent?.read) && current && !opened.decided;
  useEffect(() => {
    if (!announced) return;
    // The bar has the focus after a decision. Whoever has gone on to another place stays there: "Next" is there for them. The page itself is no
    // such place: a browser that gives a pressed button no focus leaves it there.
    const at = document.activeElement, elsewhere = at && at !== document.body && !at.closest(".rq-bar");
    if (left.length) {
      if (!elsewhere) next();
    } else if (waitsOn) {
      setAnnounced(false);
      decisions.set(id, null);
    }
  }, [announced, waitsOn, left.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps -- when one of these comes true, once

  const end = async (outcome: Outcome) => {
    const { title } = item;
    const message = outcome.state === "already" ? `${when(outcome.at)}. Nothing was written again` : outcome.state === "uncertain" ? undefined : outcome.message;
    if (outcome.state === "applied") {
      setTyped(afterSending(typed, NOTHING_TYPED));
      decisions.decided(id, asOf);
      if (outcome.link) toast(`“${title}” is posted`, { action: { label: "Open", onSelect: () => window.open(outcome.link, "_blank", "noopener") } });
    }
    if (here.current) decisions.set(id, { state: outcome.state, message, heed: outcome.state === "already" || (outcome.state === "applied" && outcome.heed), still: outcome.state === "failed" && outcome.still, details: outcome.state === "failed" ? outcome.details : undefined });
    else {
      // Somebody has moved on: it is said, and changes nothing in the item that is open now.
      decisions.set(id, null);
      const failed = outcome.state === "failed" || outcome.state === "uncertain" || (outcome.state === "applied" && outcome.heed);
      toast(`“${title}”: ${message ?? "no answer came, so it is not known whether it was decided"}`, failed ? { tone: "error" } : outcome.state === "already" ? { action: { label: "Open in History", onSelect: () => router.push(historyHref(id)) } } : {});
    }
    changed?.();
    await read();
    const now = decisions.now(id);
    if (here.current && now && now.state === outcome.state) decisions.set(id, { ...now, read: true });
  };
  const onDecide = async (decision: Decision) => {
    if (decision.choice === NOT_POSTED) return onPosting(null);
    const action = item.actions.find((a) => a.id === decision.choice), choice = bar.choices.find((c) => c.id === decision.choice);
    if (!action || !choice || decision.revision !== opened.shown || decisions.now(id)?.state === "busy") return;
    if ("href" in action.call) {
      window.open(action.call.href, "_blank", "noopener");
      return;
    }
    setAnnounced(false);
    order.current = (found as ReviewRow[]).filter((r) => r.group === mine).map((r) => r.id);
    if (action.preview && !posting) {
      decisions.set(id, { state: "busy", message: "Reading the exact text…" });
      const text = await readPosting(action.preview);
      if ("state" in text) return end(text);
      decisions.set(id, null);
      if (here.current) onPosting(text);
      return;
    }
    const call = requestOf(action, decision, { target, posting });
    decisions.set(id, { state: "busy" });
    const outcome = await sendDecision(action, call, choice.effect);
    // What came of a text that was sent can stand beside it only when it is read again.
    if (posting && outcome.state !== "applied" && here.current) onPosting(null);
    await end(outcome);
  };

  const applied = shown?.state === "applied" || shown?.state === "already";
  const others = applied ? besides(rows, [mine, ...COUNTED]).length : 0;
  const onward = decisions.queue ? <LinkButton as={Link} href={decisions.queue} label="What waits" /> : paged ? <LinkButton as={Link} href={paged} label="Next: a round of questions" /> : null;
  // What is on the page from before can't be decided on: the server would refuse it, or it is not known.
  const choices = current || opened.decided ? bar.choices : bar.choices.map((c) => ({ ...c, blocked: "What you see is from before" }));
  return (
    <div className="rq-bar">
      <DecisionBar
        {...bar} choices={choices} record={id} revision={opened.shown} state={shown?.state ?? "open"} message={shown?.message} details={sent?.details} onDecide={onDecide} typed={typed} onTyped={(now) => setTyped(withoutEmpty(now))}
        revisionNote={sent?.still ? sent.message?.replace(/\.$/, "") : undefined}
        onReview={() => {
          if (sent?.still) decisions.set(id, null);
          // On a phone the panel is the page, and what scrolls is around it.
          for (let box = document.querySelector(".dodd-panel"); box; box = box.parentElement) if (box.scrollTop > 0) return box.scrollTo({ top: 0 });
        }}
        onCheck={() => void (async () => { decisions.set(id, { state: "busy", message: "Looking up what became of it…" }); await end(await lookUp(id)); })()}
        after={{ nextLabel: same.length && item.leftover ? `Next · ${same.length} left to close` : undefined, waiting: left.length || (others || atLeast || !opened.decided ? undefined : 0), onNext: next, action: shown?.state === "already" ? <><LinkButton as={Link} href={historyHref(id)} label="Open in History" />{onward}</> : onward, onAnnounced: sent && !sent.heed ? () => setAnnounced(true) : undefined }}
      >
        {bar.picks ? (
          <Field label="Merge into" help={target ? undefined : "Choose what to merge it into. The button “Merge” then appears."}>
            <Combobox
              placeholder="Search" value={picked} onValueChange={setPicked}
              options={[...opened.targets].sort((a, b) => Number(b.id === item.suggested?.target?.id) - Number(a.id === item.suggested?.target?.id)).map((t) => ({ value: t.id, label: t.title, hint: t.id === item.suggested?.target?.id ? "suggested" : undefined }))}
            />
          </Field>
        ) : null}
      </DecisionBar>
    </div>
  );
}
