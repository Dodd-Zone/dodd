---
name: ship
description: |
  Take a Dodd machinery change from delivery contract through validation, PR,
  release and installation. Decide core, standalone pack, workspace or lesson
  ownership first. Core and versioned packs release in their own repositories;
  workspace content/config and lessons use their local paths. Use for "change
  the core", "ship this", "release this", "fix this in Dodd", or before editing
  core machinery. Follow another project's own process for its code.
metadata:
  version: "1.2.3"
  domain: dodd
  tags: [dodd, shipping, releases, core, migrations]
---

# Ship a Dodd change

The process is `docs/shipping.md` in the core; this skill walks it. Read that page once per session before the first core edit, and follow it where this summary is shorter.

## 1. Decide where it goes

Ask in order and stop at the first yes (`docs/shipping.md`, "Where a change goes"):

| # | Question | Where |
| --- | --- | --- |
| 1 | About another project's code or repo? | That repo, not Dodd |
| 2 | Knowledge: a fact, a gotcha, a how-to? | A lesson (`docs/lessons.md`), proposed as a `lesson-candidate` |
| 3 | Content: a mission, note, report, task? | The workspace; never shipped |
| 4 | Names an org, a person, an internal host, needs org credentials? | That org's pack, or a personal pack |
| 5 | A value for something generic (schedule, channel, repo, path)? | Workspace config; the mechanism goes in the core |
| 6 | Machinery any install could use? | The core |

A change that spans rows is split: mechanism in the core, values and org parts local. When the answer is unclear, ask the user in one line.

**Local path:** another project's code follows that repo's process; workspace content/config is committed locally without a core release; lessons use the lesson queue. Independently versioned packs follow the dev/PR/release/install path below in their own repository. Their release does not add a dependency or enable an integration in other installs.

Before implementation or release naming, record a short delivery contract in the session or proposal:

- Requested result and the user action that proves it.
- Owner of each part: core, pack, workspace or lesson.
- Target repository/account and final package identity, separately from which installs opt in.
- Runtime entry point, acceptance evidence and remaining unverified boundaries.

Use direction already supplied by the user. Ask only about material unknowns; do not request the same authorization again. Keep private values in the workspace's record, not in shared examples or public issue text.

### Platform and harness support

Before editing Dodd machinery, record each changed action or capability, the
affected Claude Code, Codex and Antigravity pairs on Windows, macOS and Linux/WSL,
and the intended evidence. List unsupported or partial pairs with what fails,
why, and an equivalent or workaround. Reuse existing owner direction and resolve
only material open support choices before dependent edits.

Carry the stable pre-work reference into the core PR's **Platform and harness
support** section, along with declared support, relevant configuration, observed
results at the final head and pending checks. Use shareable references and keep
pack and workspace rollout in their own layers. See `docs/shipping.md` for the
evidence to record.

## 2. Start current, in a worktree of the dev clone (core and pack changes)

`docs/shipping.md`, "Where a core or pack change is made", states the rule; it is repeated here word for word. The dev clones come from `node <org>/dodd-core/ops/scripts/staging.mjs setup` (once: `<org>/dev/dodd-core`, `<org>/dev/packages/<pack>`).

**The rule.** A core or pack change is made in a git worktree of the dev clone (`<org>/dev/dodd-core`, `<org>/dev/packages/<pack>`), at `<wtRoot>/<repo>/<slug>`, on `feat/<slug>` or `fix/<slug>` (`chore/<slug>` for housekeeping). `wtRoot` comes from `<DODD_HOME>/profiles/_defaults.yaml` and defaults to `<user Documents>/Projects/.wt`. `dodd wt create <repo> <slug>` makes the worktree (the Worktrees pack's command, `docs/worktrees.md`); without the pack, the equivalent is:

```bash
git -C <dev clone> fetch origin
git -C <dev clone> worktree add --no-track -b feat/<slug> <wtRoot>/<repo>/<slug> origin/stage
```

- Worktrees branch from the repo's base ref: `origin/stage` for the core (the profile's `baseRef`; a repo without a stage branch uses `origin/main`).
- The dev clone itself stays clean on `main`: it is the base clone every worktree is made from. Releases are prepared in a `stage` worktree ("Releasing").
- Never edit the prod checkouts (`<org>/dodd-core`, `<org>/packages/<pack>`): the dashboard runs from them and they take only releases.
- Never make a core or pack change in a Desktop worktree of the workspace. The session stays in the workspace with the Desktop Worktree toggle off, and works in the `.wt` worktree through absolute paths (`git -C <worktree>`, file tools on `<worktree>/...`).
- Worktrees do not share `node_modules`: run `pnpm install`, and in the core `node ops/scripts/ensure-native.mjs`, in the worktree before its checks.
- `--no-track` keeps the branch from tracking `origin/stage`; the first push is `git push -u origin feat/<slug>`.
- Remove the worktree only after its PR is merged, with `dodd wt cleanup --yes` (`docs/worktrees.md`). It takes every finished worktree that
  `dodd wt create` made and that is old enough, and keeps unsaved work. One made with plain `git worktree add` it only lists: remove that
  one, or any without the pack, with `git worktree remove <path>`. That command deletes ignored files without asking, and on Windows it
  empties the folder that a link in the worktree points to: look for both first.

