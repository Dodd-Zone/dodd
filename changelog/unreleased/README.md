# Changelog fragments

A pull request that changes what ships to other installs adds **one new file
here** instead of editing `CHANGELOG.md` or `changelog/unreleased.md`. Parallel PRs
then never touch the same lines, so they stop conflicting on the changelog.
`release.mjs --prepare` folds every fragment into `CHANGELOG.md` and
`changelog/<version>.md`, then `git rm`s them; only this README stays.

## File name

`changelog/unreleased/<YYYY-MM-DD>-<short-slug>.md`, for example
`2026-12-09-fix-smoke-mcp-timeout.md`: a real date, then a slug of lower-case
letters, digits and hyphens (the check enforces this). The date and the slug keep
names unique across worktrees and agents. `README.md` and `_template.md` are
never fragments.

## Format

```markdown
---
type: Fixed # Added | Changed | Fixed | Security | Removed
summary: "A short title — what an install notices, in one line."
---

## What changed
Optional. Details for `changelog/<version>.md`: files, flags, edge cases, PRs.

## Upgrade steps
Optional; leave the section out when an install has nothing to do.
- **Before:** what to do before upgrading.
- **Automatic:** what the upgrade does by itself (a migration, a rebuild).
- **After:** what to do afterwards (a restart, a setting).
- **Optional:** what is worth doing but not needed.
- **Verify:** a command and what it should show.
```

- `type` is exactly one of `Added`, `Changed`, `Fixed`, `Security`, `Removed`.
- **Quote the summary** in double quotes whenever it has a `#` (an issue number, say), a
  `:` or a quote mark: YAML reads an unquoted ` #` as the start of a comment, so
  `summary: Fix it (see #12)` would be cut to `Fix it (see`. `changelog-check`
  fails an unquoted summary that has one. Escape a quote inside as `\"`.
- `summary` is one non-empty line, not a placeholder such as `<...>`. It becomes the CHANGELOG line
  `- **<type>:** <summary>`, and the GitHub release page shows the text before
  ` — ` as the entry's title (the same rule as before, docs/shipping.md, "Release
  notes"). The page groups Security with Fixed and Removed with Changed.
- The body has only the two headings `## What changed` and `## Upgrade steps`
  (any letter case, written exactly so, with `## ` and a space). Any other
  `#` or `##` heading (`## Upgrade steps:`, `## Upgrade notes`, `### Upgrade steps`,
  `## Notes`), text before the first heading, or a repeated heading fails the
  check, because the release would drop that text. Use `###` or lower for
  sub-headings inside a section. A `## ` line inside a code fence is plain text.
- Use only the five labels in `## Upgrade steps`, as `- **Label:** text` bullets
  (indented lines continue a bullet). The release merges every fragment's steps
  by label, in the order above, into `changelog/<version>.md`; with no steps in
  any fragment it writes `None.`. A step that several fragments repeat word for
  word is written once.
- Write each step so that it makes sense beside the steps of other fragments:
  name the job, command or setting it is about ("the `content-commit` job", not
  "the job"), and do not say "only" about what another change may also need.
- A fragment is written once, with the PR, and never edited by another PR. Fix a
  mistake by editing your own.

`changelog-check` fails a PR that changes shipped code without adding a valid
fragment (the `skip-changelog` label still passes a change no install needs to
hear about), and any PR that adds, edits or renames an invalid one. Only a newly
added fragment counts as the PR's own entry; editing or renaming an old one does
not. Do not also add a line under `## Unreleased` in `CHANGELOG.md`: it would be
listed twice (the check warns).
