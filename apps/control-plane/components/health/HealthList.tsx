"use client";

// Health (Knowledge, frame 0060): what is structurally wrong, in the groups of who fixes it. A row opens its check beside the list.
// Pinned by scripts/health-page.selftest.ts and e2e/specs/36-health.spec.mjs.

import Link from "next/link";
import { useContext, useEffect, useRef } from "react";
import { PanelSection, Row, RowList, Tag, TextLink, Time, type StatusName } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { ListContext } from "@/components/page/record-context";
import { useRecordPanel, type RecordKind } from "@/components/page/RecordPanel";
import { usePageRefresh } from "@/components/page/use-page-refresh";
import type { Loading } from "@/components/page/use-page-view";
import { sameDashboard } from "@/components/page/use-refresh";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { placeOfKnowledge, type CheckId, type HealthGroup } from "@/lib/health-checks";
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
  const dated = items.some((item) => item.since), typed = items.some((item) => item.type);
  const all = ALL[id];
  if (count === null) return <p className="health-text">This check could not run, so what is affected is not known.</p>;
  if (!items.length) return <p className="health-text">Nothing is wrong here.</p>;
  return (
    <>
      <RowList label="Affected" layout={dated ? { cells: [...(typed ? [80] : []), { width: 88, end: true as const }] } : {}}>
        {items.map((item, i) => (
          <Row
            key={i} as={Link} href={item.href} title={item.title} note={item.detail ?? undefined}
            meta={[
              ...(typed ? [item.type ? <Tag key="type" label={item.type} kind="kind" /> : null] : []),
              ...(dated ? [item.since ? <Time key="since" value={item.since} now={now} timeZone={timeZone} format="ago" exact="row" /> : null] : []),
            ]}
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

const withoutHash = (address: string) => address.split("#")[0];

/** /library/health#health-knowledge, the address of the former page's part "Knowledge", leads to a row: with the first reading after the
 *  address was entered, and when it is entered in the open page. Back to this page leads to where somebody was. The row has no such id: the browser would go there again whenever a closed panel leads back to the address. */
let arrived = false;
function ToKnowledge() {
  useEffect(() => {
    let frame = 0;
    const go = () => {
      const { hash, search } = window.location;
      if (hash !== "#health-knowledge") return;
      const place = document.querySelector("[data-place='knowledge']");
      const group = place?.closest("details");
      if (group && !group.open) group.querySelector("summary")?.click();
      frame = requestAnimationFrame(() => {
        arrived = true;
        place?.scrollIntoView({ block: "center" });
        // Tab goes on from here. An open check has the focus itself.
        if (!new URLSearchParams(search).has("problem")) place?.closest(".dodd-row")?.querySelector("a")?.focus({ preventScroll: true });
      });
    };
    const entered = (e: HashChangeEvent) => { if (withoutHash(e.oldURL) === withoutHash(e.newURL)) go(); };
    if (!arrived) go();
    window.addEventListener("hashchange", entered);
    return () => {
      window.removeEventListener("hashchange", entered);
      cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}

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
        head: (id, _, found) => {
          const stopped = found.filter((check) => check.count === null).length;
          return { label: GROUPS[id as keyof typeof GROUPS], count: found.length, level: 2, note: stopped ? `${stopped} could not run` : undefined, warns: true };
        },
      }}
      row={(check, _, { rows }) => (
        <Row
          key={check.id} {...problem.link(check.id)} title={check.title} note={check.incomplete ? "May be incomplete" : undefined}
          meta={[<span key="count" data-place={check.id === placeOfKnowledge(rows) ? "knowledge" : undefined}>{amount(check) ?? "–"}{check.count === null ? null : <span className="health-word"> affected</span>}</span>]}
          status={statusOf(check)}
        />
      )}
      notes={() => <ToKnowledge />}
      events="/api/health/events"
      reread={reread}
      record={problem.record}
      panel={problem.panel}
    />
  );
}
