# Versions and updates `/system?tab=versions`

The core and every pack in one list, with what an update needs from you above it. It has a count while a release of the core or a
pack is waiting. It replaced Dodd status (`/status`) and Packs (`/packs`); those addresses, `/packs/<pack>` and
`/library/health?tab=install` lead here with their query. Opening it only reads files of this PC.
- **A row** is the core or a pack, by the name that it gives itself (`label` in its `dodd.pack.yaml`, else its id; the address always has
  the id): the installed version, the newest release, one state, and its pages and jobs. The newest
  release is what the last release check found for that repository. It says "Not checked yet" until one has, and "Check failed" when it
  could not be reached; the installed version never stands in for it. The state is Up to date, Update ready, Update failed, Not a release,
  Changed here, Not checked yet, Check failed, Check is old, Not checked, Off, Held, Not compatible or Unavailable, and the line under the
  row says why. Up to date means: a check under about two days old, no newer release, and a checkout on its release tag without local
  changes. A development checkout of the core says only that; its branch, commits and changes are in its panel. A failed update marks the
  rows that it named, and a failed restart none. The rule for a checkout is `versionHealth` (`lib/version-tone.ts`), the row `versionRows` (`lib/version-rows.ts`). Staging is
  not held to the tag, branch or local changes.
- **An open row** (`?pack=<id>`, `core` for the core) shows today's panel beside the list. The core's has its version, release tag, branch and
  instance, and the commands of the update and the full check. In the versions layout (the core runs from a release folder,
  `versions/dodd-core@<version>`) there is no branch. A pack's has a summary (version, modules, jobs on, pages), its pages with Open
  page, its folder and release, and one block for each module: jobs, config values and the names of its secrets. Secrets are never
  checked here, since a pack's scripts load their own env files.
- **The switch** on a row turns a contract pack on or off on this machine (`packOverrides` in `.dodd/machine.yaml`). A pack that is off keeps
  its settings, caches and history, and its pages leave the menu at once. What came of the press (services restarted, missed runs
  that are not caught up, what waits for the next start) stands on the row until a newer read of the page says something else.
  "Not known" beside the switch means that the answer got lost: the page is read again, and the switch shows what it found. Which packs have a switch and what it reaches:
  [modules-and-packs.md](../modules-and-packs.md), "Private override".
- **Update now** above the list is the one update of the core and every pack, so no row has a button of its own. When another window has
  started an update or a restart already, a press follows that one and starts nothing. See below. **Restart** restarts the dashboard after a question.
- **Check for releases** runs the `release-check` job through the same trigger as Run now, also while scheduled jobs are paused. A run
  started on Jobs or by the schedule shows here too, and the page is read again when it ends.
- **Above the rows:** a release that waits, an update that runs, a failed or blocked update with Retry restart and Clear message, a failed
  command-line upgrade, a check that failed, never finished or could not reach a repository, and parts of packs that are not loaded.
  When going back after a failed update did not finish, it says how to finish it (`upgrade.mjs --recover`).
- **What can't be read is named** above the rows, with Retry: the settings, a pack's folder, `.dodd/machine.yaml`, `dodd.packs.lock.json`,
  the run store, the record of the migrations, the last update, upgrade or check, a pack's `package.json` or its git. Only a file that was
  never written counts as empty; the rest of the page stays (`lib/data/version-sources.ts`).
