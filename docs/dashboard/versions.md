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
  them. While `dodd.config.yaml` or a pack's folder can't be read, a pack that is missing is "not known", not "gone".

**A page of a pack that is off or unusable** shows this open row in its place, with a link to its switch in Versions and updates.
