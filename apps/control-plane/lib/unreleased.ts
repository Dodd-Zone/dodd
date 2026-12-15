// "Waiting for a release" on Dodd status (/status): for the core and each pack,
// what its release branch (stage, else the default branch) has that the newest
// release lacks, as the last release check found it (release-check.json,
// modules/updates/jobs/release-check). Pure (no fs, no git) so the selftest
// drives it with fixtures.
//
// Informational only: it never adds to the attention badge, Needs you or a
// version dot. Those say what this install needs; work merged on stage is the
// maintainer's to release (docs/shipping.md, "Releasing").

import type { InstallStatus, ReleaseCheckRepo } from "@/lib/data/install";
import type { UpdRow } from "@/components/library/UpdatesSection";

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const time = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

function rowFor(r: ReleaseCheckRepo, checkedAt: string): UpdRow {
  const label = r.kind === "core" || r.name === "dodd-core" ? "Dodd core" : r.name;
  const checked = { label: "Checked", value: time(checkedAt) };
  const u = r.unreleased;
  if (!u) {
    return {
      key: r.name,
      title: `${label}: release branch not read`,
      meta: r.unreleasedError || "the release check recorded no branch",
      fields: [{ label: "Error", value: r.unreleasedError }, checked],
    };
  }
  const since = u.base ? `since v${u.base}` : "with no release yet";
  const lines = u.changes.map((c) => (c.pr != null ? `#${c.pr} ${c.title}` : `${c.sha.slice(0, 7)} ${c.title}`));
  const more = u.count > u.changes.length ? [`and ${u.count - u.changes.length} more`] : [];
  const allPrs = u.changes.length > 0 && u.changes.every((c) => c.pr != null) && !more.length;
  const what = plural(u.count, allPrs ? "merged PR" : "change");
  const finish = u.prepared ? `merge the release PR into main, then release.mjs ${u.prepared} --finish` : "";
  let title: string;
  let meta: string;
  if (u.prepared) {
    title = `${label}: release ${u.prepared} prepared on ${u.branch}`;
    meta = [u.count ? `${what} ${since}` : null, finish].filter(Boolean).join(" · ");
  } else if (u.count) {
    title = `${label}: ${what} on ${u.branch} ${since}`;
    meta = [...lines, ...more].join(" · ");
  } else {
    title = `${label}: nothing waiting on ${u.branch}`;
    meta = u.base ? `${u.branch} has nothing v${u.base} lacks` : `${u.branch} has no commits`;
  }
  return {
    key: r.name,
    title,
    meta,
    tone: u.prepared || u.count ? "accent" : "ok",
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
export function unreleasedRows(check: InstallStatus["lastCheck"]): UpdRow[] {
  if (!check) return [];
  return check.repos.filter((r) => r.unreleased !== undefined || r.unreleasedError != null).map((r) => rowFor(r, check.checkedAt));
}

/** The tile's text when it has no rows. */
export function unreleasedEmptyText(check: InstallStatus["lastCheck"]): string {
  return check
    ? "The last release check did not look at the release branches (an older core ran it): Check for releases, under Updates, does."
    : "Releases not checked yet: Check for releases, under Updates, also looks at each repo's stage branch.";
}
