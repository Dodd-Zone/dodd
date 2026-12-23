import { SourceTable } from "@/components/inbound/tables";
import { SourceDetail } from "@/components/inbound/SourceDetail";
import type { SourceTab } from "@/components/inbound/sources";
import type { InboundRow } from "@/lib/data/inbound";
import type { FreshnessLine } from "@/lib/format/freshness";

/** A health source shown under the job table (declared with page: pulse). */
export interface PulseHealthSource {
  tab: SourceTab;
  rows: InboundRow[];
  freshness: FreshnessLine | null;
  error: string | null;
  /** The provider's own message behind `error`, folded under it. */
  detail?: string | null;
}

/** Module sources as sections: a heading, how fresh the data is, and the
 *  source's table. System > Jobs and the pack pages draw them. A pack page
 *  passes its address's `?tab=&filter=` (what the filter links carry): the
 *  filter applies to the source named by `tab`, or to every source without one. */
export function HealthSources({ health, query = {} }: { health: PulseHealthSource[]; query?: { tab?: string; filter?: string } }) {
  const filterOf = (id: string) => (query.filter && (!query.tab || query.tab === id) ? query.filter : "");
  return (
    <>
      {health.map((h) => (
        <section key={h.tab.id} className="pulse-health-source" aria-label={h.tab.label}>
          <div className="pulse-health-head">
            <h2 className="grp">{h.tab.label}</h2>
            {h.freshness && <span className={h.freshness.tone === "muted" ? "pulse-dim" : h.freshness.tone === "danger" ? "pulse-late" : "pulse-warn"}>{h.freshness.text}</span>}
          </div>
          {/* A failed read says so, with the provider's detail, above whatever rows it still returned. */}
          {h.error ? <><p className="pulse-dim">{h.error}</p><SourceDetail detail={h.detail} /></> : null}
          {h.error && !h.rows.length ? null : <SourceTable rows={h.rows} tab={h.tab} filter={filterOf(h.tab.id)} />}
        </section>
      ))}
    </>
  );
}
