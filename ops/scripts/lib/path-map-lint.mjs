// Lint of a compiled path map against the files a repository tracks. The loader
// (lib/path-map.mjs) refuses a malformed map; this finds a map that is well formed but wrong:
//   - a dead pattern: matches no tracked file, so it can never select anything;
//   - a shadowed pattern: every file it matches is claimed by an earlier pattern (first match
//     wins), so putting a wider rule before a narrower one silently narrows the narrower one;
//   - an unused group: declared, but no rule selects it (only the default would).
// An unknown group is refused by the loader itself (compilePathMap), so it never gets here.
// Returns a list of problems, empty when the map is sound.
import { entryFor } from './path-map.mjs';

/** @param map a compiled map (compilePathMap/loadPathMap)  @param tracked repo-relative Git paths */
export function lintPathMap(map, tracked) {
  const problems = [];
  const files = tracked.filter(Boolean);
  const owner = new Map(); // tracked path -> the entry that claims it (first match)
  for (const f of files) owner.set(f, entryFor(map, f));
  map.entries.forEach((entry, i) => {
    const matched = files.filter((f) => entry.re.test(f));
    const where = `rule ${entry.id}, pattern ${JSON.stringify(entry.glob)}`;
    if (!matched.length) {
      problems.push(`${where}: matches no tracked file (dead)`);
    } else if (!matched.some((f) => owner.get(f) === entry)) {
      const by = [...new Set(matched.map((f) => owner.get(f)).map((e) => `${e.id} ${JSON.stringify(e.glob)}`))];
      problems.push(`${where}: every file it matches is claimed by an earlier pattern (${by.join(', ')}), so it never applies (shadowed; entry ${i + 1})`);
    }
  });
  for (const g of map.groups) {
    if (!map.rules.some((r) => r.groups.includes(g))) problems.push(`group "${g}": no rule selects it (unused)`);
  }
  return problems;
}
