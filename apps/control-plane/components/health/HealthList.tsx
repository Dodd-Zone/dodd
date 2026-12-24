"use client";

// Health (Knowledge, frame 0060): what is structurally wrong, in the groups of who fixes it. A row opens its check beside the list.
// Pinned by scripts/health-page.selftest.ts and e2e/specs/36-health.spec.mjs.

import Link from "next/link";
import { useContext, useEffect, useRef, type RefObject } from "react";
import { PanelSection, Row, RowList, TextLink, Time, type StatusName } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { ListContext } from "@/components/page/record-context";
import { useRecordPanel, type RecordKind } from "@/components/page/RecordPanel";
import { usePageRefresh } from "@/components/page/use-page-refresh";
import type { Loading } from "@/components/page/use-page-view";
import { sameDashboard } from "@/components/page/use-refresh";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import type { CheckId, HealthGroup } from "@/lib/health-checks";
import type { HealthPage, HealthProblem, ListedProblem } from "@/lib/pages/health";
import type { RecordView } from "@/lib/pages/record-view";

/** In the order of the page. A check that finds nothing is in none of them. */
const GROUPS: Record<Exclude<HealthGroup, "passing">, string> = { "needs-you": "Needs you", agents: "Agents can fix", info: "For information" };

function statusOf({ count, severity, group }: ListedProblem): { kind: StatusName; label: string } {
  if (count === null) return { kind: "unknown", label: "Could not run" };
  if (severity === "warn") return { kind: "attention", label: group === "needs-you" ? "Attention" : "Warning" };
  return severity === "info" ? { kind: "todo", label: "Info" } : { kind: "healthy", label: "Clean" };
}
const amount = ({ count, incomplete }: ListedProblem) => (count === null ? null : incomplete ? `at least ${count}` : count);

/** The page that shows all of them, where the items are only the ones that waited too long. */
const ALL: Partial<Record<CheckId, { href: string; label: string }>> = { "reports-unread": { href: "/library?type=report&status=unread", label: "All unread reports" } };

/** What could not be read is looked at again with the next read. */
const reread = () => fetch("/api/library/events", { method: "POST" });

const numbers = ({ count, incomplete }: Pick<ListedProblem, "count" | "incomplete">) => `${count} ${incomplete}`;

/**
 * The panel is also read without the list: after Back, which shows the list as it was, and on its own Retry. When it then says something
 * else than its row, the list is read again, and the panel with it. Once for the same difference, so that two that keep differing come to rest.
 */
function useSameAsRow({ id, asOf, ...check }: RecordView<HealthProblem>) {
  const { rows, asOf: listed, changed } = useContext(ListContext);
  const row = (rows as ListedProblem[]).find((r) => r.id === id);
  // A check without a row found nothing.
  const [said, says] = [numbers(row ?? { count: 0, incomplete: false }), numbers(check)];
  const difference = listed && said !== says ? `${id}: ${said}, ${says}` : "";
  const asked = useRef("");
  useEffect(() => {
    if (!difference) asked.current = "";
    if (asked.current === difference) return;
    // After the list the panel is read anyway: that one is waited for.
    const soon = setTimeout(async () => {
      asked.current = difference;
      if (await sameDashboard()) changed?.();
    }, listed! > asOf ? 3000 : 0);
    return () => clearTimeout(soon);
  }, [difference, listed, asOf, changed]);
}

/** What a check found, each at the place where it is read or repaired. */
function Affected(check: RecordView<HealthProblem>) {
  const { id, count, items, more } = check;
  useSameAsRow(check);
  const { asOf } = useContext(ListContext);
  const { now } = usePageRefresh(asOf);
  const timeZone = useWorkspaceZone() ?? "UTC";
  const dated = items.some((item) => item.since);
  const all = ALL[id];
  if (count === null) return <p className="health-text">This check could not run, so what is affected is not known.</p>;
  if (!items.length) return <p className="health-text">Nothing is wrong here.</p>;
  return (
    <>
      <RowList label="Affected" layout={dated ? { cells: [{ width: 88, end: true }] } : {}}>
        {items.map((item, i) => (
          <Row
            key={i} as={Link} href={item.href} title={item.title} note={item.detail ?? undefined}
            meta={dated ? [item.since && <Time key="since" value={item.since} now={now} timeZone={timeZone} format="ago" exact="row" />] : undefined}
          />
        ))}
      </RowList>
      {more ? <p className="health-text">The first {items.length} are shown, {more} more are not.</p> : null}
      {all ? <TextLink as={Link} kind="more" {...all} /> : null}
    </>
  );
}

const PROBLEM: RecordKind<RecordView<HealthProblem>, ListedProblem> = {
  noun: "check",
  param: "problem",
  from: "/api/health/problem",
  all: { href: "/library/health", label: "All checks" },
  words: { missing: (id) => `No check called “${id}”. The address may be wrong, or this version of Dodd doesn't have it.` },
  of: (check) => check.id,
  known: (check) => ({ title: check.title, status: statusOf(check) }),
  header: (check) => ({ title: check.title, status: statusOf(check) }),
  sections: (check, at) => (
    <>
      <PanelSection key="means" {...at} title="What it means"><p className="health-text">{check.meaning}</p></PanelSection>
      <PanelSection key="fixes" {...at} title="Who fixes it"><p className="health-text">{check.fixes}</p></PanelSection>
      <PanelSection key="affected" {...at} title="Affected" count={amount(check)}><Affected {...check} /></PanelSection>
    </>
  ),
};

/** What the part "Knowledge" of the former page held, in its order. These checks stand in several groups now. */
const KNOWLEDGE: readonly CheckId[] = ["lessons", "lessons-unverified", "known-issues", "session-logs", "vault-sources", "loaded-size"];
const OLD_PART = "health-knowledge";

/** The place that /library/health#health-knowledge leads to: the first of those checks that found something. The rows come after the page,
 *  so the browser has looked for it before it was there. */
function OldPart({ led }: { led: RefObject<boolean> }) {
  const place = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!led.current && window.location.hash === `#${OLD_PART}`) place.current!.scrollIntoView({ block: "center" });
    led.current = true;
  }, [led]);
  return <span ref={place} id={OLD_PART} />;
}

/** Without `view` it is the first load. */
export function HealthList({ view }: { view?: Loading<HealthPage> }) {
  const problem = useRecordPanel(PROBLEM);
  const led = useRef(false);
  return (
    <ListPage<HealthPage>
      view={view}
      noun={["check", "checks"]}
      none="Nothing is wrong"
      fields={{}}
      layout={{ cells: [{ width: 96, end: true }], status: 112 }}
      skeleton={{ rows: 8, group: true }}
      groups={{
        of: (check) => check.group,
        order: Object.keys(GROUPS),
        keep: "health",
        head: (id, _, found) => {
          const stopped = found.filter((check) => check.count === null).length;
          return { label: GROUPS[id as keyof typeof GROUPS], count: found.length, level: 2, note: stopped ? `${stopped} could not run` : undefined, warns: true };
        },
      }}
      row={(check, _, { rows }) => (
        <Row
          key={check.id} {...problem.link(check.id)} title={check.title} note={check.incomplete ? "May be incomplete" : undefined}
          meta={[<span key="count">{check.id === KNOWLEDGE.find((id) => rows.some((r) => r.id === id)) ? <OldPart led={led} /> : null}{amount(check) ?? "–"}{check.count === null ? null : <span className="sr-only"> affected</span>}</span>]}
          status={statusOf(check)}
        />
      )}
      events="/api/health/events"
      reread={reread}
      record={problem.record}
      panel={problem.panel}
    />
  );
}
