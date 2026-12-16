// Dates and times in fixed English words, not the browser's locale.
//
// A client component is rendered once on the server and again in the browser.
// toLocaleDateString gives "September 24, 2026" on one and "24 September 2026"
// on the other, which React reports as a hydration mismatch and answers by
// throwing the server's HTML away. These read the local date parts directly, so
// both sides print the same text.

import { stampInZone } from "@/lib/zone-time";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");

/** "Monday". */
export const weekdayName = (d: Date) => DAYS[d.getDay()];

/** "24 September 2026". */
export const longDate = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

/** "24 Sep 2026, 14:05". With a time zone (the workspace's, useWorkspaceZone), the server and a browser in
 *  another zone print the same time too; without one, the zone the code runs in. */
export function shortDateTime(d: Date, timeZone?: string): string {
  if (timeZone === undefined) return `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const s = stampInZone(d, timeZone); // "2026-09-24 14:05"
  return s ? `${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1].slice(0, 3)} ${s.slice(0, 4)}, ${s.slice(11)}` : "";
}