**Trying a worktree branch on staging.** Staging serves a worktree directly; the dev clone is never switched or detached for it. Run `staging.mjs` from the worktree: it finds the org folder from the dev clone the worktree belongs to (its `git-common-dir`), not from the worktree's own location, and `start` serves the checkout it runs from. `--core <checkout>` names another worktree of the dev clone (or the dev clone itself), `--pack <checkout>` points the staging copy's `moduleRoots` at a pack worktree (a later `start` without it puts them back on `<org>/dev/packages/<pack>`), and `--org <org>` overrides the org folder. `start` installs the checkout's dependencies when it has no `node_modules`.

```bash
node <worktree>/ops/scripts/staging.mjs refresh     # only when the copy is stale; it replaces the shared copy
node <worktree>/ops/scripts/staging.mjs start       # http://localhost:38473, never 38472 (prod)
node <worktree>/ops/scripts/staging.mjs start --pack <wtRoot>/<pack>/<slug>   # with a pack worktree
node <worktree>/ops/scripts/staging.mjs status      # which checkout the staging dashboard serves
```

- **One staging dashboard at a time, and one staging copy.** Agents working in parallel take turns: `start` refuses while another checkout serves 38473 and names it (path, branch, pid, since when); `status` shows the same. `--replace` stops that dashboard (by its recorded pid, never anything on 38472) and serves yours; use it only when the other run is yours or finished. `refresh` refuses while the dashboard runs, since it replaces the copy for whoever is testing on it.
- A pack worktree's `link:` dependencies are relative to the dev clone's place in the org folder and may not resolve from `<wtRoot>`; a pack job that needs them can fail there even when its definitions load.

For a pack, use its dev checkout and own repository throughout the following
steps. Run the pack's documented checks; the core-specific pnpm suites,
plugin-version rule and core migration paths below apply only when core changes.
Scan pack changes for private values too, using its own checks or the core's
read-only leak scanner. A pack-only issue/PR belongs in the pack repository.

## 3. Propose (anything bigger than a fix)

Open an issue on the target repository with its proposal template (the core uses `.github/ISSUE_TEMPLATE/proposal.md`): the problem and its evidence, the layer and why, the design (shared mechanism, local values), whether a workspace migration is needed, documentation, test plan, and the origin install. Run the leak scan's denylist over the text first:

```bash
node ops/scripts/leak-scan.mjs --text <file-with-the-issue-body>
```

and confirm with the user before posting from a `work` install. A fix that is obvious from its diff needs no issue.

## 4. Branch

`feat/<slug>` or `fix/<slug>` (`chore/<slug>` for housekeeping), made with the worktree in step 2 from a freshly fetched `origin/stage` (the core; a pack or repo without `stage`: its `origin/main`). Every change, docs-only included, goes through a branch and a PR into `stage`; `main` takes nothing but release merges (step 7). A harness that names branches its own way (Codex's `codex/`, the Desktop app's `claude/`) is renamed to this rule before the push: `git -C <worktree> branch -m feat/<slug>`.

## 5. Build it to the definition of done

