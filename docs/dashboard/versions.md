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