- **Migrations waiting:** the workspace migrations not yet done, with the command for each (`migrate.mjs --json`).
- **Waiting for a release:** for the core and each pack, what its release branch (`stage`, else the remote's default branch) has that the
  newest release tag lacks, as the last `release-check` run found it. A line opens to the merged PRs, the branch tip and the compare page.
  The job fetches the branch into a private ref (`refs/dodd/release-check/<branch>`), so a release folder gains no `origin/*` branch. It is
  informational and adds nothing to the count or to Needs you.
- **Update history:** the last one-click update, the last command-line upgrade and the last release check. A line opens to every field its
  status file has. An update still at work after ten minutes reads "Did not finish". Code that installed does not prove that the dashboard
  restarted, so the two are separate. A newer independent successful command-line upgrade that matches the installed revisions makes an
  older blocked or failed update history. A nested run never hides its outer updater's restart failure, and an update at work is never
  superseded. The rule is `updateOutcome` in `ops/scripts/lib/update-receipts.mjs`, which compares the folders on their real paths.
  Readers outside the dashboard get the same answer from `node ops/scripts/update-status.mjs --ws <workspace> [--json]` (read-only;
  `--core <checkout>` checks another install's core); the health widget uses it (docs/widget.md).
- **Notes on packs:** a pack that the shared lock names and this machine does not have, a page that is off because its optional pack
  is missing, or an "off" that is still remembered for a pack that is gone. The last one is left out while the settings or a pack's
  folder can't be read, since an installed pack would look the same.
- **Keyboard:** the "Single-key shortcuts" switch turns `n`, `1`-`7`, `j`, `k`, `/` and the other single-key shortcuts off in this browser (stored
  there as `dodd.shortcuts`, not in the workspace; see "Keyboard" below).

CLI completions write `<state>/updates/cli-status.json` and an immutable dated
JSON receipt plus log under `<state>/upgrades/`, including before/after revisions,
timestamps and any parent updater attempt. In the versions layout `after` names the
release folder each moved repo's junction points to once the upgrade switched it. The updater owns
`<state>/updates/status.json` and preserves atomic transition receipts under
`<state>/updates/history/`. Its copied runner uses only Node built-ins. It waits
up to 30 seconds for the restarted dashboard to listen before reporting success;
a missing launcher, spawn error or timeout records a restart failure. CLI
migration/doctor failures produce a failed receipt and nonzero exit. Neither
command writes receipts with `--check` (release-tag fetching still occurs).

**The update history's read** (`GET /api/install/history?limit=<1-100, default 20>`; the page above doesn't use it
yet) lists past updates from those receipts, newest first, and stores nothing. It answers `{rows, total, lastCheck, unread}`:

- **A row** is one attempt with its last state: `{id, at, by, outcome, what, reason}`. `by` is `dashboard` (the one-click
  updater, also as `dodd update`) or `terminal` (`upgrade.mjs`). `outcome` is `updated`, `failed`, `rolled-back`,
  `rollback-incomplete`, `restarted`, `blocked`, `running` or `stopped`. The last two are an attempt whose last record is
  a step: `running` for 30 minutes after it, then `stopped`. A step dated more than 5 minutes ahead of the clock counts as
  `stopped` at once. A rollback in a terminal upgrade is `failed`. A run with
  nothing to install, or one you declined, is no row. A terminal run that was a step of a dashboard attempt is part of
  that row; which finished ones count is the Feed's rule. The Feed has no row for a pack whose folder has a space in its
  name, and this list has one. `id` holds the attempt's own id or time where it looks like one, else a hash.
- **`reason`** is one of a few fixed sentences, or null: the receipt's own text, with its paths and names, is never
  shown. A table in `lib/update-history.ts` picks the sentence by a part of the updater's message, the most serious
  first; what it doesn't know reads "The update failed. Its receipt has the details." (or the words for its outcome).
- **`what`** lists `{name, from, to}` for the core (`core`) and packs. A name that is not lower-case letters, digits,
  hyphens and spaces is left out, and a version that is not `x.y.z` is null.
- **`lastCheck`** is `{at, ok}` of the last release check, `ok` when every repository answered, or null before the first.
- **`unread`** names a folder, a receipt or the check's record that can't be read; the others are still listed.

**Update now** appears when a release of the core or a pack is waiting (a Needs
you row links here too). It runs the preflight first (`GET /api/install/update`).
The preview shows upgrade blockers, such as uncommitted changes in a single
checkout or a pack missing from the versions layout. It also checks for Windows
processes that hold the checkouts (for instance a `--stdio` MCP server or
the shared HTTP MCP server; sessions connected over HTTP survive restarts because
their transport is stateless, whereas stdio sessions lose the Dodd tools until
restarted; `update.mjs --stop-mcp`). After your yes
(`POST /api/install/update`), `ops/scripts/update.mjs` starts outside the
dashboard's process tree: it stops the dashboard, runs `upgrade.mjs --yes` (the
core and packs; automatic migrations only), puts the code back if an install
fails, and starts the dashboard again in its own window. The page waits and
reloads when the dashboard is back. Not offered on the staging dashboard.

With a [module launch adapter](../configuration.md), the updater
uses the module to stop and start the dashboard. It waits for one module build
when an upgrade leaves a missing or stale build receipt. A failed build is
recorded as a restart failure, with its output in the update log. The 30-second
startup check begins once the build finishes.

