// "Waiting for a release" on System > Versions and updates: for the core and each pack,
// what its release branch (stage, else the default branch) has that the newest
// release lacks, as the last release check found it (release-check.json,
// modules/updates/jobs/release-check). Pure (no fs, no git) so the selftest
// drives it with fixtures.
//
// Informational only: it never adds to the attention badge, Needs you or a
// version dot. Those say what this install needs; work merged on stage is the
// maintainer's to release (docs/shipping.md, "Releasing").

import type { InstallStatus, ReleaseCheckRepo } from "@/lib/data/install";
import type { FoldRow } from "./version-history";

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function rowFor(r: ReleaseCheckRepo, checkedAt: string): FoldRow {
  const label = r.kind === "core" || r.name === "dodd-core" ? "Dodd core" : r.name;
  const checked = { label: "Checked", at: checkedAt };
  const u = r.unreleased;
  if (!u) {
    return {
      key: r.name,
      title: `${label}: release branch not read`,
      state: { kind: "unknown", label: "Not known" },
      fields: [{ label: "Error", value: r.unreleasedError || "The release check recorded no branch" }, checked],
    };
  }
  const since = u.base ? `since v${u.base}` : "with no release yet";
  const lines = u.changes.map((c) => (c.pr != null ? `#${c.pr} ${c.title}` : `${c.sha.slice(0, 7)} ${c.title}`));
  const more = u.count > u.changes.length ? [`and ${u.count - u.changes.length} more`] : [];
  const allPrs = u.changes.length > 0 && u.changes.every((c) => c.pr != null) && !more.length;
  const what = plural(u.count, allPrs ? "merged PR" : "change");
  const finish = u.prepared ? `merge the release PR into main, then release.mjs ${u.prepared} --finish` : "";
  return {
    key: r.name,
    title: u.prepared ? `${label}: release ${u.prepared} prepared on ${u.branch}` : u.count ? `${label}: ${what} on ${u.branch} ${since}` : `${label}: nothing waiting on ${u.branch}`,
    state: u.prepared ? { kind: "waiting", label: "Prepared" } : u.count ? { kind: "waiting", label: "Waiting" } : { kind: "done", label: "Released" },
    fields: [
      { label: "Branch", value: u.branch },
      { label: "Since", value: u.base ? `v${u.base}` : "no release yet" },
      { label: "Changes", list: [...lines, ...more] },
      { label: "Prepared", value: u.prepared ? `${u.prepared}: ${finish}` : null },
      { label: "Branch tip", value: u.tip, copy: true },
      { label: "Compare", value: u.url ?? null, copy: true },
      checked,
    ],
  };
}

/** One row per repo the last release check read a release branch for, core first.
 *  Empty before the first check, and for a check an older core wrote. */
export function unreleasedRows(check: InstallStatus["lastCheck"]): FoldRow[] {
  if (!check) return [];
  return check.repos.filter((r) => r.unreleased !== undefined || r.unreleasedError != null).map((r) => rowFor(r, check.checkedAt));
}

/** What stands there when it has no rows. */
export function unreleasedEmptyText(check: InstallStatus["lastCheck"]): string {
  return check
    ? "The last release check did not look at the release branches, because an older core ran it. Check for releases does."
    : "Not checked yet. Check for releases also looks at the release branch of the core and of each pack.";
}
