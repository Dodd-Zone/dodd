# Versions and updates: an open row

This replaces the point "An open row" under Versions and updates in [dashboard.md](../dashboard.md), and the sentence about a pack that is
off or unusable under the pack pages there.

**An open row** (`?pack=<id>`, `core` for the core) stands beside the list, on a phone in its place. It is read on its own
(`GET /api/versions/record?id=<id>`), so the list sends no folder and no setting.

- **The core** has its version, release tag, branch and instance, and the commands of the update and the full check. In the versions
  layout (the core runs from a release folder, `versions/dodd-core@<version>`) there is no branch.
- **A pack** says first what the last press of its switch did, or why it does not run. Then come what the pack says of itself, its pages,
  how many of its jobs are on (with each job in a fold) and its release. The fold Details has its folder, and for each module the config
  values and the names of its secrets. Secrets are never checked here, since a pack's scripts load their own env files.
- **A source that can't be read** is named in the rows that it concerns: a job file of a pack in that pack, the release check in all of
  them. A pack of which nothing is loaded says so in its row too. Of settings that are not valid YAML only the line and the column are
  named, since the line itself can hold a setting. While `dodd.config.yaml` or a pack's folder can't be read, a pack that is missing is "not known", not "gone".

**A page of a pack that is off or unusable** shows this open row in its place, with a link to its switch in Versions and updates.

## A checkout nobody could look into

This adds one state to the list in [dashboard.md](../dashboard.md).

**Not known** means that `git status` failed or took more than 5 seconds, so nobody counted the local changes. The line under
the row says so, and a notice above the rows names the checkout. Such a checkout is never "Up to date". A release without
git has no local changes, and staging isn't held to them.