- Org and personal values come from config (`{{config.*}}`, module config, capabilities), never from code, prompts or examples.
- **A workspace that must change gets a migration** (`migrations/NNNN-<slug>.mjs`, `docs/shipping.md`, "Workspace migrations"), tested in `ops/scripts/migrations.selftest.mjs`. Never an upgrade note for something a script can do.
- `ops/scripts/doctor.mjs` learns to check anything new worth checking.
- A renamed or removed name keeps working for two minor versions, with a fallback.
- `pnpm -r typecheck` and the self-tests pass (`docs/maintenance.md`), plus any new test.
- `node ops/scripts/leak-scan.mjs --untracked` is clean.
- Every `docs/` page the change touches is updated.
- The PR adds one changelog fragment, `changelog/unreleased/<YYYY-MM-DD>-<short-slug>.md` (format: `changelog/unreleased/README.md`), and never edits `CHANGELOG.md` or `changelog/unreleased.md`, so parallel PRs do not conflict. Its frontmatter has `type` (Added, Changed, Fixed, Security or Removed) and a one-line `summary`; CI (`changelog-check`) fails a shipped change without a valid fragment, and the `skip-changelog` label passes a change no install needs to hear about. `release.mjs --prepare` writes `- **<type>:** <summary>` into `CHANGELOG.md`, folds the fragments into `changelog/<version>.md` and `git rm`s them. The fragment's optional `## What changed` gets the change's details and its optional `## Upgrade steps` what another install must do: bullets **Before**, **Automatic**, **After**, **Optional**, **Verify** in that order, or `None.`; `<core>`, `<workspace>`, `<pack>` instead of local paths, conditional steps marked, no `###` headings. Think through migrations, manual config, jobs and whether they are on, restarts (dashboard, sessions for hooks and MCP tools), keys an older core rejects, env switches, and the check (`docs/shipping.md`, "Upgrade notes for other installs").
- The fragment's `summary` is the CHANGELOG line, so write it as a short title and the full text: `<title> — <full text>`. The GitHub release page shows only the title and the PR number, so write the title as one plain line with the user-visible effect first, no file paths or function names; the full text after ` — ` stays in the CHANGELOG. Quote the summary in double quotes when it has a `#` or a `:` (an unquoted ` #` is cut off as a YAML comment, and the check refuses it). A fragment has no `Summary:` or `Highlights:` lines; the page gets a generated summary (`docs/shipping.md`, "Release notes"). The file name must be `<YYYY-MM-DD>-<slug>.md` and the body only the headings `## What changed` and `## Upgrade steps`.
- A change to a plugin (`plugins/dodd/`, `plugins/dodd-maintainer/`) bumps the version in its `.claude-plugin/plugin.json`.
- A new or changed job follows `docs/jobs.md` (validation, the restart rules). For a change that should leave the jobs as they are, compare `jobs snapshot` before and after with `jobs parity`.
- What only the maintainers of Dodd need stays out of a normal install (`docs/shipping.md`, "What only maintainers need").

Record acceptance through the actual user entry point: action, checkout/build and runtime/tool, observed result, reload/re-entry/persistence when relevant, and unverified boundaries. A passing fixture or adapter is supporting evidence; it does not prove a different public entry point, installed tool or data shape works. Use controlled local copies or representative sanitized cases for sensitive data and keep values out of logs. Distinguish implemented, automatically tested, manually observed, released and installed.

Multi-line commit messages and PR bodies go in a file (`git commit -F`, `gh pr create --body-file`), never a heredoc or `node -e`.

## 6. Pull request

Before the PR step, record the target repository, base, head and publication
owner in the handoff. Check that the chosen PR tool is bound to that repository
and can read it with the intended account. A wrong repository binding and a
private-repository 404 have different remedies: inspect the binding first, then
the connector's installation and repository access. Never include credentials
in the handoff. Use a supported route for the correct repository and preserve
the owner's authorization and the host's PR-linking rules.

```bash
gh pr create --repo <target repo> --base stage --assignee <user> --body-file <file>
gh pr merge <n> --repo <target repo> --auto --merge   # with the user's yes
```

**Ask once, when the pull request is opened:** "May it merge by itself when the checks and the review are green?" With a yes run the second command at once: GitHub then merges without a second question. Without a yes leave it off and go on; the pull request waits for the user.

- **What the yes covers:** this pull request as you described it. A yes given before for the whole piece of work counts. When a later push makes it do something else, turn it off (`gh pr merge <n> --repo <target repo> --disable-auto`) and ask again.
- **Only where the base branch requires the checks and a review** (an approval, or a status like `dodd/council`): `gh api repos/<owner>/<name>/rules/branches/<base>` lists both. Without a required check GitHub merges at once, untested, and without a required review before anybody has read it: there ask when it is green.
- **It has to wait** for something else that goes in first: open it with `--draft`. A draft never merges. Turn auto-merge on after `gh pr ready`.
- **Don't merge the base branch in because it moved.** That costs a full test run and often a new review. Do it for a conflict, once, when nothing that conflicts with it is still ahead.

The core's PRs go into `stage` (`wt land` does this from the profile's `baseRef`). CI runs the leak scan with the private denylist, the changelog check, the typecheck and every self-test; a PR into `main` fails CI unless it is the release PR. Read the PR's comments as well as its checks. A core PR with auto-merge goes into the merge queue by itself when the required checks pass (CI, the council and `dodd/queue-authorization`, which an app outside the repository posts). Nobody merges into `stage` by hand (`docs/shipping.md`, "Landing: merge queue"). A pack or repo without a queue: a merge commit, by its own process.

