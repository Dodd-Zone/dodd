// The calendar day on this machine's clock. Cutting the first ten characters off
// `toISOString()` gives the UTC day, which is a day off for part of each day east
// or west of UTC. Plain ESM without dependencies: @dodd/lessons loads it with no
// build step.

/** `d` as YYYY-MM-DD in local time. */
export function localDate(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
