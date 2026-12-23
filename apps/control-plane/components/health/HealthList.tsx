"use client";

// Health (Knowledge, frame 0060): what is structurally wrong, in the groups of who fixes it. A row opens its check beside the list.
// Pinned by scripts/health-page.selftest.ts and e2e/specs/36-health.spec.mjs.

import Link from "next/link";
import { useContext } from "react";
import { PanelSection, Row, RowList, TextLink, Time, type StatusName } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { ListContext } from "@/components/page/record-context";
import { useRecordPanel, type RecordKind } from "@/components/page/RecordPanel";
import { usePageRefresh } from "@/components/page/use-page-refresh";
import type { Loading } from "@/components/page/use-page-view";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import type { CheckId, HealthGroup } from "@/lib/health-checks";
import type { HealthPage, HealthProblem, ListedProblem } from "@/lib/pages/health";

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

/** What a check found, each at the place where it is read or repaired. */
function Affected({ id, count, items, more }: HealthProblem) {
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

const PROBLEM: RecordKind<HealthProblem, ListedProblem> = {
  noun: "check",
  param: "problem",
  from: "/api/health/problem",
  all: { href: "/library/health", label: "All checks" },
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

/** Without `view` it is the first load. */
export function HealthList({ view }: { view?: Loading<HealthPage> }) {
  const problem = useRecordPanel(PROBLEM);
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
        head: (id, checks) => {
          const stopped = checks.filter((check) => check.count === null).length;
          return { label: GROUPS[id as keyof typeof GROUPS], count: checks.length - stopped || undefined, level: 2, note: stopped ? `${stopped} could not run` : undefined, warns: true };
        },
      }}
      row={(check) => (
        <Row
          key={check.id} {...problem.link(check.id)} title={check.title} note={check.incomplete ? "May be incomplete" : undefined}
          meta={[<span key="count">{amount(check) ?? "–"}{check.count === null ? null : <span className="sr-only"> affected</span>}</span>]}
          status={statusOf(check)}
        />
      )}
      reread={reread}
      record={problem.record}
      panel={problem.panel}
    />
  );
}
