// Lint of a compiled path map against the files a repository tracks. The loader
// (lib/path-map.mjs) refuses a malformed map; this finds a map that is well formed but wrong:
//   - a dead pattern: matches no tracked file, so it can never select anything;
//   - a shadowed pattern: every file it matches is claimed by an earlier pattern (first match
//     wins), so putting a wider rule before a narrower one silently narrows the narrower one;
//   - an unused group: declared, but no rule selects it (only the default would).
// An unknown group is refused by the loader itself (compilePathMap), so it never gets here.
// The place-tier rules are checked for shadowing the same way. Returns a list of problems, empty when the map is sound.

import { matches } from './path-map.mjs';

/** The shadowed (and, for group rules, dead) patterns of one first-match list. */
function lintList(entries, files, label, reportDead) {
  const problems = [];
  const owner = new Map(); // tracked path -> the entry that claims it (first match)
  for (const f of files) owner.set(f, entries.find((e) => matches(e, f)) ?? null);
  entries.forEach((entry, i) => {
    const matched = files.filter((f) => matches(entry, f));
    const where = `${label} ${entry.id}, pattern ${JSON.stringify(entry.glob)}`;
    if (!matched.length) {
      if (reportDead) problems.push(`${where}: matches no tracked file (dead)`);
    } else if (!matched.some((f) => owner.get(f) === entry)) {
      const by = [...new Set(matched.map((f) => owner.get(f)).map((e) => `${e.id} ${JSON.stringify(e.glob)}`))];
      problems.push(`${where}: every file it matches is claimed by an earlier pattern (${by.join(', ')}), so it never applies (shadowed; entry ${i + 1})`);
    }
  });
  return problems;
}

/**
 * @param map a compiled map (compilePathMap/loadPathMap)  @param tracked repo-relative Git paths
 * Tier rules are not reported as dead: they also guard paths that do not exist yet (a lockfile, a .env).
 */
export function lintPathMap(map, tracked) {
  const files = tracked.filter(Boolean);
  const problems = [...lintList(map.entries, files, 'rule', true), ...lintList(map.tierEntries, files, 'tier rule', false)];
  for (const g of map.groups) {
    if (!map.rules.some((r) => r.groups.includes(g))) problems.push(`group "${g}": no rule selects it (unused)`);
  }
  return problems;
}
