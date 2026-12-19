// Which self-test groups a pull request needs, from the paths it changes
// (owner decision Q39). Each heavy step in .github/workflows/ci.yml is gated on
// one group, `if: contains(env.CI_GROUPS, '<group>')`; the `changes` job prints
// the groups with ops/scripts/ci-select.mjs. Pushes (stage, main, train/**) and
// manual runs select every group, so a train and stage always run the full suite.
//
// The map itself is data: .github/path-map.json, read by lib/path-map.mjs. This
// file is the CI-group view of it and keeps the names ci-select.mjs, ci-local.mjs and
// the self-tests import.
//
// Fail-safe: a path no rule matches selects every group, and so does a self-protected
// path (lib/path-map.mjs), whatever the map says. The first matching rule
// wins, so put a narrower glob before a wider one. `*` matches within one path
// segment, `**` across segments. A rule must name every group whose commands
// load a file it matches: ci-select.selftest.mjs follows each gated command's
// imports and fails when one lands on a rule without that command's group.
// It cannot see a path built at run time (path.join) or a folder a self-test
// scans: name those in the map by hand, with a pinned check in the selftest.
// A PR is classified with its base's copy of the map and this adapter (ci.yml,
// `changes`), so a PR cannot narrow its own run by editing the map.
import { entryFor, groupsFor, loadPathMap } from './path-map.mjs';

export { globRegex } from './path-map.mjs';

const MAP = loadPathMap();

/**
 * The groups, in the order ci-select.mjs prints them. ci.yml matches them by
 * substring (`contains(env.CI_GROUPS, '<group>')`), so no name may contain another.
 */
export const CI_GROUPS = [...MAP.groups];

/** The first map entry ({ id, glob, groups, tier }) matching <file>, or null. */
export function ruleFor(file) {
  return entryFor(MAP, file);
}

/**
 * The groups raw, repo-relative Git paths need: { groups, unmapped, protectedPaths, typeChanged }.
 * An unmapped file or a self-protected one (the map, its loader, the selector, ci.yml:
 * lib/path-map.mjs SELF_PROTECTED) or a symlink, submodule or mode change (`typeChanged`) selects every
 * group; an empty list selects none.
 */
export function selectGroups(files, typeChanged = []) {
  return groupsFor(MAP, files, typeChanged);
}
