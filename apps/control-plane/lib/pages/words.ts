// Words that more than one page's lines and alerts need. Pure; pinned by scripts/projects-list.selftest.ts.

/** The first names of what is meant: "OLD, MISC and 2 more". */
export function firstNames(names: readonly string[], most = 3): string {
  const more = names.length - most;
  return more > 0 ? `${names.slice(0, most).join(", ")} and ${more} more` : names.join(", ");
}

/** "1 task", "2 tasks". */
export const counted = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** The id in the address of a record's own page. Next hands it over as it stands there: "%20" for a space. */
export function idOf(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part; // not an encoding: the record is then missing under this name
  }
}
