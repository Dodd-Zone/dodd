import type { HTMLAttributes } from "react";
import { Button, Freshness, Status, elapsed } from "@dodd/ui";
import { counted } from "@/lib/pages/words";

/** Without a good read for this long the page says so. */
const LATE_MINUTES = 5;

/**
 * How old Overview is, for the line beside its title: "Updated 1 min ago", as components/page/PageUpdated.tsx says it on other pages, or
 * how long there was no good read, with Retry. Overview reads itself again, so this only shows. `watch`: the page's focus helper, as for
 * the rows: when a good read takes Retry away, the focus goes on to the page.
 */
export function OverviewUpdated({ asOf, now, timeZone, retrying, onRetry, watch }: {
  asOf: string; now: number; timeZone: string; retrying: boolean; onRetry: () => void; watch: HTMLAttributes<HTMLElement>;
}) {
  const age = Math.max(0, Math.floor((now - Date.parse(asOf)) / 60_000));
  if (age < LATE_MINUTES) return <Freshness updatedAt={asOf} now={now} timeZone={timeZone} exact={false} />;
  return (
    <span className="dodd-overview-late" {...watch}>
      <Status kind="attention" label={`Not updated for ${age < 1440 ? elapsed(asOf, now) : counted(Math.floor(age / 1440), "day")}`} />
      <Button variant="quiet" busy={retrying} busyLabel="Retrying…" onClick={onRetry}>Retry</Button>
    </span>
  );
}
