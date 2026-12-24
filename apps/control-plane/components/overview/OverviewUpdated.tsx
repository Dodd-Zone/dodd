import type { HTMLAttributes } from "react";
import { Button } from "@dodd/ui";
import { UpdatedLine, isLate } from "@/components/page/UpdatedLine";

/**
 * How old Overview is, for the line beside its title: "Updated 1 min ago", as components/page/PageUpdated.tsx says it on other pages, or
 * how long there was no good read, with Retry. Overview reads itself again, so this only shows. `watch`: the page's focus helper, as for
 * the rows: when a good read takes Retry away, the focus goes on to the page.
 */
export function OverviewUpdated({ asOf, now, timeZone, retrying, onRetry, watch }: {
  asOf: string; now: number; timeZone: string; retrying: boolean; onRetry: () => void; watch: HTMLAttributes<HTMLElement>;
}) {
  const line = <UpdatedLine asOf={asOf} now={now} timeZone={timeZone} />;
  if (!isLate(asOf, now)) return line;
  return (
    <span className="dodd-overview-late" {...watch}>
      {line}
      <Button variant="quiet" busy={retrying} busyLabel="Retrying…" onClick={onRetry}>Retry</Button>
    </span>
  );
}