## 7. Release

`docs/shipping.md`, "Releasing", has the flow: `stage` collects the merged changes, and a release is a reviewed PR from `stage` into `main`. A GitHub ruleset guards `main`; CI (`release-pr.yml`), `release.mjs` and the git guard (which denies any `git push` to `main` of Dodd-Zone/dodd) add to it ("Releasing", Enforcement).

0. **Write the upgrade notes for other installs:** read the fragments in `changelog/unreleased/` on `stage` (and `changelog/unreleased.md` while it holds entries), fill what the merged PRs missed and check each step against the code, by editing those fragments in a PR into `stage` (a PR that changes only fragments needs no new fragment). `--prepare` refuses an invalid fragment (and, with no fragments, an `unreleased.md` without filled `## Upgrade steps`; `None.` counts); it writes `changelog/<version>.md` from them, removes the fragments and points the dated CHANGELOG section to the file. A step missed in a released version is fixed in the next release by correcting that version's file (tags never move).
1. **Prepare,** when the merged changes should reach the installs, in a checkout of `stage` (a worktree of the dev clone, installed; `git -C <dev clone> worktree list` first, since `stage` can be checked out only once):

   ```bash
   git -C <dev clone> fetch origin
   git -C <dev clone> worktree add <wtRoot>/dodd-core/release-<version> stage
   node ops/scripts/release.mjs <version> --prepare --dry-run --ws <workspace>
   node ops/scripts/release.mjs <version> --prepare --ws <workspace>
   ```

   It runs every CI check and the leak scan (with the denylist) first, commits `Release <version>` on `stage`, pushes it, waits for CI on it, gathers the evidence (doctor on the staging copy, the prod upgrade plan and blockers, a staging smoke check) and opens the PR `stage` -> `main` titled `Release <version>`, with a checklist, as the `gh` account. A rerun resumes. A check that did not run stands at the top of the output and of the PR: tell the user, put it right and run it again.
2. **Review:** the user reviews, tests on staging and merges the PR with **Create a merge commit**. Never merge it yourself.
3. **Finish,** after the merge:

   ```bash
   node ops/scripts/release.mjs <version> --finish --dry-run
   node ops/scripts/release.mjs <version> --finish   # --bundle <dir> for a PC without the remote
   ```

   It refuses while a check of the install did not run, unless `--accept-skipped <check>` names it: ask the user first, never add it yourself. It refuses unless `main` is that merge and CI passed: on the merge, or on the release commit and its PR while the first run on the merge still goes. A failed run on the merge always stops it. When the run it did not wait for turns red after the tag, the repair goes into the next patch version. Then it tags the merge `v<version>` (the full changelog section), makes a draft of the GitHub release (the short release notes built from the section and the PRs merged since the last tag; `--prepare` previews them in the release PR, and `--finish --dry-run` prints them) and fast-forwards `stage` to `main`.

   The tag starts `release-artifacts.yml`: it builds and tests the files on each system, puts them into the draft and publishes it last. `--finish` waits for that, up to 60 minutes (`--release-timeout <minutes>`), so run it in the background with a time limit of two hours; running it again is safe. The release is out only when it says "is published". Otherwise it says what stands, which job is red and how to go on; after the repair run the same command again. Ask the user before you publish without the Mac or delete a draft.

Patch for fixes, minor for features, config keys and migrations. The one-shot `release.mjs <version>` on `main` is retired; it prints these steps.

For a standalone pack, release in its own repository using its documented checks, package version, changelog and `v<version>` tag. The core's release script releases the core only. Keep pack production checkouts pinned to their own tags and install only into workspaces that opted in.

## 8. Update prod and the other installs

This install's prod picks the release up from System > Versions and updates (`/system?tab=versions`): `release-check` fetches the tags daily (or **Check for releases** there), then **Update now** stops the dashboard, upgrades the core and packs, and starts it again. Close the Claude sessions first: each runs the Dodd MCP server from the prod core, and the button lists what blocks it. Or, from a plain terminal in the prod core checkout (and on the other installs):

```bash
node ops/scripts/upgrade.mjs --check
node ops/scripts/upgrade.mjs --ws <workspace>
```

which installs, applies the new migrations (asking first), runs `doctor.mjs` and prints the upgrade notes. That page shows a waiting release and pending migrations.

## Output

Say which layer the change went to and why, the branch and PR, whether CI passed, whether it was released (and the version), and what the other installs must do. Log the session (`dodd:session-summary`).
