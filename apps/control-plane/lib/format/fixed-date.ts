// Dates and times in fixed English words, not the browser's locale.
//
// A client component is rendered once on the server and again in the browser.
// toLocaleDateString gives "September 24, 2026" on one and "24 September 2026"
// on the other, which React reports as a hydration mismatch and answers by
// throwing the server's HTML away. These read the local date parts directly, so
// both sides print the same text.

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");

/** "Monday". */
export const weekdayName = (d: Date) => DAYS[d.getDay()];

/** "24 September 2026". */
export const longDate = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

/** "24 Sep 2026, 14:05". */
export const shortDateTime = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
