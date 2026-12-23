const pad = (n: number) => String(n).padStart(2, '0');
/** "09:05". */
export const clock = (hour: number, minute: number): string => `${pad(hour)}:${pad(minute)}`;

/** The time of a typed text as "14:30", or `null`. Reads "14:30", "14.30", "1430", "9", "9:05" and "2:30 pm". */
export function parseTime(text: string): string | null {
  const found = /^(\d{1,2})(?:[:. ]?(\d{2}))?(?: ?([ap])\.?m\.?)?$/.exec(text.trim().toLowerCase());
  if (!found) return null;
  let hour = Number(found[1]);
  const minute = Number(found[2] ?? 0);
  if (found[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (found[3] === 'p' ? 12 : 0);
  }
  return hour < 24 && minute < 60 ? clock(hour, minute) : null;
}
