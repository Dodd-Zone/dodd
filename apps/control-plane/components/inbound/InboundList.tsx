"use client";

// The Inbound list (frame 0045): what the installed sources report, one group for each, with how it was read. A row opens the record
// beside the list. Pinned by scripts/inbound-page.selftest.ts and e2e/specs/12-inbound.spec.mjs.

import { useRouter } from "next/navigation";
import { InlineAlert, Row, Tag, Time } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { useRecordPanel } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import type { InboundPage, ListedRecord } from "@/lib/pages/inbound";
import { pick, search, type ListFields } from "@/lib/pages/list-spec";
import { markOf, RECORD } from "./InboundRecordPanel";

const fieldsOf = (view: InboundPage | undefined): ListFields<ListedRecord> => ({
  q: search("Search inbound", (r) => [r.title, r.key, r.sourceLabel, r.project]),
  source: pick("Source", Object.fromEntries((view?.sources ?? []).map((s) => [s.id, s.label])), (r) => r.source),
  status: pick("Status", { active: "Active", returned: "Returned", archived: "Archived" }, (r) => (r.state === "archived" ? "archived" : r.state === "returned" ? ["active", "returned"] : "active"), "active"),
  // The sources' own filters, where one has any.
  ...(view && Object.keys(view.filters).length ? { filter: pick<ListedRecord>("Filter", view.filters, (r) => r.filters) } : {}),
});

export function InboundList({ view }: { view?: Loading<InboundPage> }) {
  const router = useRouter();
  const { record, link, panel } = useRecordPanel(RECORD);
  return (
    <ListPage<InboundPage>
      view={view}
      noun={["record", "records"]}
      none="Nothing arrived"
      fields={fieldsOf}
      layout={{ cells: [80, { width: 88, end: true }], status: 128 }}
      record={record}
      groups={(page) => {
        const sources = new Map(page.sources.map((s) => [s.id, s]));
        return {
          of: (r) => r.source,
          order: page.sources.map((s) => s.id),
          keep: "inbound",
          head: (id, _, found) => ({ label: sources.get(id)?.label ?? id, count: found.length, level: 2, note: sources.get(id)?.note, warns: sources.get(id)?.warns }),
          top: (id) => {
            const source = sources.get(id);
            return source?.warning ? <InlineAlert tone="partial" text={`${source.label}: ${source.note ?? "not up to date"}`} sources={[source.warning]} onRetry={() => router.refresh()} /> : null;
          },
        };
      }}
      notes={(page) => (page.sources.length || page.error ? null : <p className="dodd-none">No Inbound sources are installed. A module adds one by declaring it under contributes.inbound in its dodd.module.yaml.</p>)}
      // A source that wasn't read may have more: the number is then a least number.
      toolbar={(_, __, page) => (page?.partial.length || page?.sources.some((s) => s.incomplete) ? { atLeast: true } : {})}
      row={(r, clock) => (
        <Row
          key={r.id} {...link(r.id)} title={r.title} tags={<Tag label={r.sourceLabel} kind="source" />}
          meta={[
            r.project ? <Tag key="project" label={r.project} /> : null,
            r.time ? <Time key="time" value={r.time} {...clock} format="relative" exact="row" /> : null,
          ]}
          status={markOf(r)}
        />
      )}
      panel={panel}
    />
  );
}
