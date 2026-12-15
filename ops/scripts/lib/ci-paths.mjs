// Which self-test groups a pull request needs, from the paths it changes
// (owner decision Q39). Each heavy step in .github/workflows/ci.yml is gated on
// one group, `if: contains(env.CI_GROUPS, '<group>')`; the `changes` job prints
// the groups with ops/scripts/ci-select.mjs. Pushes (stage, main, train/**) and
// manual runs select every group, so a train and stage always run the full suite.
//
// Fail-safe: a path no rule matches selects every group. The first matching rule
// wins, so put a narrower glob before a wider one. `*` matches within one path
// segment, `**` across segments. A rule must name every group whose commands
// load a file it matches: ci-select.selftest.mjs follows each gated command's
// imports and fails when one lands on a rule without that command's group.
// It cannot see a path built at run time (path.join) or a folder a self-test
// scans: name those here by hand, with a pinned check in the selftest.
// A PR is classified with its base's copy of this map (ci.yml, `changes`), so a
// PR cannot narrow its own run by editing it.

/**
 * The groups, in the order ci-select.mjs prints them. ci.yml matches them by
 * substring (`contains(env.CI_GROUPS, '<group>')`), so no name may contain another.
 */
export const CI_GROUPS = ['packages', 'hooks', 'scripts', 'dashboard'];

export const PATH_MAP = [
  // Docs: no self-test reads them (the old docs-only rule).
  { glob: 'docs/**', groups: [] },
  { glob: 'changelog/**', groups: [] },
  { glob: 'CHANGELOG.md', groups: [] },
  { glob: 'README.md', groups: [] },
  // Script and MCP self-tests load control-plane code too (ci-parallel-selftests,
  // stop-running, next-project, services/mcp).
  { glob: 'apps/control-plane/**', groups: ['packages', 'scripts', 'dashboard'] },
  // The sync scripts install the plugin; @dodd/lessons spawns its hooks, and
  // state-layout (packages) and frontmatter-safety (dashboard) scan plugins/.
  { glob: 'plugins/**', groups: CI_GROUPS },
  // Hooks (leak-rules), packages (content-index) and the dashboard import ops/.
  { glob: 'ops/**', groups: CI_GROUPS },
  // frontmatter-safety (dashboard) scans migrations/ too.
  { glob: 'migrations/**', groups: ['scripts', 'dashboard'] },
  // core-lib and the services are imported by every group.
  { glob: 'packages/**', groups: CI_GROUPS },
  { glob: 'services/**', groups: CI_GROUPS },
];

/** A glob as an anchored regular expression. */
export function globRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      re += '.*';
      i++;
    } else if (c === '*') re += '[^/]*';
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

const RULES = PATH_MAP.map((r) => ({ ...r, re: globRegex(r.glob) }));

/** The first rule matching <file>, or null. */
export function ruleFor(file) {
  return RULES.find((r) => r.re.test(file)) ?? null;
}

/**
 * The groups <files> need: { groups, unmapped }. An unmapped file selects every
 * group; an empty list (a docs-only change) selects none.
 */
export function selectGroups(files) {
  const picked = new Set();
  const unmapped = [];
  for (const f of files.map((x) => String(x).trim().replace(/\\/g, '/')).filter(Boolean)) {
    const rule = ruleFor(f);
    if (!rule) unmapped.push(f);
    else for (const g of rule.groups) picked.add(g);
  }
  const groups = unmapped.length ? [...CI_GROUPS] : CI_GROUPS.filter((g) => picked.has(g));
  return { groups, unmapped };
}
