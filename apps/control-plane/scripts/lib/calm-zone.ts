/** A zone where no day begins for hours, and where the date is still that of UTC (as in e2e/run.mjs). A test that writes "today" into its
 *  workspace sets TZ to it: the page asks for today anew at each read, so in a run across midnight what is due today was overdue.
 *  A still clock would do that too, but then nothing that the pages keep for some seconds gets old. */
export function calmZone(hour = new Date().getUTCHours()): string {
  return hour >= 20 ? "Etc/GMT+6" : hour < 4 ? "Etc/GMT-6" : "UTC"; // Etc/GMT+6 is six hours behind UTC
}