Its count is what needs you: migrations waiting, packs that do not fit, a newer
release of the core or a pack, and a current failed or blocked update/CLI attempt.
Earlier failures remain visible as history after a qualifying successful run.
`doctor.mjs` is the full check ([maintenance.md](../maintenance.md),
"Checking an install").

<!-- WAVE: to be merged into the text above -->

# Versions and updates: an open row

This replaces the point "An open row" under Versions and updates in [dashboard.md](../dashboard.md), and the sentence about a pack that is
off or unusable under the pack pages there.

**An open row** (`?pack=<id>`, `core` for the core) stands beside the list, on a phone in its place. It is read on its own
(`GET /api/versions/record?id=<id>`), so the list sends no folder and no setting.

- **The core** has its version, its checkout (at which release, with how many local changes) and instance, and the commands of the update
  and the full check. The fold "Branch and commits" has both. In the versions layout (the core runs from a release folder,
  `versions/dodd-core@<version>`) there is none.
- **A pack** says first what the last press of its switch did, or why it does not run. Then come what the pack says of itself, its pages,
  how many of its jobs are on (with each job in a fold, and how many can't be read) and its release. The fold "Folder, settings and secrets"
  has its folder, and for each module the config values and the names of its secrets. Secrets are never checked here, since a pack's scripts load their own env files.
- **A source that can't be read** is named in the rows that it concerns: a job file of a pack in that pack, the release check in all of
  them. A pack of which nothing is loaded says so in its row too. What is not valid in a settings or job file is said in a
  sentence. Of a file that is not valid YAML only the line and the column are named, since the line itself can hold a setting. While `dodd.config.yaml` or a pack's folder can't be read, a pack that is missing is "not known", not "gone".

**A page of a pack that is off or unusable** shows this open row in its place, with a link to its switch in Versions and updates.

## The list

This replaces what [dashboard.md](../dashboard.md) says on these points.

- **Before the first release check** a row that is at its release says "On", without a mark, and has no newest release. That nothing was
  checked yet stands once, under the title of the page. "Waiting for a release" is left out until then.
- **A newer release** is a `v*` tag on `main`, as the updater has it (`releaseTagState` in `ops/scripts/lib/releases.mjs`): the `main` that
  the last release check fetched, else `origin/main`, else the checkout's own `main` when it has no `origin`. A tag on another branch is
  not offered. When git can't list the tags of the core or of a pack, its state and its newest release are "Not known", and an alert names it.
- **On a phone** the two numbers of a card say which one is installed and which one is the newest.
- **A list that has no search and no filter** shows no number: "6 of 6" said nothing. That is so on every list page.
- **Several windows** that ask for the versions at the same time share one read.

**When going back after a failed update did not finish**, the alert has the two commands to choose from, each to copy.

**Notes on packs** say in a sentence what is so. What to delete to forget the "off" of a pack that is gone is in a fold.

## Update history

The first line is the last release check, with a link to its job. Under it stand the attempts to update, newest first: what changed, by
the names that the list has, where it was started, why it did not work, and how it ended. The page sends the newest 20; "Show 20 more" asks
`GET /api/install/history` for the others, up to its limit of 100. Above that a sentence names the folders that hold the rest.

- **The last attempt** from the dashboard and the last one from the terminal have a fold with everything that their status files hold: the
  updater's own words, the log, the revisions before and after.
- **The status file counts as the attempt's last step**, so the alert above the rows and the history say the same, also in the moment before
  the first receipt is written.
- **An attempt is running** for 30 minutes after its last step, for the alert, the buttons and the history (`lib/update-steps.ts`). An older
  one did not finish. Only the attempt that the updater's status file is about can be running, since one updater runs at a time; while that
  file can't be read, a recent one is "Not known". The page follows an update for as long as that, and says once when the dashboard has not
  answered for ten minutes.
- **An updater that could not be started** leaves a receipt, too, so its line stays when its message is cleared.
- **The answer of `GET /api/install/history`** has a field more for each row: `kind` is `update`, `restart`, or `either` for one that failed before
  the updater had written which of the two it was.
- **Receipts that can't be read** are named above the rows, and the others stay. "No update has run here yet" is said only when every
  source could be read.

## A checkout nobody could look into

This adds one state to the list in [dashboard.md](../dashboard.md).

**Not known** means that `git status` failed or took more than 5 seconds, so nobody counted the local changes. The line under
the row says so, and a notice above the rows names the checkout. Such a checkout is never "Up to date". A release without
git has no local changes, and staging isn't held to them.
