# How work is shipped

How a change gets into Dodd, becomes a release and reaches an install. To only use Dodd you need two sections: [Upgrading](#upgrading) and
[Verify a release by hand](#verify-a-release-by-hand).

| Step | Where | Who |
| --- | --- | --- |
| 1. Change | A branch from `stage`, in its own worktree | you or your agent |
| 2. Pull request | Into `stage`: checks, a review, then the merge queue | GitHub |
| 3. Release | A pull request from `stage` into `main`, then a tag | a maintainer |
| 4. Upgrade | **Update now** in the dashboard, or `dodd update` | each install |

## Where a change goes

Stop at the first yes. A change that spans rows is split.

| Question | Where it goes |
| --- | --- |
| Is it another project's code? | That repository, not Dodd |
| Is it something sessions should know? | A [lesson](lessons.md) |
| Is it a note, a report, a task, a mission? | The workspace; never shipped |
| Does it name an organisation, a person, an internal host, or need their credentials? | A [pack](modules-and-packs.md) |
| Is it a value: a schedule, a channel, a path? | The workspace's [configuration](configuration.md) |
| Could any install use it? | The core |

## The life of a core change

The skill `dodd-maintainer:ship` walks an agent through these steps ([switch it on](#what-only-maintainers-need)).

1. **Propose** anything bigger than a fix as an issue, with the Proposal template: the problem, the layer, the design, the migration, the test plan.
2. **Branch** `feat/<slug>`, `fix/<slug>` or `chore/<slug>` from a fresh `origin/stage`, [in a worktree](#where-a-core-or-pack-change-is-made).
3. **Build it.** It is done when:
   - no organisation's or person's values are in code, prompts or examples;
   - `pnpm -r typecheck` and the self-tests of the changed paths pass ([below](#targeted-local-checks));
   - each page in `docs/` that the change makes untrue is corrected;
   - it has a [changelog fragment](#changelog-fragments), if an install notices the change;
   - what existing workspaces need is a [migration](#workspace-migrations), not an instruction;
   - a renamed or removed name keeps working for two more minor versions. The one exception: the three skills that moved to `dodd-maintainer`, because their old
     names would have kept them in every install.
4. **Scan before the push:** `node ops/scripts/leak-scan.mjs --push` ([below](#the-scan-before-a-push)).
5. **Open the pull request into `stage`** (`gh pr create --base stage`; the default branch is `main`). Fill in the template. Say what you tested and
   what you did not. Paths in public text are relative or start with a placeholder such as `<workspace>`.
6. **A review follows.** A maintainer gives it, or an agent that a maintainer runs; never the author. If you are not a maintainer, wait for one: they also
   turn the merge on. A new commit needs a new review.
7. **It lands** through the [merge queue](#landing-merge-queue). Nobody merges into `stage` by hand.

### Targeted local checks

```sh
node ops/scripts/ci-local.mjs --changed           # the self-tests GitHub selects for your changes
node ops/scripts/ci-local.mjs --changed --list    # only show them
```

It compares with `origin/stage`; `--base <branch>` names another branch. Fetch first.

### Platform and harness support

A change to Dodd's machinery says in its pull request which pairs it affects: Claude Code, Codex and Antigravity on Windows, macOS and Linux
(with WSL). For each say what was **declared** (meant to work), **configured** (registered), **tested** or **observed** by a person. What nobody ran is
**pending**. A pair that is not supported gets the reason and a way around it.

### macOS CI

The workflow `macos-flow` walks a user's whole way on a clean Mac, every Monday and by hand, with the newest release and with a build of the commit:

```sh
gh workflow run macos-flow.yml --repo Dodd-Zone/dodd --ref <branch> -f what=both      # or released, commit
```

Run it with `what=commit` on `stage` before a release. The summary of the run lists each check; logs and pictures are its artifacts, kept five days. What it does stands in
`ops/scripts/install-flow.mjs`, which also takes `--only <check,...>`. It is no required check, and pull requests don't run it unless they change it: only five Macs run at a time.

In `ci.yml`, a small macOS job runs for release pull requests, pushes to `main` and manual runs while the repository variable `MACOS_CI` is `1`. For one branch:

```sh
gh workflow run ci.yml --repo Dodd-Zone/dodd --ref <branch> -f macos=true
```

### Which review a change needs

`node ops/scripts/review-tier.mjs --base origin/stage --head HEAD` tells the tier of your change from its paths. The paths are data, in
`.github/path-map.json`; a path that no rule names is T2.

| Tier | For example | Review |
| --- | --- | --- |
| T1 | CI, dependencies, migrations, hooks, services, HTTP routes, release and update scripts | two reviewers |
| T2 | Other code, and texts that agents follow | one |
| T3 | Only documentation, tests, fixtures or plain CSS | one |

A pull request from a fork, or by an author who isn't in `accounts` of `.github/review-rule.json`, gets two reviewers. A changed rule counts only once it is merged.

### Small changes without a review

Off by default (`councilSmallChanges` of the `updates` module). A change of at most 150 lines without a T1 file, that adds a test or touches only
documentation, tests and CSS, can then land without a review. The limits and the places that are never small are in `.github/review-rule.json`.

### Evidence checker

`node ops/scripts/evidence.mjs run -- <command>` runs a check and records it for the current commit; `build` makes the block for the pull request's
description; `check --pr <n>` compares it with GitHub. A new commit needs a new block. The format is in the head of the script.

### Dependabot's pull request

Once a month Dependabot opens one pull request into `stage` with the newest versions of the GitHub Actions (`.github/dependabot.yml`). It gets two
reviewers, and it has no evidence block, so the council refuses it until a person adds one: check out its head, run the checks with
`evidence.mjs run`, and put the block of `build --tier T1 --criteria <file.json>` into the description. That edit also starts `pr-text` again,
now with the private word list, which Dependabot's own runs don't get. When Dependabot changes the branch, the new head needs a new block.
GitHub reads `dependabot.yml` from the default branch, `main`: the file, and every change to it, counts only after the next release.
Until the release that brings it there, no pull request comes.

### The scan before a push

```sh
node ops/scripts/leak-scan.mjs --push
```

It reads what the push would publish: every commit that `origin/stage` does not have, with its files, names, message and author. Uncommitted files are
not read; `--untracked` does that. A finding in an older commit needs a rewritten branch, because the history is published too. Before a repository's
first push, run `--history`. The text of an issue or a comment is not in a commit: scan it with `--text <file>` before you post it. With a list of your own private words, add `--require-denylist` (`LEAK_SCAN_DENYLIST_FILE` in
[configuration.md](configuration.md)): without a list only the general rules run.

### Council verdict as a commit status

The required status `dodd/council` says that a pull request's exact head was reviewed. Only the review app can set it. A new commit needs a new
review. Never give that app's key or its token command (`DODD_COUNCIL_APP_TOKEN_CMD`) to an agent that writes changes: it could approve its own work.

**A PASS survives a clean merge of stage:** when the only new commit merges `stage` without a conflict, the approval moves along by itself.

### Content check before a PASS

Before an approval, `council-scan.mjs` scans the commits, the branch name and the description. "Not checked" counts as no. The result is one JSON file
per pull request in `.dodd/cache/council-scan/`; `lib/council-scan.mjs` defines and checks its keys (`"schema": 1`).

### Landing: merge queue

```sh
gh pr merge <n> --repo Dodd-Zone/dodd --auto --merge
```

The check `pr-text` (the text of the pull request and its changelog entry) is not in the ruleset: the council gives no PASS
and no small-change approval on a head where it is missing or red. An approval that stands, or is carried over a clean merge of `stage`, does not look at it again.

The pull request enters the queue once `ci-summary`, `dodd/council` and `dodd/queue-authorization` are green on its head. The queue tests it on top of
`stage` together with what is ahead of it, then merges exactly the commit it tested.

- **It fell out:** the failing run is on the branch `gh-readonly-queue/stage/…`. Fix it, get the new head reviewed, turn auto-merge on again.
- **A stacked pull request** is pointed at `stage` first (`gh pr edit <n> --base stage`), and needs a new commit after that.
- **It waits although everything is green:** the job `council-queue-reporter` reports to the queue. Its last run is in
  `.dodd/cache/council-queue-reporter/last-run.json`; `council-queue-reporter.mjs --dry-run` shows what it would do.
- **What the reporter remembers** is a cache in the same folder. It is safe to delete.

### Merge train

The way to land several pull requests without the queue: `train.mjs create <n> --prs 12@<sha>,13@<sha>`, `status <n>`, `drop <n> <pr>`, `land <n>`.
`land` works only when `stage` has not moved and the full CI run of the train passed.

## What only maintainers need

A normal install doesn't show these. Switch on what you use:

- **Skills:** `ship`, `branch-protection-audit` and `gha-quoting-audit` are in a plugin of their own, `dodd-maintainer`. In the workspace run
  `claude plugin install dodd-maintainer@dodd --scope project` and start a new session. For Antigravity run `dodd sync antigravity` after that. Codex gets no
  skills from Dodd ([codex.md](codex.md#what-is-not-done-yet)): point it to this page.
- **Jobs:** `council-queue-reporter` (every minute, reports reviews to the [merge queue](#landing-merge-queue)) and `scratch-sweep` (daily 04:40 UTC, deletes old
  folders under `<temp>/dodd-scratch`). Both are off. Put `jobs.<name>.enabled: true` in `dodd.config.yaml`; from then on System > Jobs shows the job, also
  while it is off. The settings of `council-queue-reporter` are listed in its `config.yaml` (`modules/updates/jobs/council-queue-reporter/`). Leave it off
  without the review app and its rule on GitHub.

Something new that only maintainers need goes the same way: a skill into that plugin, a job with `audience: maintainer`.

## Ideas from sessions

An agent can write ideas for Dodd at the end of a session. The job `proposals-intake` collects them each morning, and you decide in
[Review](dashboard/review.md): make an issue or a task of it, make it a lesson, merge it into another idea, reject it, or mark it done. Nothing is posted
before you press the button. The same from the command line: `node ops/scripts/proposals.mjs`. The queue is `.dodd/proposals/queue.json`.

At most 5 new ideas are offered per 7 days (`modules.dodd-improve.config.maxNewProposalsPerWeek`). The others are held back, the ones collected on an earlier day
first in line, and none expires. They don't stand in Review: the job's output and `proposals.mjs list --held` say which and until when. An agent that saves its log is told how many of
its ideas are over the limit; ideas that the job hasn't collected yet don't count there.
`proposals.mjs admit <cid>` offers one now. An edited idea and your decisions don't count.

## Versions

Versions follow semver: a patch fixes, a minor adds features, keys or migrations, a major cannot be upgraded through without a migration that drops old
names. Each plugin has a version of its own (`plugins/<plugin>/.claude-plugin/plugin.json`), which changes when the plugin does.

Claude Code copies the folder `plugins/dodd` and nothing else, and `claude plugin update` replaces that copy only when the version is another one. (From a
marketplace that is a local folder it reads the plugin there, without a copy.) So `release.mjs --prepare` compares the folder with the last release tag on `main`, and refuses when it changed and its version did not go up:

- **What counts:** every file in `plugins/dodd`, also a deleted or renamed one. Raise the version in the pull request that changes the plugin; once
  between two releases is enough.
- **What doesn't:** the hooks' self-tests (`hooks/*.selftest.mjs`, `hooks/*.test.tsx`), which no session loads, and everything outside the folder. The hooks
  load code from `packages/` and `ops/scripts/`, but always from the installed core, which an upgrade replaces without a new plugin version.
- **Without an earlier release tag** the check says "not checked", in the output and in the release pull request.

### Changelog fragments

Each pull request adds one new file, `changelog/unreleased/<YYYY-MM-DD>-<slug>.md`, and never edits `CHANGELOG.md`. The format is in
`changelog/unreleased/README.md`. The label `skip-changelog` passes a change that no install needs to hear about.

### Upgrade notes for other installs

What an install must do goes under `## Upgrade steps` of the fragment, in the same pull request, as five bullets: **Before**, **Automatic**, **After**,
**Optional**, **Verify**. Write it for a stranger: placeholders for paths, and "if you use Codex" where it depends. Think of new keys, jobs that start on,
and what needs a restart. The release joins all steps into `changelog/<version>.md`, and `upgrade.mjs` prints them.

### Release notes

The release script writes the GitHub notes from the fragments' summaries, grouped by type. An optional `Summary:` line and `Highlights:` bullets at the
top of the version's section come first.

## Releasing

For maintainers. `main` takes only pull requests from `stage` titled `Release x.y.z`. A `v<version>` tag counts as a release only when its commit is on
`main`; tags never move.

```sh
# 1. In a clean checkout of the branch `stage` itself, installed
node ops/scripts/release.mjs <version> --prepare --dry-run --ws <workspace>
node ops/scripts/release.mjs <version> --prepare --ws <workspace>
# 2. Review the pull request, try it on staging, merge it with a merge commit
# 3. From any clean checkout
node ops/scripts/release.mjs <version> --finish
```

- **`--prepare`** folds the fragments, sets the version, pushes `stage`, waits for CI and opens the pull request with its evidence. It can be run again
  after a stop. It refuses when the checkout is behind, a fragment is invalid, the dodd plugin changed without a [new version](#versions), or another release is open. While it runs, the git guard stops other agent sessions on this computer from merging into `stage`.
- **Four checks look at the install on this computer.** They only read it, except that the staging dashboard of `smoke` writes its run database and its serving record into the staging copy (`.dodd/`). The dry run runs them too.

  | Name | What it does |
  | --- | --- |
  | `doctor` | `doctor --quick` on the [staging copy](#dev-staging-and-prod) |
  | `upgrade-plan` | what an update of the installed core would do, and what would block it |
  | `smoke` | starts the staging dashboard from this checkout, loads two addresses and stops it; `--no-smoke` leaves it out |
  | `packs` | does each installed pack fit the new version |

- **Where the install is:** a checkout in `<org>/dev` finds it by itself. From any other checkout, name the workspace with `--ws` or `DODD_HOME`. The
  installed core is then `dodd-core` beside the workspace, and the staging copy is `<org>/dev/<name of the workspace>`. `--installed-core <folder>` and
  `--staging <folder>` name others.
- **No staging copy yet, and the core is a download:** clone the repository into `<org>/dev/dodd-core`. Then run
  `node ops/scripts/staging.mjs setup --org <org> --ws <workspace>` in the checkout you release from: it clones the packs into `<org>/dev/packages`.
  A pack that was downloaded too needs `--artifact <pack>` there. Then run the same command with `refresh` instead of `setup`.
- **A check that did not run** stands at the top of the output and of the pull request, with the reason. Put it right and run `--prepare` again: that
  writes the text anew. Nothing installed, or no packs, is no such check.
- **Pack compatibility** in its output lists each installed pack: compatible, incompatible, or not checked with the reason.
- **`--finish`** checks the merge and its CI, tags it, makes a draft of the GitHub release and opens `stage` again. The tag starts the
  [release workflow](#release-artifacts), which publishes the draft as its last step. `--finish` waits for that, 60 minutes or `--release-timeout <minutes>`.
- **If the release doesn't come out in that time,** `--finish` says what stands (the tag, the draft, which job is red or still waits) and how to go on. Run the
  same command again after the repair: it goes on from there, and leaves a published release as it is.
- **CI on the merge:** when the same content has passed the full CI already, `--finish` doesn't wait for the run on the merge and prints its address: look at it
  when it ends. If it turns red, the repair is the next patch version.
- **`--finish` refuses while a check did not run.** When you looked at it yourself, name it: `--accept-skipped smoke`, or several with commas.
- **A pull request from an older release script** does not say which checks ran. Before the merge, run `--prepare` again. After it, read its table
  "Evidence" and finish with `--accept-skipped doctor,upgrade-plan,smoke,packs`.
- **A mistake in a release** is fixed in the next one. A missing upgrade step can be added to the old `changelog/<version>.md`.
- `--gh-user <login>` picks the GitHub account for one release; else `DODD_GH_ACCOUNTS` does.
- A pack is released with its own `ops/release.mjs`, if it has one. [Check the packs](pack-batch.md) before a minor of the core.

## Release artifacts

Each release has the core ready to run for `win32-x64`, `linux-x64` and Macs, `darwin-arm64` (Apple silicon) and `darwin-x64` (Intel). If it was published
without files for Macs, its text says so:

| File | What it is |
| --- | --- |
| `dodd-core-<version>-<platform>.tar.gz` | The core with its dependencies and the built dashboard |
| `dodd-core-<version>-<platform>.dodd-release.json` | [The manifest](#the-manifest-dodd-releasejson) |
| `SHA256SUMS` | The sums of all files |
| An attestation per file | Proof that this workflow built it from this tag; GitHub keeps it |

The tag starts `.github/workflows/release-artifacts.yml`. It builds and tests on each system, attests the files, puts them into the draft and publishes it, 10
to 30 minutes after the tag, or later when a build waits for a Mac. Until then only maintainers see the release. A clone that updates with Git takes the tag
as soon as it is on `main`: it needs no files.

| What happened | What to do |
| --- | --- |
| A runner failed, or a Mac never came | **Re-run failed jobs** on that run, within 7 days. The jobs that passed are not built again. If that run was started `publish without Mac`, the release then has no files for Macs, and that can't be undone: see below |
| A build failed while a Mac's job still waits | That run can't publish any more. **Cancel workflow**, and when it has ended **Re-run failed jobs** |
| If the run is older than 7 days, its files are gone | Actions > release-artifacts > **Run workflow**, "Use workflow from" the tag, `publish`. It builds all again |
| No Mac comes at all | Actions > release-artifacts > **Run workflow**, "Use workflow from" the tag, `publish without Mac`. The release then has no files for Macs, and that can't be undone. Its text says so |
| The run to repeat, or to wait for, was started `publish without Mac`, or GitHub does not tell how it was started | It can publish a release without files for Macs, and that can't be undone. To publish with them, don't repeat it. If it still goes, end it first with **Cancel workflow**: it can publish before any other run, which then changes nothing. When it has ended, start a new run with `publish` |
| A newer run was cancelled while another still goes | Don't repeat the cancelled one; go on with the one that goes |
| A run is just ending with a red job | Give it a moment to end, then run `--finish` again: it says what can be repeated |
| The code or the scripts failed | Delete the draft and release the next patch. The tag stays |
| The run was stopped before its last step | **Re-run failed jobs**: nothing is public yet. Not if that run was, or may have been, started `publish without Mac`: see above |

The workflow publishes only a tag whose commit is on `main` and that has exactly one draft. It never changes a release that is out: a second run ends without
doing anything, so files for Macs can't be added later. Run by hand with `dry run`, it builds and tests and publishes nothing.

Build and check one yourself, on the platform it is for:

```sh
node ops/scripts/build-artifact.mjs --tag v<version> --out <dir> --allow-local-paths    # never publish this one
node ops/scripts/artifact-check.mjs --tag v<version> --tarball <dir>/<file>.tar.gz --into <new folder>
```

The same tree packs to the same bytes. Two builds still differ, because Next picks a new build id. What is left out is listed in `corePruneRules`
(`lib/release-artifact.mjs`).

### Verify a release by hand

Setup and updates do these checks by themselves. To do them yourself, in Bash with the [GitHub CLI](https://cli.github.com/):

```sh
gh release download v0.61.0 --repo Dodd-Zone/dodd \
  --pattern 'dodd-core-0.61.0-win32-x64.*' --pattern SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS
gh attestation verify dodd-core-0.61.0-win32-x64.tar.gz --repo Dodd-Zone/dodd \
  --signer-workflow Dodd-Zone/dodd/.github/workflows/release-artifacts.yml \
  --source-ref refs/tags/v0.61.0 --deny-self-hosted-runners
```

On a Mac use `shasum -a 256 --check --ignore-missing SHA256SUMS`. Verify the `.dodd-release.json` file the same way. Keep the workflow and the tag in the
command: `--repo` alone accepts files that another workflow made. The sums alone do not prove who made the files.

### The manifest `dodd-release.json`

Schema `dodd.release/1`: the repository, version, tag and commit, the platform and Node version of the build, and for each file its path, mode, size
and SHA-256. It also lists the links the installer creates (`links`), the native files a repair may replace (`native`) and what was left out (`pruned`).
`verifyTree` in `lib/release-artifact.mjs` compares a folder with it, offline.

### Pack release assets

A pack release has a tarball without a platform, its manifest and `SHA256SUMS`. `build-pack-artifact.mjs --dir <pack> --out <dir> --repo <owner/name>
--tag v<version> --commit <sha> --dist <file list>` makes them from committed files only; `--dry-run` rehearses it. `verifyPackAssets` in the same library
checks them, and `pack-artifact.selftest.mjs` is a complete example.

## Publishing to a release repo

To give someone Dodd without your repository's history, `node ops/scripts/publish-release.mjs <version>` (first with `--dry-run`) pushes each release as one
commit and one tag to the repositories in `release.publishRepos`. It leaves out the workflows, scans everything first, and never moves a published tag.
Start with an empty repository; `--finish` publishes later releases by itself.

## Dev, staging and prod

For working on Dodd on the machine where you use it. Prod takes only releases; changes are made and tried elsewhere.

```text
<org>/
  dodd/              your workspace                       http://localhost:38472
  dodd-core/         prod core, at a release; never edited
  packages/<pack>/   prod packs, at a release; never edited
  dev/
    dodd-core/       your clone, clean on main
    packages/<pack>/ clones of packs
    dodd/            staging: a copy of your workspace    http://localhost:38473
```

```sh
node ops/scripts/staging.mjs setup      # once: clone and install into dev/
node ops/scripts/staging.mjs refresh    # copy the workspace again; replaces the copy
node ops/scripts/staging.mjs start      # the dashboard of this checkout on the copy, without the scheduler
node ops/scripts/staging.mjs status     # which checkout is served, how old the copy is
```

`refresh` replaces the copy. The files named in its `staging-keep.txt` stay (one path per line), other new files at its top go to `.staging-dropped/`, and what
you changed deeper is gone. The copy has your `.env`, so a job you run there reaches the real services. Work in the real workspace, never in the copy.

### Where a core or pack change is made

In a worktree of the dev clone, so that several changes can go on at once:

```sh
git -C <dev clone> fetch origin
git -C <dev clone> worktree add --no-track -b feat/<slug> <worktrees>/<repo>/<slug> origin/stage
```

- A repository without `stage` uses `origin/main`.
- Run `pnpm install` and `node ops/scripts/ensure-native.mjs` (core only) in each worktree. The first push is `git push -u origin feat/<slug>`.
- Keep the agent's session in the workspace and let it use the worktree's full path.
- Remove the worktree after the merge with `dodd wt cleanup --yes` ([worktrees.md](worktrees.md)). It takes every finished worktree that
  `dodd wt create` made and that is old enough, and keeps unsaved work. One made with plain `git worktree add` it only lists: remove that
  one, or any without the pack, with `git worktree remove <path>`. That command deletes ignored files without asking, and on Windows it
  empties the folder that a link in the worktree points to: look for both first.

**Trying a worktree branch on staging:** run `node <worktree>/ops/scripts/staging.mjs start`, with `--pack <worktree of a pack>` if needed. One staging
dashboard runs at a time; `--replace` stops the other one. A checkout of another clone needs `--org <org> --copy <staging copy>`.

## Upgrading

**Update now** on System > Versions and updates, or from a terminal in the workspace:

```sh
dodd update --check      # what would change; changes nothing
dodd update              # does it at once, without asking; restarts the dashboard
dodd rollback            # what going back would do; --yes does it, after `dodd stop`. Migrations stay applied
```

From a core checkout: `node ops/scripts/upgrade.mjs --check`, then `node ops/scripts/upgrade.mjs --ws <workspace>`. `--to <version>` picks a release.

- **A failed update of a single checkout goes back** with `git reset --hard`. Files that you changed since the update looked and that this would take are copied to
  `<workspace>/.dodd/updates/kept/<transaction>/` first, and commits stay as `refs/dodd/kept/<transaction>`. So does a file that holds only the
  beginning of the new version: an update that was stopped can have cut it, or you. The end of the output names them, after `--recover` too.
- **Packs come along,** each to its newest release that works with the new core. A pack that has none stops the update and is named. Nothing moves
  down. A pack you adopted in the lock is never moved: install its new release and adopt that with `dodd packs lock`.
- **It refuses** when files were changed by hand or Git can't say whether they were, when a release does not contain your local commits, or when a process holds a file
  it must replace. It names what to do.
- **Afterwards** read the printed steps of each release, and restart open agent sessions when you want their new tools.
- **One pack alone:** `node ops/scripts/upgrade.mjs --ws <workspace> --only <pack id>`, or **Update** on the pack's row.

### Release artifacts from GitHub

An install made by `dodd setup` downloads releases. Each file is checked before it is unpacked: the tag is on `main`, the digests fit, and with a
signed-in `gh` the attestation too. For an update without `gh`, GitHub's public list of attestations must name the file, the release workflow, the tag and its commit (`listed`; the signature isn't checked). Offline, or when the list has a form that Dodd doesn't know, it is `not-checked`, and only the release's own sums tie the bytes to the repository.
GitHub allows 60 requests an hour without a sign-in. To only fetch and check:

```sh
node ops/scripts/fetch-release.mjs --org <org> [--tag v<version>] [--from <folder>]
```

### The update transaction

| Phase | Dashboard | What happens |
| --- | --- | --- |
| prepare | runs | Installs the new release beside the old one and tests it |
| commit | stopped | Switches the links and the pack lock, runs migrations, checks. Any failure undoes all of it |
| finalize | runs | Saves the result and removes releases nothing uses |

If the new dashboard does not start in time, or does not show its pages, the update goes back by itself. After the start it asks
for one page (`/update-check`), which needs the page frame and reads nothing itself, and waits for it up to three minutes, or a minute and a half when the server has ended. The
version before is asked the same after the way back; if it shows no page either, the update says so and ends there. What fails
only in the browser is not seen, and neither is a restart of your own (`upgrade.mjs` by hand starts no dashboard). Ctrl+C or a closed terminal ends it in order:
before the switch nothing was stopped, after it the version before comes back and its dashboard starts. (On Windows the running step ends first.)

After a crash or a power cut the next update says `txn-pending` and prints the command that finishes it. `dodd doctor` prints it too, and it works from
any folder. Run `dodd stop` first: recovery refuses while the dashboard runs, and names its port. (Only when the new version already runs and is good, leave it running: recovery asks it for the same page and then keeps the update.)

```sh
node <org>/dodd-core/ops/scripts/upgrade.mjs --recover --ws <workspace>          # what it would do
node <org>/dodd-core/ops/scripts/upgrade.mjs --recover --ws <workspace> --yes    # does it
```

If you changed a file in between, it stops and shows it; `--keep-changes` keeps yours. If the core's link is gone, run `recover.cmd` or `recover.sh`
in the update's journal folder. A rollback refuses a release folder that was changed; `versions.mjs rollback --reextract --yes` unpacks it again first.
Only one install or switch runs at a time (`versions/.install.lock`).

**Upgrade fault injection:** before a pull request that changes the update code, run `node ops/scripts/update-acceptance.mjs --faults`. It breaks an
update and a rollback at each step, on throwaway installs.

### Updating without closing sessions (the versions layout)

Each release has its own folder, and links point at the current one. Open sessions keep the release they started with.

```text
<org>/
  dodd-core            -> versions/dodd-core@<current>
  packages/<pack>      -> versions/<pack>@<current>
  versions/
    state.json         what is current and what came before
    <name>@<version>/  current and previous
    cache/             downloaded releases
```

`dodd setup` makes this layout. In a single checkout, an update refuses while an agent session uses its tools; `--stop-mcp` cuts those tools off until the session
is restarted. A single checkout changes over once, with the dashboard stopped:

```sh
node ops/scripts/versions.mjs status
node ops/scripts/versions.mjs adopt --ws <workspace> --yes
node ops/scripts/versions.mjs undo --yes        # back, while the -legacy folders exist
node ops/scripts/versions.mjs gc --yes          # remove releases nothing uses
```

- `gc --include-legacy` also deletes the `-legacy` folders. After that there is no `undo`.
- A second rollback right after the first is refused: it would go forward again. To go forward, update: `node ops/scripts/upgrade.mjs --ws <workspace> [--to <version>]`. `--to` never goes to an older
  version.

- `dodd packs add <org>/packages/<repo>` brings a pack's clone into the layout; `dodd packs install <id>` gets one from the catalog. Both show a preview
  without `--yes`.
- **For authors of tools:** an open session keeps the schemas it loaded. New tools and new optional fields are safe. Removing or renaming one needs an
  upgrade step.

## Workspace migrations

A change that existing workspaces need runs as a migration during the update.

```sh
node ops/scripts/migrate.mjs --ws <workspace>                 # what is pending
node ops/scripts/migrate.mjs --ws <workspace> --apply [<id>]  # run them; an id for one that needs your yes
node ops/scripts/migrate.mjs --ws <workspace> --skip <id>
node ops/scripts/migrate.mjs --ws <workspace> --revert <run>
```

If one fails, everything the run wrote is put back. **Writing one:** `migrations/NNNN-<slug>.mjs`, the next free number, 0022 or higher:

- It exports `id`, `title`, `detect(ctx)` and `apply(ctx)`, and `consent: true` when it changes something outside the workspace or a person must read
  a dry run first.
- `detect` only reads. It returns `{ needed: false }` (with a `note` when something was left alone on purpose), `{ needed: true, plan, writes }` or `{ manual }`. It is the truth: a workspace that was changed by hand
  must come out as not needed.
- `apply` writes only what `writes` declares, and only through `ctx` (`writeDoc`, `writeFile`, `remove`, `move`, `mkdir`), which keeps YAML comments and can undo.
- Test it in `migrations.selftest.mjs`: a workspace that needs it, one that has it, and a second run that changes nothing.

### Workspaces from before 0.60

0.60.0 is the first public release. An older workspace must have applied its migrations 0001 to 0020 with its old core (`migrate.mjs` says "Up to date"),
then change to a new install by hand, with the dashboard stopped. **Update now** cannot cross that border. `doctor.mjs` names what is missing.

## Checking an install

`node ops/scripts/doctor.mjs --ws <workspace>`, or `dodd doctor` for the same without the slow checks. It changes nothing ([maintenance.md](maintenance.md)).

## Without the remote

A PC without access to GitHub takes a release from a folder. Download the platform's two files and `SHA256SUMS` elsewhere,
[verify them](#verify-a-release-by-hand), copy the folder, then:

```sh
dodd setup --from <folder>                                                  # a new install
node ops/scripts/upgrade.mjs --ws <workspace> --from <folder>               # an installed one
```

The CLI has to get there too: `npm pack @dodd-zone/dodd` makes a file you can install. For a clone, `release.mjs <version> --finish --bundle <dir>` writes a
Git bundle, and `upgrade.mjs --from <bundle>` takes it.

### Connecting the remote

A clone without `origin` gets releases only as bundles. Connect it with `git remote add origin https://github.com/Dodd-Zone/dodd.git`.

## Two GitHub accounts

`DODD_GH_ACCOUNTS` ([configuration.md](configuration.md)) says which `gh` account Dodd uses for which owner. Commits and pushes follow your Git
configuration.
