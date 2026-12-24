import { Freshness, Status, elapsed } from "@dodd/ui";
import { counted } from "@/lib/pages/words";

/** Without a good read for this long the page says so. */
const LATE_MINUTES = 5;

const minutesOld = (asOf: string, now: number) => Math.max(0, Math.floor((now - Date.parse(asOf)) / 60_000));

export const isLate = (asOf: string, now: number) => minutesOld(asOf, now) >= LATE_MINUTES;

/**
 * How old a page is, for the line beside its title: "Updated 1 min ago", or "Not updated for 6 min" without a good read. The same words
 * on every page that reads itself again.
 */
export function UpdatedLine({ asOf, now, timeZone }: { asOf: string; now: number; timeZone: string }) {
  if (!isLate(asOf, now)) return <Freshness updatedAt={asOf} now={now} timeZone={timeZone} exact={false} />;
  const age = minutesOld(asOf, now);
  return <Status kind="attention" label={`Not updated for ${age < 1440 ? elapsed(asOf, now) : counted(Math.floor(age / 1440), "day")}`} />;
}
