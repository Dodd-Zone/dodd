# Shipping changes

One person can run Dodd on several PCs (a work laptop, a personal PC, later
installs other people use). Each install is a core checkout, optional packs, and a
workspace. The core is shared: every install runs the same released versions of
it. Workspace content and configuration stay with their install. Independently
versioned packs have their own repository, changelog and release tags; only
installs that opt into a pack receive its updates.

Each workspace names its install in `dodd.config.yaml`
([configuration.md](configuration.md)):

```yaml
instance:
  name: work        # lower-case id
  kind: work        # work | personal | shared
```

## Where a change goes

Ask these in order and stop at the first yes:

| # | Question | Where it goes |
| --- | --- | --- |
| 1 | Is it about another project's code or repo? | That repo, not Dodd |
| 2 | Is it knowledge: a fact, a gotcha, a how-to sessions should know? | A **lesson** (`docs/lessons.md`); `portable: true` when it is not tied to one install |
| 3 | Is it content: a mission, a note, a report, a task? | The **workspace**; never shipped |
| 4 | Does it name an org, a person, an internal host, a ticket project, or need org credentials? | That org's **pack**, or a personal pack for personal-only logic ([modules-and-packs.md](modules-and-packs.md)) |
| 5 | Is it a value for something generic: a schedule, a channel, a repo, a path? | **Workspace config** (`dodd.config.yaml`, module config, `.env`); the mechanism it configures goes in the core |
| 6 | Is it machinery any install could use: code, a schema, a job, a skill, an agent, a hook, a doc, a `CLAUDE.core.md` rule, a template, a launcher? | The **core** |

A change that spans rows is split: the mechanism goes in the core, the values and
the org parts stay local. Examples:
- **Job descriptions:** the `display.summary` field and its display on the jobs page went in the
  core; the summaries of an org's jobs went in its pack.
- **The browser launcher (`open.bat`):** it began as a launcher in one workspace,
  so other installs never got it. It belongs in the core, with a three-line stub
  in each workspace.
- **A gotcha about a tool:** a lesson, not code.

When the answer is unclear, ask the user in one line rather than guess.

## Delivery contract and acceptance evidence

Before implementation or release naming, record the requested outcome, the
core/pack/workspace/lesson owner of each part, target repository/account, package
identity separately from installation scope, and the user action that proves
completion. Reuse existing user direction and authorization; clarify only
material unknowns. Personal values belong in the workspace record, not shared
examples or public issues.

Acceptance records state the action, actual checkout/build and runtime/tool,
observed effect, reload/re-entry/persistence result where relevant, and remaining
unverified boundaries. Distinguish implemented, automatically tested, manually
observed, released and installed. A synthetic fixture, viewport or adapted tool
supports only the claim it exercises; test the actual public entry point and
relevant data shape before claiming that workflow works. Use a controlled local
copy or representative sanitized cases for private data; do not log its values.

Workspace-only content/config follows a local commit path without a core
release. A standalone pack follows the dev, PR, checks, merge, version/changelog,
tag and install flow in its own repository. It does not become a core dependency
or enable itself in other workspaces. Knowledge follows the lesson queue.
Pack issues/PRs target that pack's repository and use its documented checks;
core-specific pnpm suites and core migration paths apply to core changes only.

### Targeted local checks

From a core checkout with dependencies installed, use this command to run the
self-test groups that hosted CI selects for the same paths.

```sh
node ops/scripts/ci-local.mjs --changed
```

The default comparison is against `origin/stage`. Pass `--base <ref>` to
compare against `origin/<name>` (or `refs/remotes/origin/<name>`, resolved as
exactly that ref, so a tag or branch of the same name cannot stand in) or a
full 40-hex commit id; `HEAD`, `HEAD~n`, tags, branches, short ids and other
remotes are refused. The base commit is printed. A base equal to HEAD (a fresh
branch with uncommitted edits) or one ahead of HEAD (a branch behind a fetched
base) works: the paths come from the merge base to the working tree, uncommitted
and untracked files included. As for a pull request, the map is read at the base tip and the changed paths are
taken from the merge base, so a base that has moved on does not add its own
changes. Local selection compares the index against the merge base, then adds unstaged
edits and untracked files Git does not ignore. A rename includes both paths.
The command reports the selected groups and
skipped steps, runs typecheck and the applicable CI setup and self-tests, and
prints the total time. The groups are selected with the path map committed at
the base (`.github/path-map.json` at `--base`), never the working tree's, so
editing the map cannot narrow the local run; a base without a map selects every
group, and a change to a self-protected path (the map, its loader, the selector,
`ci.yml`) selects every group, as in CI. When the changed paths select no
self-tests, such as for a docs-only change, no self-test runs. After the steps
the command also runs the always-run checks: the leak scan, the changelog check
(`changelog-check.mjs --base <ref>`, committed changes only) and, with
`--pr-text <file>` (the PR title and body), the leak scan of that text as
`pr-text.yml` runs it. Add `--list` to preview the commands. Dashboard browser
end-to-end tests run separately in hosted CI and are omitted from the local replay.

### Platform and harness support

Record the support declaration for Dodd machinery in the task, brief or proposal
before editing. For each changed action or capability, identify the affected
Claude Code, Codex and Antigravity pairs on Windows, macOS and Linux (including
WSL). Group pairs with the same support. For each unsupported or partial pair,
state what fails, why, and the existing equivalent or proposed workaround.
List the source checks, fixtures or live runs you intend to use as evidence.

Reuse the owner's recorded direction for the scope, exceptions and workarounds.
When a material support choice is still open, record the decision before making
edits that depend on it. Keep install-specific values in the workspace record.
Use shareable references and generic examples in outward text.

Fill in the **Platform and harness support** section of the
[core PR template](../.github/pull_request_template.md) with a stable reference to
the pre-work record and results for the final PR head. State intended support
as **declared**, available registrations and enabled runners as **configured**,
results backed by source, fixtures or live runs as **observed**, and checks
still awaiting evidence as **pending**. Name the relevant commit, harness, OS
and architecture for each result. A source review or fixture only supports
the behavior it exercises. Record pack or workspace rollout in its own layer.
Unrelated workspace content edits follow the local path above.

### macOS CI

`ci.yml` runs a focused Node 26 check on hosted `macos-latest`. It records the
OS and Node architecture, installs from the frozen lockfile, loads native SQLite,
and tests setup, launcher ownership and ports, staging pack roots (pipeline
part 2) and the content index. It builds the dashboard once. The existing
`core-only-smoke.mjs --reuse-build` serves that build on loopback, checks
`/api/health`, pages and `/api/brief`, then stops the server and removes its
temporary workspace. The scheduler, MCP daemon and browser stay off.

Cite the run and revision in the support table. Without a run, macOS stays
**pending**. The [CLI install smoke](https://github.com/Dodd-Zone/dodd-cli/actions/workflows/install-smoke.yml)
checks published installation and Doctor separately.

- **`MACOS_CI`**, a repository variable, switches the job on. While it is `1`, the job
  runs for the release PR (head `stage`, in this repo, into `main`), pushes to `main`
  and every manual run. While it is unset (the default), the job is skipped and the
  `ci` workflow stays green. It never runs on feature PRs or pushes to `stage`.
  Setting or deleting it is a repository setting the owner or coordinator changes
  (`gh variable set MACOS_CI --repo Dodd-Zone/dodd --body 1`), not a PR.
- **Cost.** On this private repo a hosted macOS minute is billed at about 10 Linux
  minutes against the Actions allowance (about 2,000 a month on the Free plan).
  Once the repository is public, standard hosted runners, macOS included, are free
  and this cost no longer applies. Use the job duration from the run for the
  cost of this baseline. With `MACOS_CI=1` there is one run per release PR
  push and per push to `main`, plus each manual run.
  When the allowance runs out GitHub refuses every job, `release.mjs` included
  ([maintenance.md](maintenance.md), "CI cost and the runner").
- **One-off check of a branch without the variable:** a manual run with the `macos`
  input, `gh workflow run ci.yml --repo Dodd-Zone/dodd --ref <branch> -f macos=true`
  (or Actions > ci > Run workflow, tick `macos`). It also runs the full Linux suite on
  Node 24 and 26, as every manual run does. Link the run in the PR's support table.

### Repository-bound PR handoffs

Before opening a pull request, record the target repository, base, head and
publication owner. Check that the selected tool is bound to the intended
repository and that its account or connector can read it. If a private repository
returns 404, check connector installation and repository access separately from
the thread or tool's repository binding. Use an available supported route with
the required authorization and linking behavior; do not place credentials in a
handoff or diagnostic.

### Review tier classifier

`ops/scripts/review-tier.mjs` gives a diff its review tier from the changed paths,
with no model and no network beyond read-only `gh api` GETs. It only classifies. `council-status.mjs`
runs its `--pr` mode before it records a PASS (below); CI runs it through its self-test
(`review-tier.selftest.mjs`, in the `checks` job).

```
node ops/scripts/review-tier.mjs --base <ref> --head <ref> [--cwd <repo>]
node ops/scripts/review-tier.mjs --pr <n> --repo <owner/name>
```

It prints `{ tier, reasons[], files: [{ path, class, tier, rule }], source, floor, review, ci }`
(`review`: "Which review a change needs" below, left out with `--level-only`; `ci`: the CI groups the map selects).
`source` names the exact `baseSha`, `headSha` and `mergeBase` the result was
computed on. Exit 0 means classified; exit 2 means a usage, read or data error (an
unknown ref, a gh failure, an incomplete file list or tree, a file record with an
unknown status, a missing rename source or an invalid file mode) and nothing is
printed, so a gate that needs `T3` can never get one from a failure. The tier of a
diff is the highest tier of its files:

| Tier | Paths |
|---|---|
| T3 light | Only documentation (`docs/**` Markdown and images, `README.md`, `CHANGELOG.md`, `changelog/**`), verified test files (`*.selftest.*`, `*.test.*`, `*.spec.*`, `selftest.*`) and fixture data (`fixtures/**` JSON, text, CSV, Markdown or images), and pure visual CSS or an SVG under `docs/` |
| T1 critical | CI workflows and actions, package manifests, lockfiles and install config, `migrations/`, plugin manifests and hooks, `services/`, the dashboard's HTTP API and trust boundary (origin, CSP, access), the files of `packages/ui` that build HTML from data or judge an address, the task, lesson and state stores, the activation package, agent permission settings, a symlink, submodule, type change or execute-bit change on either side of the diff, and any code path whose name carries a write, permission, secret, process, upgrade, release, activation or hook word (`T1_TOKENS` in the script) |
| T2 standard | Everything else, including any path no rule names (unknown is T2), any other Markdown, test runners, helpers and configuration (`e2e/run.mjs`, `e2e/lib/`, `known-bugs.json`, fixture code, `*.acceptance.*`), and the instructions agents execute (`CLAUDE.md`, `AGENTS.md`, `SKILL.md`, prompts, `templates/`), which stay T2 even inside `fixtures/` or `docs/` |

**One exception: a manifest that only gets new exports is T2.** The `package.json` of a package with `"private": true` on both sides is T2 when all it does is
add `exports`: every old one is still there, unchanged and in the same order, and each new one names files of that package. Both texts are read. A changed,
moved or removed export, any other key, a new pattern (`*`), a new export for a name that an old pattern already gave, the root manifest, a new, deleted or
renamed manifest, and anything that cannot be read or is unclear stay T1.

**Spelling.** A path is classified as the file system would read it, and never lighter. The classifier drops `.` segments
(`ops/scripts/./review-tier.mjs` is `ops/scripts/review-tier.mjs`; `..`, empty segments and absolute paths are exit 2). The
`SELF_PROTECTED` list and the T1 place rules are matched **case-folded and Windows-tolerant** (`foldPath`: lower case, no `.` segment, no
alternate-data-stream suffix, no trailing dots or spaces), so `OPS/scripts/release.mjs` and `.GitHub/workflows/ci.yml` are T1, and the CI group
selector treats them as protected too. A T2 or T3 place stays case-sensitive: `DOCS/a.md` is T2, never T3, and an instruction file in
another case (`docs/claude.md`) is still an instruction. 8.3 short names (`REVIEW~1.MJS`) cannot be resolved by reading a string and are
not folded. Nothing here lowers a tier.

**Place tiers are data.** Which path is T1, T2 or T3 is the `tiers` list of `.github/path-map.json`
(first match wins, a path no rule names is T2; `except` removes a path from a rule), read through
`ops/scripts/lib/path-map.mjs`. The classifier keeps only invariants, and they can only raise a
tier whatever the map says: code is never T3, an instruction file is at least T2, CSS and SVG are
read as whole files, the `T1_TOKENS` path words apply, every path in `SELF_PROTECTED` (the map, its
loader, the classifier, the selector, `.github/**`, the council scripts) is T1, and a mode, symlink
or submodule change is T1. An invariant that lifts a tier lets the next one run, so a code file a
map calls T3 still meets the path words. The loader refuses an unknown tier, class or key, and a map that cannot be read is exit 2, never
a lighter tier. `tiers` must not be empty and the map text must not repeat a key (`JSON.parse`
would keep the last). In git mode the map is the classifier's own checkout's: a `--cwd` (or current folder) that
is another repository with a map of its own is refused. In `--pr` mode the classifier is this checkout's (the installed
core's) and the map is the one **committed at the PR's base commit**, read through the API (`source.map` says `base`): the
head's map is never read, so a PR cannot lighten its own tier by editing the map. A base with no map, a map that is not a regular
file, or a schema this code does not know is exit 2. The map sits under `.github/**`, so a change to it selects every CI group. `review-tier.selftest.mjs` pins the map to the code it replaced
(`fixtures/review-tier-legacy.mjs`) on every tracked path, and `fixtures/path-map-p004-run.mjs` is
the read-only run over the merged pull requests.

Code is never T3. Instruction paths are checked before any test or docs marker, and a
test counts only when its name says so or it is fixture data; a file in a test folder
that merely runs tests is T2. A CSS file or docs SVG is T3 only when its whole content
at the head, not just the added lines, loads nothing outside the repository and runs
nothing: `@import` and `url()` targets (also across lines, comments and escapes),
scripts, event handlers, external references and entity-encoded script URLs are
checked, and a file that is missing, binary, not UTF-8 or over 1 MiB is T2. File
modes are compared on both sides (base and head, deleted entries included), and each
GitHub file record is validated (known status, rename source, mode) before use. In pull request mode the changed paths are derived from the trees of the pinned merge base and head commits, and the pulls API file list is accepted only when it names exactly those paths once each (a duplicate, a missing or an extra path, or a status that disagrees exits 2); a blob counts as read only when its base64 is strict and its size matches the reported sizes. In git mode the diff ignores configuration that hides entries (`diff.ignoreSubmodules`, `submodule.*.ignore`, external diff drivers, `diff.renames`). The
self-test checks every tracked file of this checkout, that no production file imports
a test file, and one fixture per rule. A rename counts as the higher class of its old
and new path, so moving code into `docs/` stays T2. A diff with no files is T2.

**Rollback.** `--floor T2` (or `DODD_REVIEW_TIER_FLOOR=T2`) lifts every result to at
least T2; to switch T3 off for good, set `DEFAULT_FLOOR` in the script to `'T2'`.
A floor can raise a tier, never lower one. Run `node ops/scripts/review-tier.selftest.mjs`
after changing a rule.

### Which review a change needs

`review-tier.mjs --pr` also answers this, in `review: { needed, reasons[] }`:

| `needed` | When | What a PASS needs |
|---|---|---|
| `full` | A T1 file, an author who is not one of our own accounts, a fork, or a rule that is missing or cannot be used | two reviewers (two scores) |
| `one` | Everything else | one reviewer, one round |
| `none` | A small change (below) | no review where that is switched on, else one |

- **The rule comes from the base commit.** The limits and our own accounts are data in `.github/review-rule.json` (`lib/review-gate.mjs` reads them); the
  classifier is the one of the checkout that runs. A PR that changes the rule, the map or the code is judged by the old rule and is T1.
- **An error is never a lighter answer.** When GitHub does not answer, the command exits 2 and prints nothing; a rule that is missing at the base is `full`
  (merge `stage` into an older branch).
- **The whole PR counts**, against its base. A stacked PR counts with what is below it: `full` when anything between `stage` and its head is T1,
  else `one`. A PR that was stacked before, or whose branch was rewritten (a force push), is not small either.
- **The council's word stays:** when one commit of a PR got a FIX, a HOLD or a PASS, the PR is not small any more, whatever is pushed after it.
- **A small change** goes into `stage`, has no T1 file, at most 150 changed lines (documentation and changelog count too), and either a new check in a test or
  only documentation, tests and CSS. All its commits are from our own accounts. Tests may only be added to: a removed, moved or changed test line, or
  changed test data, needs a review, also when only tests change. In an existing test, the added lines must be whole statements, set nothing that they don't
  declare themselves, and hold no comment block and none of the words `return`, `skip`, `only`, `todo`, `exit`, `abort`, `kill`, `continue`, `break` and
  `throw`, not even in a text. This catches ordinary mistakes, not everything: that is why one in five small changes is looked at later.
- **Some places are never small** (`never` in the rule file): `ops/scripts/`, `packages/core-lib/` and `modules/updates/`, what steers tests and checks, folders and
  files whose name starts with a dot, texts that agents follow, and the dashboard's `route`, `proxy` and `middleware` files. The tests there follow the rule for tests.
- **What landed:** `node ops/scripts/council-report.mjs` (read-only) lists the last 60 merged PRs with the review each needed, and one in five of
  the small ones to look at later. That sample is chosen by the merge commit, so nobody knows it before the change lands.

### Small changes without a review

Off by default. With `councilSmallChanges: true` in the `updates` module config, the reporter job (`council-queue-reporter`) gives a small change its
`dodd/council` status after it judged the queue (`council-small.mjs`). The text is exactly `small change, no review needed pr=<n> base=stage@<sha>`; it never says
PASS, which stands for a review. The job posts it only when

- the PR is open, no draft, from this repository, and its head has no `dodd/council` status (a FIX or HOLD stays);
- `review-tier.mjs` answers `none`;
- no check on the head is running or red, `ci-summary`, `leak-scan` and `pr-text` succeeded, and the heavy jobs are attested as for the merge queue;
- the content check of the machine is clean for that head and base;
- head and base are the same when they are read again right before the post.

Any doubt or error posts nothing: the PR waits for a review, as before. The reasons are under `small` in the job's `last-run.json`, and
`small-changes.json` beside it holds the answers that need not be asked again. A PR that does not fit into the job's time waits for a later run. The queue accepts a PASS or exactly this text, and its own status names such PRs:
`merge group: council PASS on #7, #9 (no review needed: #9)`. The approval is not carried to a new head; the job judges the new head again.
To stop one, post a FIX. To stop all, switch the setting off; a status that is already posted keeps counting until its PR gets a FIX or a new commit.

### Evidence checker

`ops/scripts/evidence.mjs` records the checks an agent PR claims (`run`), builds the
evidence pack for the PR body (`build`) and verifies it (`check --pr <n|url>`: the pack
against the PR head and the hosted CI, failing closed; a cancelled run counts as a failure
unless a newer run of the same check on that head succeeded; a re-run of an older run is not
newer, so it does not excuse the cancelled one). `node ops/scripts/evidence.mjs selftest`
runs in the `checks` job (`ci-parallel-checks-scripts.mjs`). It reads GitHub only through
read-only `gh api` GETs and takes no workspace configuration.

## The life of a core change

The `dodd:ship` skill walks a session through these steps; the `dodd:admin` agent
follows it.

1. **Start current.** Run `node ops/scripts/upgrade.mjs --check` in the core: work
   on top of the latest release.
2. **Propose.** For anything bigger than a fix, open an issue on the core repo with
   the Proposal template (`.github/ISSUE_TEMPLATE/proposal.md`):
   - the problem and the evidence (session logs, failures);
   - the layer and why (the table above);
   - the design: what goes in the core, what stays local;
   - whether a workspace migration is needed;
   - which `docs/` pages change, and the test plan.

   Issues bypass the leak scan of the repo's files, so scan the text first:
   `node ops/scripts/leak-scan.mjs --text <file>` (`-` reads stdin). **Outward text
   names no absolute path:** a relative path, or one that starts at a placeholder
   (`<org>`, `<workspace>`, `<core>`, `<checkout>`, `<worktree>`, `<tmp>`, `<home>`,
   `<host>`, or `{work_instance}/x`), is fine. Text mode flags any drive-letter or
   UNC path without a placeholder segment (`abs-path`), `/Users/<n>` and `/home/<n>`
   (`user-path`), and this machine's home folder, account name in a path and host
   name (not in CI; `LEAK_SCAN_IDENTITY=0` drops those three). On a `work` install,
   a hit means rewrite it, not post it. The git guard blocks a `gh` call or
   commit message to Dodd-Zone/dodd that carries one ([lessons.md](lessons.md), "The git guard"). Ideas from session logs reach
   this step through the Proposals queue ("Ideas from sessions" below).
3. **Branch.** `feat/<slug>` or `fix/<slug>` (`chore/<slug>` for housekeeping),
   in a worktree of the dev clone made from a freshly fetched `origin/stage`
   ("Where a core or pack change is made" below). Every change, docs-only
   included, goes through a branch and a PR into `stage`; `main` takes nothing
   but release merges ("Releasing" below). A harness that names branches its own
   way (Codex's `codex/`, the Desktop app's `claude/`) is renamed to this rule
   before the push.
4. **Build it, to this definition of done:**
   - org and personal values come from config, never from code, prompts or
     examples;
   - `pnpm -r typecheck` and the self-tests pass (`maintenance.md`);
   - `node ops/scripts/leak-scan.mjs --untracked` is clean;
   - after the last commit and before every push, `node ops/scripts/leak-scan.mjs --push --require-denylist` is clean
     ("The scan before a push" below);
   - every `docs/` page the change touches is updated;
   - the PR adds a changelog fragment, `changelog/unreleased/<YYYY-MM-DD>-<slug>.md`
     ("Changelog fragments" below); anything an existing install must do by hand
     goes in its `## Upgrade steps`. A PR never edits `CHANGELOG.md` or
     `changelog/unreleased.md`;
   - a change an existing workspace needs (a config key, a `content.yaml` kind, a
     renamed file) is a migration, not an upgrade note ("Workspace migrations"
     below);
   - `node ops/scripts/doctor.mjs` learns to check anything new worth checking (a
     config key, a layout rule, a required file);
   - a renamed or removed name keeps working until the minor version after next,
     with fallbacks, so an install can update before it migrates.
5. **Pull request** into `stage`, the repo's default branch (`gh pr create` and
   `wt land` target it). CI runs the leak scan with the private denylist, the
   typecheck and the self-tests the changed paths select, on Node 26
   ([maintenance.md](maintenance.md), "CI cost and the runner"; the full suite on
   Node 24 and 26 runs on the merge train and on `stage`, "Merge train" below); `pr-text.yml` leak-scans the PR's title and body
   (`--text`) on every open, edit and push, since the file scan never sees them.
   `wt land` writes local paths in its body as placeholders. On pull requests into `stage` it also checks the
   changelog (`ops/scripts/changelog-check.mjs`): a change under `apps/`,
   `packages/`, `services/`, `plugins/`, `modules/`, `migrations/`, `ops/`,
   `templates/` or `CLAUDE.core.md` must add a valid changelog fragment (a known
   `type` and a non-empty `summary`); a fragment any PR adds must be valid. A PR
   that still adds a line under `## Unreleased` (opened before fragments) passes
   with a warning. The `skip-changelog` label passes a change no install needs
   to hear about. Merge
   with a merge commit (squash and rebase are disabled on the repo) when it passes
   and the maintainer approves. **PRs reach `stage` through the merge queue
   once it is live** ("Landing: merge queue" below; live on Dodd-Zone/dodd since 2026-12-19): the author turns on auto-merge
   when opening the PR and GitHub lands it once CI and the council have passed its exact head.
   `train.mjs land` ("Merge train", the way in until then and the fallback after) is the other way; nobody
   merges a PR into `stage` by hand. A PR into `main` fails CI unless it is
   the release PR ("Releasing").
6. **Release** when the changes should reach the other installs (below): a
   reviewed PR from `stage` into `main`.
7. **Upgrade** every other install (below).

A change made on any install follows the same path, because they all push to the
same core repo. Work on the PC that has the context, then upgrade the others.

### Council verdict as a commit status

The council records its verdict on a PR's exact head as the `dodd/council` commit
status, so a check can gate on it without reading text. The council coordinator runs
`node ops/scripts/council-status.mjs --repo <owner>/<name> --pr <n> --sha <head>
--state PASS|FIX|HOLD --tier T1 --scores "9/9/8" --round 1`: PASS posts success, FIX
failure, HOLD pending. The description carries the tier, the review it stands for (`full review` or `one review`), scores and round and ends with
the **binding** `pr=<n> base=stage@<40-hex base commit>`: the PR, the branch it targets and
the base commit the verdict was given against. The script then prints the head's combined
status (`gh api repos/<owner>/<name>/commits/<sha>/status` shows it too).

- It refuses unless `--sha` is the PR's current head and the PR is open, so a verdict never
  lands on a commit the council did not review; a new push gives the PR a new head with no
  status, which has to be reviewed again, unless it is a clean merge of `stage` (next point).
- **A PASS survives a clean merge of `stage`** (`council-carry.mjs`, run by the reporter job after the queue).
  When an approved PR only gets `stage` merged into it, the reporter posts the PASS on the new head by itself:
  `PASS T1 full review carried from <sha> pr=<n> base=stage@<sha>` (the review as the old PASS names it, if it does). The new head must be a commit with two parents: the
  first holds a trusted PASS for this PR, the second is a commit `refs/heads/stage` itself pointed at (on its first-parent
  chain; unfinished commits of merged branches don't count). Its tree must be exactly the one
  `git merge-tree --write-tree` gives for the two (no conflict, nothing added), and merged into the tip of `stage` it must
  give the same tree as the approved commit. A head that has any `dodd/council` status keeps it. To withdraw an approval,
  post the FIX on the approved commit too, or push a new commit: a FIX only on the merge commit is gone
  when the same merge is made again. A PR that changes `ci.yml`, or whose tier is heavier now than the one
  reviewed, is reviewed again, and so is a rebase, a squash or a conflict solved by hand. CI runs on the new head as always;
  the evidence pack stays the one of the reviewed commit, and
  so does the content check: the new head does not get one of its own yet. After a release, a merge of a `stage` commit from before it needs a review.
  When a lookup fails, nothing is posted and the next run tries again. The reasons are in the job's log and under
  `carries` in its `last-run.json`. The commits are fetched, never checked out, into
  `.dodd/cache/council-queue-reporter/repo.git`, which can be deleted at any time. It needs git 2.38 or newer.
- **A PASS is recorded only for a PR that targets `stage`** (the branch is not configurable).
  A stacked PR is reviewed against its lower layer; a PASS recorded then would approve the
  same commit once it is retargeted. Stacked PRs get their PASS status after they are retargeted
  to `stage` (`gh pr edit <pr> --base stage`), on the head that will land. FIX and HOLD are
  accepted on any base: they only block.
- **The gates enforce the binding**: a PASS counts only for that PR (a status copied to another
  head or PR does not), only when it was given against `stage`, and only when its base commit is
  part of the history the PR merges onto (`council-gate.mjs`, `train.mjs land`).
- **A PASS also needs the tier and the evidence** (`lib/council-pass.mjs`, both run as child processes of the
  checkout that runs `council-status`, never the PR's). The script computes the tier itself with
  `review-tier --pr` (the base commit's map, above) and puts it in the description (`PASS T1 full review ...`; `PASS T1 (computed T3)`
  when `--tier` is higher). It refuses a PASS when `--tier` is lighter than the computed tier, when a full review (also one asked for with `--tier T1`) names
  fewer than two scores ("Which review a change needs"; write two full scores as `10, 10`, since `10/10` can be read as one), when
  `evidence check --pr <n>` does not pass, when the evidence pack's tier is lighter than the computed tier, or when the PR's
  head or base moved while it checked (the PR is read again right before the post). A tier or evidence tool that cannot
  run is a refusal too. **When the PR changes `.github/workflows/ci.yml`**, the head's file must also pass the **base's** workflow lint
  (`lib/workflow-lint.mjs` of the checkout that runs the script, the map and the lint rules of the base commit, the file read at the
  head through the API): a PR's own `ci.yml` defines the `changes` job and the gates, so only a lint that is not the PR's can check them.
  **The content of the head must be clean too** ("Content check before a PASS" below). FIX and HOLD need none of it.
- If the status was posted but reading it back failed, the script says so and exits 3 (a
  failed POST exits 1).
- **Who posts it: the council GitHub App, a separate status-only app.** Anyone with write access can
  post any commit status, and a PR's own workflow can post one with `statuses: write`; so the script
  posts as a GitHub App, and the stage ruleset pins `dodd/council` to that app's id, so nothing but
  the app satisfies the check. **It must not be an app the authoring agents hold** (the app that
  an author-agent wrapper hands to every author is exactly that: an author could post its own PASS).
  The council app is created by the owner for this only: permissions "Commit statuses: Read and write"
  plus read-only "Pull requests", "Contents" and "Metadata", installed on the repository; its private
  key and token command live only on the machine of the council coordinator and the reporter, never in
  the author agents' environment. The machine is configured, with **no default** (an unset value
  refuses, nothing is guessed): `DODD_COUNCIL_APP_ID` (the app's id: what the ruleset pins),
  `DODD_COUNCIL_APP_BOT_ID` (the numeric user id of its bot account: the only creator whose success
  counts), `DODD_COUNCIL_APP_BOT` (the bot's login, `<slug>[bot]`, cross-checked with the id using the
  app's own token), `DODD_COUNCIL_APP_TOKEN_CMD` (a JSON array: the command that prints an
  installation token; the token is read from its output, handed to `gh` in the child's environment and
  never printed or put on a command line) and, optionally, `DODD_COUNCIL_AUTHOR_APP_ID` (the authoring
  agents' app id; the script and the reporter refuse when it equals the council app's id). A scheduled
  job gets the same from the module config of `updates` (`councilAppId`, `councilAppBotId`,
  `councilAppBot`, `councilAppTokenCommand`, `councilAuthorAppId`, `councilRepo`). Without them the
  script refuses and posts nothing; after posting it reads the status back and exits 3 unless its
  creator is the configured bot id. The gates trust a council success only when its creator's numeric
  user id is the configured bot id and the login is not `github-actions[bot]`; an unconfigured app trusts
  nobody. These are settings of the machine, not of the repository: no PR and no repository variable
  widens them. **What cannot be checked:** whether an author also holds the council app's key. Only the
  author-app-id comparison above is detected (cheaply, from configuration); the real guarantee is key
  custody, so do not put the council app's key or token command anywhere an author agent runs.
  **The configuration is verified, not just read:** before posting (and in `train.mjs land`) the app
  named by the bot login (`apps/<slug>`) must have the configured app id and the login must resolve to
  the configured bot id, so an app id of one app combined with another app's bot id (the authoring
  agents') is refused.
  **Threat model.** On a single machine every agent runs as the owner and could run the token command,
  so this does not isolate the owner's local agents from each other. What the separate status-only app
  buys: a leaked token can only write commit statuses (and read), the authoring app's token can no
  longer post a PASS that the ruleset accepts, and the pin names one app. The real control is that only
  the coordinator's reporter and `council-status.mjs` are configured with the token command: nothing
  else gets `DODD_COUNCIL_APP_TOKEN_CMD`.
- Only the coordinator posts it, after the council passed that head; the author never does.
  The PR body section stays the human record.

### The scan before a push

```bash
node ops/scripts/leak-scan.mjs --push --require-denylist
```

This is the scan to run before a push: it reads what the push would publish, not the files as they are now.

- **What is read:** every commit of the current branch that `origin/stage` does not have, with each content it gives a file, the file
  names, the message, the author and the committer; and the name of the branch. Uncommitted changes are not part of a push: `--untracked` reads them.
- **The base** is the branch of the remote as it was fetched last, never a local branch: that one can hold commits nobody has pushed.
  `--base <remote>/<branch>` names another one, `--base origin/main` in a repository without `stage`.
- **The rules** and `.leak-scan-allow.json` are those of the file scan. A file name or a branch name with a finding is not printed, nor is
  an address or the folder.
- **Only output with a line `[leak-scan] push:` counts.** Dodd up to 0.65.0 ignores `--push`, scans the files and says "clean" about those.
- **Exit:** 0 clean; 1 findings, no word list or an allowlist that is not valid; 2 not checked: an unknown argument, no base that can be
  read, no branch checked out, a commit or file that git cannot read, or more than the limits below.
- **After a finding** in an earlier commit a new commit does not help: rewrite the branch before the push.

### Content check before a PASS

`council-status.mjs` checks the commits of the PR up to its exact head and the name of its branch against the private word list of the
machine it runs on, and records a PASS only when the result is clean. The same check as a command:

```bash
node <core>/ops/scripts/council-scan.mjs --repo <owner>/<name> --pr <n> --sha <head>
```

It reads GitHub, posts nothing, and exits 0 (clean), 1 (found), 2 (usage) or 3 (not checked). Another script calls
`scanPullRequest({ repo, pr, head, env })` of `ops/scripts/lib/council-scan.mjs` and gets the saved result. The leak scan in
CI stays as it is.

- **Setting it up (once per machine that records a PASS).** Without these a PASS is refused, and the message names the missing one:
  - `LEAK_SCAN_DENYLIST_FILE`: the full path of the word list, a UTF-8 text file outside every repository, in the format the leak
    scan reads. Only this file counts here, not `LEAK_SCAN_DENYLIST` and not a list in a pack folder.
  - `LEAK_SCAN_DENYLIST_MIN_TERMS`: the number of words the list must at least have, so that a shortened list is noticed.
  - `DODD_HOME`: the workspace that keeps the results (a scheduled job uses its `DODD_WORKSPACE_ROOT`).
- **What is read:** every commit of the PR, with each content it gives a file, the file names, the message, the author and the committer;
  the files as they are at the head; the name of the head branch; title and body. For a release PR that is everything in `main..stage`. Of a merge commit only what
  somebody changed while merging is read, not the files it takes in from the target branch. A symlink is the path it names.
  Binary files are counted, not searched.
- **A listed word in the name of the head branch** ends as "not checked", because the merge writes the name into the history. The PR
  needs a branch with another name.
- **The PR is data.** Its commits are fetched as objects into an empty bare repository in the scratch folder and read with git
  plumbing: no checkout, hook, filter or submodule, and no git configuration but the check's own. The scanner is the checkout that runs
  it (use the installed core: a checkout that contains the head is refused). The allowlist is the `.leak-scan-allow.json` of the PR's
  base commit, and a PR that changes that file is reported as such.
- **"Not checked" is no approval.** A missing or short word list, another head, an answer or a file listing that is not complete, a
  failed fetch, and more than 20,000 file versions, 5,000 commits, 10 MB in a file, 300 MB together or two minutes all end that way. Contents
  are read in batches, so the memory does not grow with the PR. Only
  public repositories are supported: git gets no sign-in.
- **A result is used again** for the same head, base commit, word list and scanner. When only the title or body changed, only they are read again.
- **PRs from outside** (a fork, or an author who is not a member or collaborator): the outcome is only in the result file. The
  command prints the same text for every outcome, and the refusal of `council-status` does not say which one it was.

**The result file** is `<workspace>/.dodd/cache/council-scan/<owner>__<name>__<pr>.json` (lower case), one per PR, replaced by every
run. Its format is a contract for other local tools:

```json
{
  "schema": 1,
  "repo": "Dodd-Zone/dodd",
  "pr": 7,
  "head": "<40 hex>",
  "base": { "ref": "stage", "sha": "<40 hex>" },
  "text_sha256": "<64 hex>",
  "scanned_at": "2026-12-22T12:00:00.000Z",
  "scanner": "council-scan/2 core/0.65.0",
  "list": { "terms": 7, "modified": "2026-12-15T09:00:00.000Z" },
  "outside": false,
  "allowlist_changed": false,
  "counts": { "files": 12, "binary": 0, "commits": 3 },
  "verdict": "found",
  "reason": null,
  "findings": [{ "rule": "denylist", "file": "docs/a.md", "line": 12 }]
}
```

- `verdict` is `clean` (no findings), `found` (at least one) or `not-checked` (no findings, and `reason` is a code from `REASONS` in
  `lib/council-scan.mjs`; `base`, `text_sha256`, `list`, `allowlist_changed` and `counts` are then `null`, `outside` may be). `reason` is `null` otherwise.
- `text_sha256` is the SHA-256 of the title, a NUL byte and the body in UTF-8 (nothing for no body). `list` is the number of words and the
  modification time of the word list.
- `file` is the path in the repository, or a name that starts with `/`, which no path in git does: `/pr/title`, `/pr/body`,
  `/commit/<sha>/message`, `/commit/<sha>/people` (line 1 is the author, line 2 the committer), `/commit/<sha>/tree/<path>` (a content
  that this commit has and the head does not), or, for a file whose path has a listed word, `/file/<n>` (at the head: the n-th line of
  `git diff --name-only --no-renames <base sha>...<head>`) and `/commit/<sha>/file/<n>` (in this commit: the n-th line of
  `git diff-tree -c --root -r --no-commit-id --name-only --no-renames <sha>`). Line 0 is the path itself.
- `counts.files` counts every content of a path once, so a file that three commits change counts three times.
- At most 100 findings of files and commits and 100 of title and body are listed. No result holds a word, a masked word or its length.
- **A reader approves only when** the file parses, `schema` is 1, `repo` (in any letter case), `pr`, `head` and `base.ref` are the ones it is about to act on,
  `text_sha256` matches the current title and body, `verdict` is `clean` and `findings` is empty. No file, or anything else, is not checked.

### Landing: merge queue

A PR into `stage` lands by itself once two required checks are green on its exact
head; nobody runs a train. It is set up once by the repo admin (the app, the `stage` ruleset, the
repository's "Allow auto-merge" setting) and needs the reporter job running ("Setting it up").

> **The root of trust is outside the workflow.** In a `merge_group` run the job definitions come
> from the group's own `ci.yml`, and a PR's own workflow can post a plain `dodd/council` status,
> so any check that a workflow produces can be satisfied or removed by the PR it judges; the council
> does not enforce that changes to CI are reviewed, and nothing in the queue does. So the required
> `dodd/council` is **pinned to the council GitHub App** (the ruleset's `integration_id`, the
> separate status-only app of "Council verdict as a commit status", never the authoring agents' app)
> and posted by `ops/scripts/council-queue-reporter.mjs`, a scheduled Dodd job on the owner's
> machine that no PR can edit. `ci-summary` is pinned to GitHub Actions (15368). **Until the
> status-only app exists, the machine is configured with it and the reporter job is running, the
> ruleset must not be applied and landing stays on `train.mjs`** ("Merge train"), which checks the
> same council PASS itself.

1. **Open the PR and turn on auto-merge**: `gh pr merge <n> --repo <owner>/<name> --auto --merge`
   (the merge method is fixed by the queue, merge commit). The PR waits; GitHub
   puts it in the queue only when both required checks pass on its head. A stacked PR
   is retargeted to `stage` first ("Council verdict as a commit status").
2. **`ci-summary`** (an Actions job of `ci.yml`, the last one) is green when no CI
   job failed or was cancelled; a skipped job counts as passed, so a docs-only PR
   gets it too. GitHub can report a matrix as green when a leg was cancelled before a
   runner was assigned, so the job also reads the run's jobs
   (`ops/scripts/ci-summary.mjs`) and fails when a `checks` leg the run must have (Node 26 on a PR;
   24 and 26 otherwise) is missing or not success, or when a dashboard job the selected groups call for is
   missing, skipped or not success (`checks-dashboard`, `checks-dashboard-2`, `dashboard-e2e-1` to `-6` and `dashboard-e2e` for
   `dashboard`, `checks-dashboard-scripts` for `scripts`). Every new job of `ci.yml` goes into its `needs`.
   When GitHub can't be reached or answers with a 5xx, it asks again twice, within two minutes;
   a list that shows a red or missing job, and a 4xx, fail at once.
3. **`dodd/council`** is the commit status on the PR head that the council coordinator
   posts with `council-status.mjs` after the council passed that head ("Council verdict
   as a commit status" above). A new push gives the PR a new head with no status, so it
   waits for a new review (a clean merge of `stage` keeps the PASS, see there): the pin that `train.mjs` keeps as `<pr>@<sha>` is now the
   status itself. Only the app can post it (the ruleset pins the context to it), so a status from a
   PR's own workflow or from a user with write access never makes a PR eligible.
4. **The queue** (merge commit method, up to 5 groups built in parallel, group size 1 to 6,
   2 minutes of waiting, every entry of a group must be green: `grouping_strategy` ALLGREEN) builds
   each group on the tip of `stage` plus the groups ahead of it and runs `ci.yml` on that commit
   (the `merge_group` event, the full suite on Node 24 and 26 like a train). The queue then waits
   for the required `dodd/council` on that group commit, up to 60 minutes. **The reporter** posts
   it: each run lists the queue's groups (GraphQL `repository.mergeQueue`: base commit, head commit,
   pull request) and judges each one that has no status yet or for which something changed ("What the reporter remembers" below;
   `council-gate.mjs`, the same code as its diagnostic CLI) over
   the group's **first-parent chain** from its head to its base: each queue merge ("Merge pull
   request #n", parents = previous tip + the PR head that was merged) is an entry, and commits inside
   a PR's own history are never read. For each entry the PR must be open, its **current head must
   equal the head the group merged** (a push after the PASS fails the group: the commit that lands
   is the commit that was reviewed), and that head must carry `dodd/council` = success created by
   the app's bot, bound to that PR into `stage`, with its base commit in the history the entry
   merged onto. **Heavy-job attestation:** when the base classifier (`review-tier --pr`: the installed code over the
   map at the PR's base commit) selects *every* CI group for the PR (a self-protected path such as `ci.yml`,
   an unmapped path, a symlink or a mode change), every heavy job of the head's `ci.yml` run must have concluded
   `success` in the Actions API (`lib/ci-attest.mjs`): a PR that edits `ci.yml` defines its own gates and could have skipped
   them. The heavy jobs are the ones of the *base's* `ci.yml` (not in the map's `always`, not `ci-summary`; the `checks` Node 26
   leg), read from the newest `ci.yml` run **of that pull request** on the head. GitHub fills a run's `pull_requests` from the pull request as it is *now*,
   so that list alone proves nothing; the run must be a `pull_request` run of the pull request's own head branch and repository
   (the pull request must be from a branch of this repository, not a fork), list this pull request and no other, and have been created
   strictly after the pull request's base branch last changed (the latest `base_ref_changed` or `automatic_base_change_succeeded` event of its
   timeline: a retarget by hand, or by GitHub when the branch it was based on is deleted; a timeline that cannot be
   read fails closed). So another pull request's, another branch's, another event's or a fork's run on the same commit attests
   nothing, and a retargeted or stacked pull request needs a **push of a new commit, or a close and reopen**, after its retarget before council-status
   will attest it (a re-run keeps the run's old creation time, and the `pull_request` trigger does not fire on a retarget). The jobs must be
   those of the run's latest attempt, with exactly one job per name. A skipped, cancelled, failed, duplicated or missing job, an unfinished
   run or no run fails the group; a lookup that fails is a retry, but a base map this code cannot use (unknown schema, not a regular file)
   fails it, since retrying will not help. The PR numbers the commits name must be exactly the ones the queue lists for the
   group (every page of entries is read; a queue too long to read fails closed), because a merge
   commit's subject names a PR but nothing signs it. It posts `dodd/council` success on the group commit, or failure naming the PR (a
   chain that does not reach the base, a commit that is not a PR merge and a group with no PR
   fail too); on a PR head it posts only a carried PASS and, where it is switched on, the approval of a small change. A failed lookup posts nothing and the next run retries; a
   permanent one (HTTP 404 or 422 on the PR or on the verdict's base commit) fails the group. A status
   it already posted is not posted again, and a failure the app has already posted on the group is never
   flipped back to success by a second run (the status is read again right before posting); the reverse is allowed on
   purpose, since a council FIX or HOLD posted on a PR head after the group's success revokes it and failure must win
   while the group waits. It also posts no **failure** on a group commit that has already landed: after the status
   re-read it asks whether the commit is already in `stage`: it resolves the fully qualified `refs/heads/stage`
   to its tip SHA first (`git/ref/heads/stage`, so a tag named `stage` cannot stand in for the branch), then
   `compare <tip sha>...<group commit>` must be `behind` or `identical`. It then reports
   `landed` without a status (a PR that merged between the queue listing and the
   judge's own lookups no longer has a CI run that lists it as open, so judging it then would put a failure on a commit
   that landed correctly). Only that answer skips the post: a check that cannot be answered, or a group that is merely not
   listed any more, posts the failure anyway (the run record's row adds why the check failed),
   since failure wins while the group waits and holding a revocation back for a
   run could let the group land with a revoked PASS. A success skips the check. A merge in the few seconds between the
   check and the post can still leave a red status on a landed commit, which nothing reads. After
   posting, the creator must be the configured bot id; if it is not (the token belongs to another
   app) the run stops, records it and refuses to post again until the configuration changes, instead
   of looping. GitHub can need some seconds to show a new status, so it is looked for a few times (at most 30 seconds in a run); one that
   stays away is an error of that run only, and the next run judges the group again. To clear the stop after fixing the configuration, change it (the stop is keyed to the
   configuration) or delete `.dodd/cache/council-queue-reporter/last-run.json` in the workspace;
   `council-queue-reporter.mjs --dry-run` ignores the stop, posts nothing and does not touch that file. A failing group leaves the queue; GitHub rebuilds
   the groups behind it without it and the others merge. Run it every minute (the job is
   `council-queue-reporter` of the `updates` module, shipped disabled): the delay from the
   group commit to the status is one run, and CI takes longer anyway. The job shares the scheduler's
   serial job queue (one job at a time): in the same process a fire while another job runs waits
   in that queue and runs right after it, so the status can come later than one minute after the
   group commit, by as long as the job ahead takes. Only a lock held by another process (a manual run,
   a second dashboard) gives a `refused: run lock busy` record, and the sweep retries that slot. Keep long
   jobs out of the way; the queue's 60-minute check timeout is the bound. Every run, failed ones too, writes `.dodd/cache/council-queue-reporter/last-run.json`.

   **The time of a run.** The scheduler ends the job after two minutes (`timeoutMin`), wherever it is, so a run ends by itself after 105 seconds at most:
   - **Order:** first the groups whose posted success no longer holds by the listing (a pull request is closed, goes into
     another branch, has another head or has no PASS), then those where something else changed or the listing is not certain, then the groups without a status of the app, then all others. A group that an earlier run could not finish comes after the others of its kind.
   - **Limits:** a group is started only while there is time to judge it and post its status, and judging it may take 45 seconds; the last one may use all the time that is left. Every call waits at most
     as long as that time lasts. Approvals are carried, and small changes looked at, only when no group waits and 45 seconds are left.
   - **`waiting`:** the outcome of a group that the run did not reach, or that its end cut off. The next run goes on there. That is no failure, unless no run
     has finished the group for five minutes.
   - **The record while a run goes on:** `last-run.json` is written before each group too, and after the last one. It then has the groups of this run and in `unfinished` the time it
     began (null once a run ended), while `at`, `failed`, `error` and `fatal` are still those of the last run that ended; a failure of this run counts at once.
     So a slow run looks like the one before it, and when every run is ended from outside, `at` gets old.

   **What the reporter remembers** (`council-round.mjs`). A run asks GitHub one question for everything that can change: the queue, its
   pull requests with their approvals and CI runs, and the open pull requests whose head is a merge. When nothing changed since the last run, that
   is the only call, however long the queue is. The rest comes from `queue-memory.json` beside `last-run.json`:
   - **A judged group** is not judged again while the app's status on it is still the one from then and these are the same: the group commit,
     its base commit, the list of pull requests, and for each of them the state, head, base branch, base commit, number of base changes, the state, text and creator of
     its `dodd/council` status, and the CI runs of its head. Anything else is judged completely, so a withdrawn approval still turns a success into a
     failure in the next run.
   - **The tier** of a pull request, for its head, base branch and base commit.
   - **A refused carry**, for the head, its first parent, the approval there, the base commit and the tip of `stage`: every landing asks again.
   - **The identity of the council app**, for one hour.
   - **A posted status that GitHub did not show yet:** when it turns out later that another app created it, the job stops as described above.
   - **When a group was tried, and since when it waits**, for the order and the five minutes above.

   The memory only saves work that ends in "nothing to do". Before a status is posted, the approval, the head, the CI and the group's own status are read
   from GitHub as before. A lookup that failed, an answer with something missing and a CI that failed or is not finished are never remembered. The file is ignored as a
   whole when it is missing, damaged, or from another repository, app configuration or version of the code, and an entry is good for one day. It holds no
   token and can be deleted at any time. `--dry-run` neither reads nor writes it.
5. **The push to `stage`** is the group commit itself (the queue fast-forwards `stage`
   to what it tested). `ci-select.mjs` finds the passed `merge_group` run of that SHA and
   selects no self-test group; `release.mjs --prepare` reuses the same run. Any doubt
   runs the full suite.

**Trust boundary.** What a PR can change: its own workflows (`ci.yml` in a `merge_group` run
included), the variables and scripts they read, and any status they can post with their token.
What it cannot: the reporter (it runs from the installed core on the owner's machine, outside GitHub
Actions), the app's token (no workflow and no author agent holds it) and the ruleset (it pins `dodd/council` to the app).
So a PR that removes or rewrites a job still cannot make `dodd/council` green on its group
commit; at worst it changes what `ci-summary` reports, which is why `ci-summary` runs its
script from the base checkout and the ruleset pins it to GitHub Actions. An admin can still bypass
the ruleset (needed for `release.mjs`), and anyone who holds the app's token can post as it: keep the
token command on the owner's machine only.

**Setting it up.** Repository admin and the owner, once, in this order: (1) the owner creates the
separate status-only council GitHub App (Commit statuses R/W; Pull requests, Contents and Metadata
read-only) and installs it on the repository; no author agent gets its key; (2) the machine of the
reporter is configured with its app id, bot user id, bot login and token command ("Council verdict as a
commit status"), and a dry run (`council-queue-reporter.mjs --dry-run`) and one real status post as
the app check it; (3) the `council-queue-reporter` job is switched on in System > Jobs, with `jobs
plan` showing it; (4) "Allow auto-merge"; (5) only then the `stage` ruleset (merge queue,
`grouping_strategy` ALLGREEN, required checks `ci-summary` pinned to GitHub Actions 15368 and
`dodd/council` pinned to the status-only app's id: the reporter PR's evidence `stage-ruleset.json` has
the JSON with the app id left to fill in). **PRs that were open before the ruleset need a new head
and a fresh PASS**: their last run used the old `ci.yml` (no `ci-summary` job), and re-running CI alone
reuses that old file, so push a commit (or update the branch) to each, then have the council record the
PASS on the new head.

**Direct pushes and releases.** The ruleset lets repository admins bypass it (the
existing bypass, kept): `release.mjs` pushes its `Release x.y.z` commit to `stage` and
`train.mjs land` pushes `stage` directly, both as admin, unchanged. Pushes to
`main` and the release PR (`stage` into `main`) are outside the queue. A release
push waits for a quiet queue like any other direct push: release when none is waiting.

**On red.** A PR that fell out of the queue shows the failing run on the group
commit (the `ci` run on the `gh-readonly-queue/stage/...` branch). Fix it on the PR
head and have the council review the new head (a new `dodd/council` status), then
turn auto-merge on again. A group that fails only combined with another PR names
both in the run: fix the later one.

**Back to the train.** Remove the `merge_queue` and `required_status_checks` rules from
the `stage` ruleset (UI: Settings, Rules, Rulesets; or the API call that edits it),
and land with `train.mjs` as before. `ci.yml`'s `merge_group` trigger is then idle.
`train.mjs land` holds the council bar and cannot skip it: every member's pinned head must carry a
trusted `dodd/council` success (created by the council app's bot from the owner's machine
configuration; bound to that PR into `stage`; its base part of `stage`'s history).

### Merge train

The fallback to the merge queue above. When several PRs are ready, the maintainer
lands them together instead of one by one (each would run the full CI again on `stage`). `ops/scripts/train.mjs` keeps
no state of its own: the train branch `train/<n>` is the record. Each merge on it
is `Merge #<pr> (<sha>) into train/<n>` with a `Train-PR: <pr> <sha>` trailer, and
its base is the first commit below them.

1. `node ops/scripts/train.mjs create <n> --prs 12@<sha>,13@<sha>,...` starts from
   `origin/stage` and merges each PR head with `--no-ff`, in the given order, then
   pushes `train/<n>`. Every PR is pinned to the head its review passed
   (`<pr>@<sha>`; an unpinned one is refused); a PR whose head has moved, that is not open into `stage`, that is already in
   `stage` or that conflicts is refused by number. About six PRs per train.
2. The push to `train/**` runs the full `ci` workflow (every group, Node 24 and
   26). A newer push to the same train cancels the older run.
   `node ops/scripts/train.mjs status <n>` shows the members, whether `stage` has
   moved and the run (exit 0 passed, 1 failed, 3 not finished).
3. A failing member: `train.mjs drop <n> <pr>` rebuilds the train from the current
   `stage` without it (deleting the branch when none is left), and CI runs again.
4. `node ops/scripts/train.mjs land <n>` lands only when `stage` is still the
   train's base, every member is open at its pinned head and a full `ci` run passed
   on the train head (each command of the train's `ci.yml` in a passed step, as
   `release.mjs` checks). It also rebuilds base + the pinned merges and requires
   the train head's tree, so a train changed by hand is refused, and it names any
   CI command the train removes from `stage`'s `ci.yml`. It merges `train/<n>` into `stage` with a merge commit
   (`Merge train/<n>: #12, #13`, the same tree as the train head), pushes `stage`
   with a lease, deletes the train branch, and checks that GitHub marked every
   member merged. If `stage` moved, it refuses and prints the
   `create <n> --replace --prs ...` command that rebuilds the train on it.
5. The push to `stage` does not run the self-tests again: its `changes` job
   (`ci-select.mjs`) finds the passed full run of the train head, which has the
   same tree, and selects no group. Any doubt (no such run, a different tree, a
   failed lookup) runs the full suite. `release.mjs --prepare` reuses the same
   train run.

`--dry-run` does everything but the pushes. The git work happens in a temporary
detached worktree, so the checkout it runs in is never switched or changed. It
needs `git` and an authenticated `gh` with push rights to `stage`.

**On red.** `train.mjs status <n>` links the run. The failing job and step name the
self-test; the area it covers, or each member's own PR run (which ran that
self-test if the member touched its area), points to the member that broke it.
Either drop that member (`train.mjs drop <n> <pr>`) and land the rest, or have
it fixed: its author pushes the fix to the PR, it passes review again, and the
train is rebuilt with the new pin, `train.mjs create <n> --replace --prs
<pr>@<newsha>,...` (every other member keeps its pin). A red caused by two
members together shows up only on the train: drop one, and land it in the next
train once it is rebased.

**Stacked PRs.** A train member must be based on `stage`: `create` refuses a PR
whose base is another branch. Put the bottom of a stack in a train, or the whole
stack once each layer is retargeted (`gh pr edit <pr> --base stage`, in order,
bottom first; a higher layer already contains the lower ones, so list them
bottom first). After the train lands, retarget each remaining dependent PR to
`stage` with the same command; GitHub shows only its own commits from then on.

## Ideas from sessions

Ideas for Dodd come out of sessions, the way lessons do, and wait in a queue for a
person to say where they go.

1. **At the end of a session,** `dodd:session-summary` writes them into the
   interaction log's optional `improvement-candidates:` block. Each has a `title`,
   a `summary`, the `layer` (`core`, `pack`, `workspace`, `lesson` or `unsure`),
   `evidence` and an optional `detail` (at most 2,000 characters: the evidence, the
   concrete change and where, how to check it), which Review and the
   issue text show. `dodd:improve` and the weekly `dodd-improve-weekly` job write the
   same block into their reports. `lessons.mjs logs` validates it.
2. **The `proposals-intake` job** (node, daily 07:35, on by default, free) reads
   new logs and reports into `<state>/proposals/queue.json`. Logs come from every
   mission's session folders; a report is any session folder's `report.md` or a
   job report under `content/ops-runs/`.
   - An idea is known by its source and title (case, punctuation and spacing ignored).
     Reordering the source preserves prior reviews, and editing the idea's text in
     the log never queues it again: a match with an existing item of any status
     (pending, decided or done) counts as a mention, and intake creates, reopens
     and revises nothing. The item keeps its status and its first wording. Existing
     IDs, decisions and manually merged mentions are retained. Two ideas under one
     title in the same source stay two items (each item answers for one draft per run). (The lesson
     queue differs: an edited candidate there is a reviewable revision, admitted
     within the weekly budget, `docs/lessons.md`.)
   - Similar titles produce a possible-duplicate hint on a separate idea, rather
     than automatically collapsing different descriptions or a decided item.
   - Ideas that match an open issue in the core repo are marked (best effort,
     through `gh`). A failed lookup preserves the last-known hints and records
     the attempted and last-successful check times; Review says when a hint is old.
     The maintenance GitHub CLI runner bounds each call to 30 seconds. The lookup
     reads at most 200 open issues, so a hint is advice rather than proof of absence.
   - **Once per install,** `node ops/scripts/proposals.mjs intake --backfill` also
     imports the "Improvements" bullets of older session summaries.
   - Parse and candidate errors are shown by source in the run log. Valid entries are retained, the run exits nonzero, and failed source
     portions remain retryable. Backfill is not marked complete after a read failure.
     Both intake queues refuse corrupt existing state and serialize cooperating
     writers; see [Lessons](lessons.md), "The queue", for locks and recovery.
3. **On Review** (`/review?kind=proposal`), or with `ops/scripts/proposals.mjs`, each idea:
   - **becomes a core proposal:** an issue in the core repo, in the Proposal
     template's shape. Its text is leak-scanned first. On a `work` install a
     finding refuses it; elsewhere it needs a confirmation. The repo is
     `modules.dodd-improve.config.proposalsRepo`, else the core's `origin`. It
     is opened as the gh account `modules.dodd-improve.config.ghUser`, else the
     `DODD_GH_ACCOUNTS` account for the repo's
     owner. It fails closed: when gh has no token for that
     account nothing is posted and the page says which account to sign in
     (`gh auth login`); it never falls back to gh's active account.
     The attempt is written to the idea before `gh` runs. When its result is
     not known (no answer from GitHub, or the issue was opened and could not be
     recorded: that answer names its address), the next press posts nothing and
     asks you to look on GitHub first; it posts again only when you confirm it
     (`--again` on the command line);
   - **becomes a task** (a pack or workspace change);
   - **goes to the lesson queue** (knowledge, not machinery);
   - **is merged** into another idea, or **rejected**;
   - **is done:** it is already built (`proposals.mjs done <cid> --ref <pr|release>
     --note <how>`). An idea already sent to an issue or a task is marked done the
     same way once it lands; until then the History of Review lists it as "Sent as an
     issue" or "Made a task".

   Nothing is posted until a person presses the button or runs the command. The
   dashboard's `POST /api/proposals` `issue` action (and its `force` past a leak-scan
   finding) answers only the dashboard page's own same-origin request: curl, an
   agent's fetch or a script gets 403 `browser-only`. Every action takes an optional
   `expected` (a merge also `expectedInto`), the digest the idea was shown with;
   `preview` gives `expectedText`, and `issue` with it posts exactly that text. When
   the stored idea differs, the answer is 409 with a `reason` and nothing is done
   (docs/lessons.md, "A decision applies to what was shown").
4. **Suggestions.** `dodd:improve` reviews the queue and leaves a suggestion on
   each item it looked at: the action it recommends (`done`, `merge`, `issue`,
   `task`, `lesson`, `reject` or `keep`), a target for a merge, and why
   (`proposals.mjs suggest <cid> --action <a> --note <why>`, or `suggest --file`
   for a batch). Review shows it with its reason and makes the suggested choice the
   main one; for an idea that was sent, its History shows it above **Mark as done**.
   A suggestion decides nothing; a decision removes it.

A core proposal then follows "The life of a core change" from its step 3.

## Versions and the changelog

- **Versions** follow semver, set in the core's `package.json`:
  - **patch** (`0.2.1`): fixes;
  - **minor** (`0.3.0`): features, new config keys, workspace migrations;
  - **major**: a change an install cannot upgrade through without a migration that
    drops old names.
- **The changelog** (`CHANGELOG.md`) has one `## <version> (<date>)` section per
  release, newest first. What is merged and not yet released waits as
  fragments in `changelog/unreleased/` ("Changelog fragments", below);
  `release.mjs --prepare` writes it into the new section. `## Unreleased` (it may
  name the version it is heading for, `## Unreleased (0.3.0)`) holds only lines
  from before fragments, which the release folds in.
- **Release files:** each release has `changelog/<version>.md` with the details
  and the upgrade steps, assembled from the fragments ("Upgrade notes for other
  installs", below).
- **Upgrade notes:** a section's `### Upgrade notes` is its last block: a pointer
  to `changelog/<version>.md`, or `None.` (older sections hold the steps
  themselves). `upgrade.mjs` prints each release's steps after upgrading.
- **The plugin's own version** (`plugins/dodd/.claude-plugin/plugin.json`) is
  separate. It changes when the plugin does; `claude plugin list` shows it.
  `release` does not touch it.

### Release notes

The CHANGELOG is the detailed record. The GitHub release page is a short summary
that `release.mjs --finish` builds from the version's section
(`ops/scripts/lib/release-notes.mjs`; `--prepare` previews it in the release PR):

```markdown
<one-line summary>

### Highlights
- **<Name>:** <one line, the effect for the user>. (#NN)

### Changes
**Added**
- <short title> (#NN)

**Changed** / **Fixed** (the same; an empty group is left out)

### Upgrade notes
<the "## Upgrade steps" of changelog/<version>.md and a link to the file at the
tag; for a release without the file, the section's "### Upgrade notes"; or "None.">

### Pull requests
#NN · #NN · #NN (release)

**Full changelog:** vPREV...vTHIS · **Install:** Update now on System > Versions and updates (on 0.65.0 and earlier: Dodd status), or `node ops/scripts/upgrade.mjs`
```

To make that mechanical while the text stays hand-written, every entry of a
version's CHANGELOG section starts with a **tag** and a **short title**. A
changelog fragment ("Changelog fragments" below) writes it for you: its `type` is
the tag and its `summary` is the rest, so write the summary as
`<short title> — <full text>`:

```markdown
---
type: Added
summary: "Model/effort advisor: suggests a model or effort, never switches; off with `DODD_MODEL_ADVICE=0` — the full prose, as long as it needs (files, exports, self-tests)."
---
```

The release writes it as `- **Added:** Model/effort advisor: suggests ... — the full prose ...`.

- **Tag:** the fragment's `type`. `Added`, `Changed` and `Fixed` pick the group on the
  release page; `Security` is grouped with Fixed and `Removed` with Changed there.
- **Short title:** the text before ` — ` (an em dash with a space each side; ` -- `
  also works). The release page shows only the title, so write it as one plain line
  with the user-visible effect first: no file paths, function names or test counts
  (those stay in the full text after the dash). An off switch or config key may be
  named once when the user needs it.
- **`Summary:` and `Highlights:`** (optional lines at the top of a section) are not
  part of a fragment. A fragment-only release gets the generated summary (how many
  changes of each kind, or the single change's line) and no Highlights. Only a
  section that already carries them, from lines written under `## Unreleased`
  before fragments, keeps them: `Summary:` is the page's first line, and
  `Highlights:` is 2 to 4 hand-written bullets under it, ended by a blank line. A
  highlight whose bold name is an entry's title, or the part of it before a colon,
  gets that entry's PR number.
- **PR numbers** come from git: each PR's merge commit (`Merge pull request #NN`)
  or squash subject (`... (#NN)`) since the previous tag, matched to the line the
  PR added: the line its changelog fragment becomes, or a line it added under
  `## Unreleased`. A `(#NN)` written in an entry wins. The release PR (merged from
  `stage`) is listed last as `(release)`.
- **Untagged lines still work** (old `## Unreleased` lines): a line without a tag
  is `Changed` (a legacy `Fixed:` / `Fix:` / `Added:` prefix, or a `### Features` /
  `### Fixes` heading above it, picks its group), shown with its first sentence,
  cut to about 180 characters. A bold lead (`- **Stage release flow.** ...`) is its
  title. The changelog check warns about a new untagged line and does not fail.
- The annotated tag and the bundle's `UPGRADE.md` keep the full section.

### Changelog fragments

Parallel PRs used to conflict on the same lines of `CHANGELOG.md` and
`changelog/unreleased.md`. Now **each PR adds one new file**,
`changelog/unreleased/<YYYY-MM-DD>-<short-slug>.md`, and edits neither:

```markdown
---
type: Fixed # Added | Changed | Fixed | Security | Removed
summary: "Short title — what an install notices, in one line."
---

## What changed
Optional details for changelog/<version>.md.

## Upgrade steps
- **After:** Optional; the labels are Before, Automatic, After, Optional, Verify.
```

`changelog/unreleased/README.md` has the format: the file name, a quoted
`summary` when it has a `#`, and only the two headings. `changelog-check` fails a
PR that changes shipped code without adding a valid fragment (editing or renaming
an old one is not an entry), and any PR that adds, edits or renames an invalid
one; the `skip-changelog` label still passes a change no install needs to hear
about. It warns when a PR adds a fragment and also a line under `## Unreleased`
(listed twice at release). `release.mjs --prepare` reads every fragment (not `README.md`),
sorts them by type, then file name, and writes:

- `- **<type>:** <summary>` lines into the new version's `CHANGELOG.md` section,
  before its `### Upgrade notes` pointer;
- `changelog/<version>.md` from the `## What changed` sections and the
  `## Upgrade steps` merged by label (`None.` when no fragment has steps).

It folds in what the old convention left: the lines still under `## Unreleased`
stay in the section, and `changelog/unreleased.md` joins the release file (its
details, summary and steps). It then `git rm`s the fragments and
`unreleased.md` in the `Release <version>` commit; nothing re-creates the old
file. The result has the format `upgrade.mjs` and `publish-release.mjs` already
read. Without fragments `--prepare` behaves as before (the `unreleased.md`
route). The release page maps each PR from the merge commit that added its
fragment, and from `CHANGELOG.md` lines as before. That merge commit is a
`Merge pull request #NN from ...`, a squash subject ending `(#NN)`, or a
merge-train member `Merge #NN (<pin>) into train/<n>` (the train's landing on
`stage` is not a PR; its members are). Security entries are grouped
with Fixed, Removed with Changed, on the page.

### Upgrade notes for other installs

Every release says what another install must do for it: the migrations that run,
the config to set by hand, the jobs to enable, the restarts, and how to check it
worked. Write it **in the same PR as the change**, while you still know it.

- **Where:** your PR's changelog fragment (above): `## What changed` (the detail:
  what the change does, files, flags, PRs) and `## Upgrade steps`. The release
  merges every fragment's steps by label into `changelog/<version>.md`, in the
  shape of `changelog/_template.md`. (Before fragments the PRs shared
  `changelog/unreleased.md`; the release still folds in what it holds.)
- **The steps:** five bullets with these bold labels, in this order (sub-bullets
  are fine):

  ```markdown
  ## Upgrade steps

  - **Before:** what to do before upgrading (close sessions, hold a config key).
  - **Automatic:** what `upgrade.mjs` does by itself (migrations by id).
  - **After:** what to do by hand afterwards (commit a file, restart, enable a job).
  - **Optional:** what an install may turn on or off (env switches, profile keys).
  - **Verify:** how to see it worked (doctor, a page, a command).
  ```

  Write "nothing." for a label with nothing, or the single line `None.` for the
  whole section when an install has nothing to do.
- **Write it for another install:** `<core>`, `<workspace>` and `<pack>` instead
  of this machine's paths; conditional steps marked ("if you use Codex", "if a
  profile sets X"); no org-specific names in the core (the leak scan runs on it).
  No `###` headings inside the steps.
- **Think through:** migrations (and whether they ask), manual config, new or
  changed jobs and whether they are on by default, a dashboard restart (a
  `config.yaml` or scheduler change), hooks and MCP tools that need a session
  restart, new profile or config keys an older core would reject, env switches,
  and the check that shows it worked.
- **`release.mjs --prepare` refuses**, before anything changes (`--dry-run` says
  the same), when a fragment is invalid, or, with no fragments, when
  `changelog/unreleased.md` is missing, has no `## Upgrade steps`, or the steps
  are empty (comments only, or the template's `...`). `None.` passes. Missing or
  out-of-order labels are a warning (without fragments). With fragments the
  release commit writes `changelog/<version>.md` with a dated heading and removes
  the fragments; without them it renames `unreleased.md` to that file and writes
  a fresh one from the template. Either way it ends the dated CHANGELOG section
  with the pointer:

  ```markdown
  ### Upgrade notes

  See [`changelog/<version>.md`](<link at the tag>) for the steps (Before, Automatic, After, Optional, Verify).
  ```

  or `None.` when the steps are `None.` (a section that already has an
  `### Upgrade notes` block keeps it).
- **Why the CHANGELOG pointer:** every released `upgrade.mjs` reads
  `CHANGELOG.md` at the target tag and prints each section's `### Upgrade notes`
  under "Do these by hand", so an old install still sees where the steps are.
  From this convention on, `upgrade.mjs` reads `changelog/<v>.md` at the target
  tag itself and prints its steps, labelled `core <version>` or
  `<pack> <version>`, for the core and every pack; a release without the file
  falls back to the CHANGELOG block. The release page, the release PR and the
  bundle's `UPGRADE.md` show the same steps.
- **A miss:** tags never move, so a step forgotten in a release is fixed in the
  next one: write or correct `changelog/<old version>.md` and the old section's
  pointer (link it on `stage`, since the old tag lacks the file). Installs that
  upgrade past it read the corrected text from the new tag.

## Releasing

**Two branches.** `stage` is the default branch: every change lands there, by a
PR. `main` takes only releases: a PR from `stage` into `main`, titled
`Release x.y.z`, reviewed, validated and tested before it is merged with a merge
commit. Each `v<version>` tag is on such a merge, and prod checkouts take only
tags.

**Enforcement.** GitHub branch protection is not available on the repo's plan, so
the rule lives in our tooling:
- **CI:** `.github/workflows/release-pr.yml` fails every PR into `main` whose head
  is not this repo's `stage` or whose title is not `Release x.y.z`
  (`ops/scripts/release-pr-check.mjs`). The changelog check skips PRs into `main`
  (their section is already dated). CI runs on pushes to `stage` and `main`. macOS runs only while `MACOS_CI` is `1`, and then for the release PR and pushes to `main` ("macOS CI" above);
  the other triggers, the runners and the cancel rules are in
  `docs/maintenance.md`, "CI cost and the runner".
- **`release.mjs`:** the one-shot `release.mjs <version>` on `main` is retired
  (it prints the two steps below). `--finish` refuses unless `main` is the merged
  release PR with green CI.
- **The git guard** (`plugins/dodd/hooks/git-guard.mjs`) denies a `git push` that
  would update `main` of Dodd-Zone/dodd, from any checkout (`main`, `HEAD:main`,
  `x:refs/heads/main`, `:main`, `--all`, a bare push from `main`), and a push of a
  `v<X.Y.Z>` tag to it (`v1.2.3`, `refs/tags/v1.2.3`, `<src>:refs/tags/v1.2.3`,
  `tag v1.2.3`, `--tags`, `--follow-tags`, `--mirror`). That is stricter than "the
  tag is on `main`" on purpose: a release tag has one author, `release.mjs
  --finish`. Scripts that run git themselves are not seen by the guard: `--finish`,
  which pushes only the tag and `stage`, is the one path to a release.
- **A release tag must be on `main` (S-15).** `lib/releases.mjs` offers a `v<X.Y.Z>`
  tag as a release only when its commit is reachable from origin's `main`, in one
  place (`releaseTagState`) that `upgrade.mjs`, the release check, System > Versions
  and updates and doctor all read. `fetchTags` keeps origin's `main` in the private ref
  `refs/dodd/release-check/main` beside the tags (a release folder gains no
  `origin/*` branch). A tag that fails is listed as ignored, with why; with an
  origin but no `main` fetched yet nothing is offered until the next fetch.
  When the private ref exists it is authoritative; an older `origin/main` cannot
  authorize a tag it excludes. `release.mjs --finish --bundle` puts `main` in the
  bundle for `upgrade.mjs --from`; bundles without that ref are refused.
- **wt:** the dodd-core profile's `baseRef: origin/stage`, so `wt create` branches
  from `stage` and `wt land` opens the PR into `stage` ([worktrees.md](worktrees.md)).

**0. Write the upgrade notes for other installs.** Read the fragments in
`changelog/unreleased/` on `stage` (and `changelog/unreleased.md`, while it
holds entries): every merged PR should have added its details and steps. Fill the
gaps, check each step against the code, and settle the `## Upgrade steps` (or
`None.`) by editing those fragments in a PR into `stage` before preparing (a PR
that changes only fragments touches no shipped path, so it needs no new fragment of
its own; "Upgrade notes for other
installs" above has the shape and what to think through).

**1. Prepare,** in a checkout of `stage` (a worktree of the dev clone, installed):

```bash
git -C <dev clone> fetch origin
git -C <dev clone> worktree add <wtRoot>/dodd-core/release-0.22.0 stage
pnpm install --frozen-lockfile                     # in that worktree
node ops/scripts/release.mjs 0.22.0 --prepare --dry-run
node ops/scripts/release.mjs 0.22.0 --prepare
```

The script must run on the branch `stage` itself, not on a branch made from it.
`worktree add ... stage` fails when another worktree already has `stage` checked
out (`git -C <dev clone> worktree list` shows it): use that one.

Preparation and its dry run report **pack compatibility** for the proposed core version.
The dry run uses the checked `stage` HEAD before the version bump. The PR uses
the actual release commit. Neither needs the future core tag. To check a
specific source, pass `--dir <stage checkout> --candidate-ref <ref>`. The ref
must resolve to that checkout's HEAD at the start of preparation.
`--ws <workspace>` selects the workspace for pack evidence only. Otherwise
prepare uses the same workspace discovery as the release lock below.

The preview uses the updater's selection and range checks on installed packs
and locally known release tags, without fetching packs. A missing compatible
release means none is known locally. Refresh release data before concluding
that one must be published. An incompatible adopted pin stays blocked even
when a newer tag fits. Disabled packs are omitted. No prod core, no workspace
configuration or no enabled packs leave evidence absent. A pack without a tested
range cannot establish readiness.

**Not checked** means there is something to check and it could not be checked: a
`.git` that git cannot read, an unfinished or damaged download, a core or pack
folder that is neither a checkout nor a downloaded release, a link that leads
nowhere, or a module folder that is missing, cannot be listed or holds no module.
A pack in a folder of a checkout counts as the checkout's. The row says `NOT
CHECKED` with the reason and is never `ok`; the release PR says so above the
evidence, and `--prepare` and its dry run say so in their output. Like all
evidence, it does not stop the release.

A **downloaded release** (a folder with `dodd-release.json` and its install
receipt, without `.git`) is checked against these two, not with git. A changed,
added or missing file fails the check (for a pack, the `*.log` files and
`__pycache__` folders that a job writes do not count, as in the pack gate). So
does a pack whose manifest and `package.json` name different versions. The prod
core's commit is the one its manifest names.

The local output names the packs. The PR numbers them and lists installed and
selected versions, source, tested core range and result without repository
addresses. These findings inform review. They do not prevent opening the PR
or replace the updater's checkout, launch, provenance and transaction checks.

It refuses unless the checkout is on `stage`, clean and level with `origin/stage`
(it names the fix); the version is above `package.json`'s; there is something to
release (a valid fragment, or content under `## Unreleased`); without fragments,
`changelog/unreleased.md` has filled `## Upgrade steps` (`None.` counts);
the tag is new; and `stage` contains `main` (a `main` that moved on is
brought into `stage` by a PR first). Then it takes the **release lock**, in two
layers:
- **GitHub (both PCs):** it refuses when a PR `stage` -> `main` for another version
  is open, naming it (`another stage -> main PR is open: #71 "Release 0.22.1"`).
  It never edits or retitles that PR (two sessions once both prepared 0.19.0 that
  way). An open PR with this version's title is a rerun and resumes. The check runs
  again before the PR step, since another PR may open during the CI wait.
- **This machine:** it takes `<workspace>/.dodd/locks/release-<owner>-<name>.json`
  with exactly one winner (hard link of a complete temp file; a stale lock is
  renamed to a tombstone in `locks/old/` by one taker at a time, through a
  `.takeover` guard, and taken again). The record names the
  version, session (`CLAUDE_CODE_SESSION_ID`, or `--session <id>`), pid, host,
  start time and phase: `checks` (nothing changed yet), `pushed`, `pr-open`. A
  second `--prepare` refuses and names the holder. A lock whose process is gone is
  taken over when it is the same version (a rerun), or another version that stopped
  before its PR opened; in `pr-open` it holds while that PR is open or merged but
  not finished, and is freed by the tag or a closed PR. The same session rerunning
  the same version always resumes. A failure in phase `checks` gives the lock back.
  The workspace is `DODD_HOME`, else the org layout's prod workspace; with neither,
  this layer is skipped with a warning. `--dry-run` only reports whether the lock
  is free or held, and by whom.
- Taking the lock appends a `release.hold` notice to
  `<workspace>/.dodd/notices/<YYYY-MM>.jsonl` ("hold merges into `stage`"), and
  `--finish` appends `release.done` (an aborted prepare writes `release.done` with
  `aborted: true`). The release PR's checklist states the hold for merges made in
  the GitHub UI. Between the two PCs the window before the PR opens stays covered
  by git only: `--prepare` pushes `stage` without force, and the version gate
  refuses a version that is not higher.

Then, in order:
1. it runs the leak scan with `--untracked --require-denylist` and makes one
   attempt to find passing CI for the exact checked-out `HEAD`. Reuse requires
   a completed, successful push run of `.github/workflows/ci.yml` on `stage`
   in which successful jobs for that commit (`checks`, `checks-scripts`,
   `checks-dashboard`, `checks-dashboard-2` and `checks-dashboard-scripts` run in parallel) together ran each command in the local replay.
   When `HEAD` is a merge-train landing (`Merge train/<n>: ...` with the same tree
   as its second parent, the train head) or a train head itself, a passed push run
   of that train head on `train/<n>`, checked the same way, counts too ("Merge
   train" above). The run lookup and, if needed, the job lookup each have a five-second
   limit. Missing, pending, failed or incomplete evidence starts the local
   typecheck and self-tests immediately, including in a dry run. The local
   replay uses the same commands as `node ops/scripts/ci-local.mjs`.
2. sets the version in `package.json`, dates the changelog section, commits
   `Release <version>` on `stage` and pushes `stage`;
3. waits for CI on that commit (`--ci-timeout <minutes>`, default 45); it must pass;
4. gathers the evidence that does not block (local paths in it become `<org>`,
   `<checkout>`, `<tmp>`, `<home>` and the host name `<host>`, through
   `packages/core-lib/src/redact-local.mjs`; the finished PR body is then
   leak-scanned with the text rules, and a finding stops it before any `gh` call;
   `--finish` does the same for the release notes and tag text before the tag
   push): `doctor.mjs --quick` on the staging
   workspace copy; what upgrading the prod checkout would do (its version, the
   release sections and upgrade notes in between) and what would block it (changes,
   commits the release does not contain; a single checkout off `main`; in the
   versions layout, a release folder not detached exactly at `v<its version>`;
   a downloaded release that differs from its manifest, sits outside the versions
   layout or is not built from the tag of its version),
   read-only; and a smoke check of
   the staging dashboard started from this checkout (`staging.mjs start --core`,
   `/status` and `/api/brief`, then stopped by its pid). Each is skipped, with the
   reason, when there is nothing to check (no staging copy, no `node_modules`,
   port 38473 busy: it never replaces someone else's dashboard; `--no-smoke`);
5. opens the PR `stage` -> `main` titled `Release <version>` (or refreshes the body
   of the open one with that title), with the evidence, the commits since the last release, the upgrade notes,
   a preview of the GitHub release notes and a checklist (review, test on staging, approve, merge with a merge commit,
   then `--finish`) as its body, assigned to the `gh` account, and prints its URL.
   The preview and PR changelog use the written, dated release section, including
   folded fragments and any legacy Unreleased entries, on both fresh and resumed
   prepares.

A rerun picks up where it stopped. When `HEAD` is already `Release <version>`,
prepare checks that commit before pushing it if needed. An unpublished release
commit without passing CI for its own SHA runs the local suite. Prepare waits
for CI on the release commit again after a slow or flaky run. Re-run a flaky job
on GitHub first. When CI on the release commit fails for a real reason, the fix
goes into `stage` by a PR and the next patch version is
prepared: `package.json` already says the failed version, which stays dated in the
changelog but is never tagged. `--dry-run` runs the checks and prints the plan,
changing nothing.

The prepare timing summary reports the local denylist scan, CI lookup and any
local replay, release commit, stage push, release CI wait, evidence collection
and release PR creation or update. Reused checks report only the time to
verify the exact-stage CI evidence. A resumed prepare reports a skipped push
when the commit is already on remote stage. The evidence timing lists the
outcomes of Doctor, the prod plan and smoke separately. A prepare dry run
still times the denylist scan and verification and marks the later phases
skipped.

**2. Review.** The maintainer reads the diff and the evidence, tries it on staging
(`staging.mjs refresh`, then `start --core <the stage checkout>`), approves, and
merges with **Create a merge commit** (not squash or rebase: `main` keeps the
reviewed commits, and `--finish` checks for the merge).

**3. Finish,** after the merge, from any clean checkout of the core (the same
`stage` worktree is fine):

```bash
node ops/scripts/release.mjs 0.22.0 --finish --dry-run
node ops/scripts/release.mjs 0.22.0 --finish
```

It fetches and refuses unless `origin/main`'s tip is a merge commit whose second
parent is the `stage` commit `Release <version>`, with the same content (so `main`
took nothing that is not on `stage`), `package.json` at that version, and CI passed.
CI on the merge tests that same content once more, so a run that is still going there
is not waited for when all of this is true of the release commit: every `ci` run on it
passed, one of them the release PR's, and its push to `stage` ran every command. The
script then prints the address of the run on the merge: look at it when it ends. A run
on the merge that has failed stops the release either way, and a rerun of one is waited
for. When the run on the merge turns red after the tag, the release is already out: the
repair goes into the next patch version. Otherwise the script waits for the run on the
merge. Then it tags the merge `v<version>` (annotated, the changelog
section as its message), pushes the tag, removes this version's local release lock
and writes `release.done` (a lock of another version is left alone), and makes the
GitHub release: title
`Dodd <version>`, the release notes ("Release notes" above) as its notes, marked Latest
(`gh release create v<version> --verify-tag --latest`; edited when it exists, so a
rerun is safe). If that fails, the tag stays pushed and the script prints the exact
`gh` command to rerun (the notes file is kept for it). Last, it fast-forwards
`origin/stage` to `main`, so the two match again. When `stage` took a merge after
the release commit it cannot fast-forward: the script says to bring `main` into
`stage` with a PR (`--base stage --head main`, merged with a merge commit) and
exits 1, the tag and GitHub release done. `--bundle <dir>` also writes a bundle
for a PC without the remote ("Without the remote").

**What publishing the release triggers.** Creating the GitHub release publishes it,
and that starts `.github/workflows/release-artifacts.yml` ("The release workflow"
below): it builds, checks and smokes the release artifacts on Windows, Linux and
macOS, then attests them and uploads them, their manifests and `SHA256SUMS` to the
release, about 10 to 30 minutes later. `--finish` itself is unchanged and does not
wait for it; it publishes the release only after `main` holds the tag's commit, so
the workflow's on-`main` check passes. Any token starts it, a person's or a GitHub
App installation's (`gh release create` as `--finish` runs it), except a workflow's
own `GITHUB_TOKEN`. Editing an existing release (a `--finish` rerun) does not start
it. Check the release's assets, not only the run's colour: a run whose `darwin-arm64`
build got no runner can show as failed although Windows and Linux were published. When a
required platform (`win32-x64`, `linux-x64`) fails the release has no assets. Git installs
are not affected. `dodd update` lists only releases that carry
this platform's artifact, so installed releases do not see it. A new install does:
`npx @dodd-zone/dodd@latest setup` takes the latest release and fails (`no-asset`)
while that release has no files, unless you pass `--tag <previous release>`:
- **A runner or network flake:** **Re-run failed jobs** on that run, within 7 days
  (the passed platforms' files are kept that long).
- **A failure in the workflow or the scripts themselves:** a re-run uses the tag
  commit's files, and a manual run never publishes, so fix it in a PR and release
  the next patch version.

The finish timing summary reports the CI wait on the merge commit and the
publication phase, from tagging through the GitHub release, any configured
snapshot publication, stage synchronization and the optional bundle. A finish
dry run checks CI the same way and marks publication skipped. Both summaries use
monotonic elapsed time, include the run outcome and total from the start of
preconditions, and omit phases the run could not reach after an error.
Compare runs with the same mode and scope, including any wait done in a
separate dry run.

Prod then picks the release up as before: Update now on System > Versions and updates, or
`upgrade.mjs`. The pack's `ops/release.mjs` makes its GitHub release the same way,
titled `dodd-acme <version>`, with the same release notes format and convention.

**Which account `gh` runs as.** Every `gh` call of the release (the CI checks, the
release PR and the GitHub release) runs as one account, settled before anything changes:
`--gh-user <login>` if given, else the owner's entry in `DODD_GH_ACCOUNTS`
([configuration.md](configuration.md)), else a `GH_TOKEN` already set, else `gh`'s
active account. The run prints which, before the checks. A named account whose
token `gh auth token --user` cannot give, or whose token signs in as someone else,
stops the release there; it never falls back to the active account. The token is
passed in the environment, never printed. When the core's remote belongs to a
personal account and `gh`'s active account is a work one, set
`DODD_GH_ACCOUNTS=<owner>=<personal login>` once for the user (the workspace's
`CLAUDE.md` names the login), or pass `--gh-user <personal login>` to each release.
The generated PR shows a portable finish command. If you selected an account
explicitly, use the continuation printed locally by `--prepare` or supply the
account override when running `--finish`.

## Release artifacts

A release artifact is the core ready to run on one platform, without git, pnpm or a
build on the user's machine: the tag's files, the production `node_modules` and the
built dashboard (`.next`), in one tarball with a manifest of every file. Releases are
built for `win32-x64`, `linux-x64` and `darwin-arm64` (macOS unverified) by the
release workflow (below). `npx @dodd-zone/dodd@latest setup` installs one
([setup.md](setup.md#install)), and `dodd update` replaces it with the next release's
([The update transaction](#the-update-transaction-v052)). Git clones stay the
contributors' install.

**What each release publishes** (the release workflow uploads them to the GitHub
release):

| Asset | What it is |
| --- | --- |
| `dodd-core-<version>-<platform>-<arch>.tar.gz`, one per platform: `win32-x64`, `linux-x64`, and `darwin-arm64` when its build ran | The artifact. |
| `dodd-core-<version>-<platform>-<arch>.dodd-release.json`, one per platform | Its [manifest](#the-manifest-dodd-releasejson-schema-doddrelease1): every file with its SHA-256, and the links to create. The same bytes as `dodd-release.json` inside the tarball. |
| `SHA256SUMS` | One line for each of the files above (six with macOS, four without). |
| An attestation for each of those files | Sigstore build provenance: the file's digest was built by `release-artifacts.yml` in `Dodd-Zone/dodd` at the release tag. GitHub keeps it; `gh attestation verify` reads it. |

[Verify a release by hand](#verify-a-release-by-hand) shows how to check them
yourself; installs and updates do the same checks.

**Build one** on the platform it is for: it always builds for the machine it runs on
(the install and the native binaries are per OS, so there is no cross-build):

```bash
node ops/scripts/build-artifact.mjs --tag v0.61.0 --out <dir>
```

To test it on a personal machine, add `--allow-local-paths` (the local-path check
below refuses such a build otherwise), and never publish what it builds.
`dodd update --from <dir>` and the CLI's `setup --from <dir>` take the `--out` folder.

It works from the tag in `--repo` (default: this checkout), never from the working
tree, and refuses when `package.json` at the tag carries another version or a
`NEXT_PUBLIC_*` variable is set (Next would bake it into the build). The export
ignores `core.autocrlf`, so files keep the line endings they were committed with. It
works in `<tmp>/dodd-artifact/<version>-<platform>-<arch>` (`--work` for another
folder; it must be empty, and is deleted afterwards unless `--keep-work`). The name
is fixed so the paths Next bakes into the bundles stay the same from build to build on
one machine. There it:

1. exports the tag (`git archive`) into a build tree, installs it
   (`pnpm install --frozen-lockfile`, hoisted linker) and runs `next build`
   (`--skip-typecheck` when CI has already typechecked);
2. exports the tag again into the ship tree, installs production dependencies only
   (`--prod`, hoisted: a flat `node_modules` whose only links are the `@dodd/*`
   workspace packages), runs `ensure-native`, and copies the build's `.next` without
   `cache/`;
3. prunes, checks for the build machine's paths (below), writes `dodd-release.json`
   into the tree and packs it.

Into `--out` it writes the tarball `dodd-core-<version>-<platform>-<arch>.tar.gz`,
the same manifest as `dodd-core-<version>-<platform>-<arch>.dodd-release.json` (one
per platform, since each lists its own files) and `<tarball>.sha256`, two
`SHA256SUMS` lines (the tarball and the manifest asset); it prints them last. `--no-install --no-build` makes a
tree-only artifact (the self-test uses it); `--dry-run` only names the artifact.

**What is pruned** (`corePruneRules` in `lib/release-artifact.mjs`, the one place to
change it):

| Rule | Paths | Why |
| --- | --- | --- |
| `workflows` | `.github/workflows` | CI only |
| `e2e` | `apps/control-plane/e2e` | browser tests |
| `next-cache` | `apps/control-plane/.next/cache` | build cache |
| `next-trace` | `apps/control-plane/.next/trace` | the build's trace: timestamps and the build folder's paths |
| `next-route-cache` | `apps/control-plane/.next/server/route-cache` | copies a dashboard run before packing leaves there; the prerendered files ship in `server/app` |
| `pnpm-state` | `node_modules/.modules.yaml`, `node_modules/.pnpm` | pnpm's install state: the build machine's store and folder paths and a timestamp; nothing reads it at run time |
| `next-swc` | `**/node_modules/@next/swc-*` | the Next compiler (about 140 MB): needed only to build or for `next dev`. `--keep-swc` keeps the one for this platform. |

**The tarball is reproducible.** The same tree always gives the same tar stream, and
with the same Node (its zlib) the same `.tar.gz` bytes: entries sorted by path (byte order), files only (no folder or link
entries), every mtime the tag commit's time, modes `0644` or `0755` (an execute bit,
or a `#!` first line on Windows), uid and gid 0 with no user names, ustar headers
with a PAX `path` record for long or non-ASCII paths, and gzip level 9 with mtime 0
and the OS byte set to 255. `release-artifact.selftest.mjs` builds two fixture trees
written in different orders with different mtimes, and runs the CLI twice on a
fixture repo, and compares the bytes.

Reproducible means "the same tree packs to the same bytes", not "two builds give the
same tree": `next build` picks a new `BUILD_ID` each time.

**The build machine's paths.** Next writes the build folder's absolute path into
hundreds of files of `.next` (`required-server-files.json`, every page and route
bundle's `resolvedPagePath`, the client reference manifests). On a release runner
that is a neutral runner path; on a personal machine it holds the user name. So
before packing, the builder searches every shipped file's raw bytes, binaries
included (a native module built on the machine embeds its build path), as UTF-8 and as
UTF-16LE, and refuses when one contains this machine's home folder, the user name as a
folder (`/<user>/` or `\<user>\`) or the work folder, in any of the spellings a
bundle uses (either slash, JSON-escaped backslashes, lower case). It names the files
and the kind of path, never the path itself. The check is skipped when `CI=true`
(the release workflow) and with `--allow-local-paths`, which is for testing an
artifact locally (the build prints a line saying it was skipped): never publish one
built that way.

**Links are not in the tarball.** The manifest lists them, and the installer creates
each one (a junction for a folder on Windows, a relative symlink elsewhere;
`createLink`). A build refuses a link that is broken or points outside the tree.

**Installing from a tarball** (`fetchRelease` in `lib/release-fetch.mjs` does the
checks up to `readTar` and the manifest comparison; `prepareArtifactVersion` in
`lib/versions.mjs` does the rest) goes in this order: check the tarball's SHA-256 against `SHA256SUMS` (and its
attestation) before reading a byte of it; gunzip it with zlib's `maxOutputLength` set
(gunzip runs before `readTar`'s limits can apply); `readTar` it, which throws on
anything malformed (a size that is not octal, an entry past the end of the data or
over the limits in `TAR_LIMITS`, a bad PAX record or a PAX `size` record, a missing
end-of-archive marker); `writeEntries` into a new, empty folder, which first refuses
unsafe (`..`, drive, `:`), duplicate and case-only-different paths and a payload
named `.dodd-release-receipt.json` in any case. Then check that the manifest asset
hashes to its `SHA256SUMS` line and equals the `dodd-release.json` inside the
tarball byte for byte, before trusting its links: only then `createLink` each
manifest link, and last `verifyTree`.

**Check a built artifact** the way an install will read it (the order above, without
the attestation):

```bash
node ops/scripts/artifact-check.mjs --tag v0.61.0 --tarball <dir>/dodd-core-0.61.0-win32-x64.tar.gz --into <new folder>
node <new folder>/ops/scripts/core-only-smoke.mjs --core <new folder>
```

`artifact-check.mjs` checks the tarball and the manifest asset against their
`SHA256SUMS` lines (`--sums <file>`, default the `<tarball>.sha256` beside it),
extracts into the new folder, and checks that the `dodd-release.json` inside is the
asset, is for `--tag` (its `tag` and `version`) and was built for this platform. Then
it creates the links, runs `verifyTree` with the manifest pinned, and last runs the
MCP smoke (`smokeMcp`) against a throwaway copy of the artifact's
`templates/workspace` (`--no-mcp` skips it). It leaves the folder for
`core-only-smoke.mjs --core`, which starts it and checks health, every page and
doctor's integrity row (docs/setup.md).

### The release workflow

`.github/workflows/release-artifacts.yml` makes the artifacts of every core release.

- **When:** a GitHub release is published (`release.mjs --finish` creates it;
  "Releasing" above).
- **Tag** (one job): settles the tag and its commit for every other job. A release's
  tag must still be at the release event's commit and must be on `main`
  (`refs/remotes/origin/main`, named in full so a tag called `origin/main` cannot
  stand in for it), or nothing is built. Each build refuses to start when the tag now
  resolves to another commit, and Sums refuses a manifest whose `tag` or `commit`
  differs. So a tag moved after the check, followed by "Re-run failed jobs", cannot
  mix in a platform built from an unchecked commit.
- **Build** (one job per platform, Node 24: `windows-latest`, `ubuntu-latest`,
  `macos-latest`): The bundled better-sqlite3 binary matches the minimum supported
  Node ABI so a clean Node 24 install can use `--from` offline. On Node 26,
  `ensure-native` may need to download a matching binary as before. The job runs
  `build-artifact.mjs --tag <tag> --skip-typecheck` (the release
  commit's CI typechecked it), then `artifact-check.mjs --tag <tag>` and the
  extracted artifact's own `core-only-smoke.mjs --core`. Each job hands over exactly
  its three files: the tarball, the manifest and the tarball's `.sha256`. macOS is not
  gated on `MACOS_CI`: hosted runners are free on this public repo.
- **Required and optional platforms:** `win32-x64` and `linux-x64` are required.
  `darwin-arm64` is optional, because GitHub's macOS arm64 runners are often
  unavailable (a job that never gets a runner is cancelled). When its build fails or
  gets no runner, the release ships without it, with a warning, and a Mac install
  finds no artifact for that release (`dodd update` lists only releases that carry this
  platform's files). Re-running the `build (darwin-arm64)` job on that run adds it
  later, within 7 days: `sums` reuses the Windows and Linux files of the first attempt,
  which are kept that long. "Re-run all jobs" rebuilds everything; a required platform
  that fails in that attempt can be filled from the earlier attempt's file of the same
  tag and commit, which passed every check then.
- **Sums:** once the required platforms passed, one job downloads each built
  platform's files by name into a folder of their own. It refuses any other file, and
  a `.sha256` that lists anything but that platform's tarball and manifest. It checks
  them, and combines their lines into `SHA256SUMS`. A failed required platform means
  no assets at all.
- **Publish** (release only): checks it holds exactly the built assets (both required
  platforms, and `darwin-arm64`'s pair only when it was built) and `SHA256SUMS`, and
  that they match. It attests every asset listed in `SHA256SUMS`
  (`actions/attest-build-provenance`, Sigstore build provenance), then uploads them
  by name with `gh release upload --clobber`, so a re-run replaces a partial
  upload, and `SHA256SUMS` last.
- **Verify a downloaded asset:** [Verify a release by hand](#verify-a-release-by-hand)
  below.
- **Dry run:** a pull request that changes the workflow, `build-artifact.mjs`,
  `artifact-check.mjs`, `lib/release-artifact.mjs` or `core-only-smoke.mjs` runs it
  as a check; any branch can run it by hand: Actions > release-artifacts > Run
  workflow, or `gh workflow run release-artifacts.yml --repo Dodd-Zone/dodd --ref
  <branch> [-f tag=v<X.Y.Z>]`. Tag, Build and Sums run as above, with artifact names
  starting `dryrun-`; Publish is skipped. A given `tag` that is not on `main` gets a
  warning. With no `tag`, it builds the run's own commit under a tag
  `v<package.json version>` made in each runner and never pushed. A tag from before
  this workflow cannot pass: its own smoke has no `--core`.
- **Permissions:** the workflow grants nothing by default. Tag, Build and Sums can
  only read; Publish alone has `contents: write`, `id-token: write` (the signing
  certificate) and `attestations: write`, and checks out no code. Actions are pinned
  by commit SHA, with the version in a comment, and use no caches. No secrets: the
  job token does it all. The organization's and repository's Actions settings must
  not cap the token below these job-level permissions. When they restrict which
  actions may run, they must allow `actions/*` and `pnpm/action-setup`.
- **Who can make a release tag:** anyone who can push a `v*` tag and publish a
  release could start a release run. The on-`main` and same-commit checks limit the
  damage. A tag ruleset on the repository closes it: for `v*` tags, it blocks
  creation, update (a force-move) and deletion for everyone but release maintainers.

### Verify a release by hand

The install and the update check every release they take. To check one yourself,
for example before copying it to a PC without access to GitHub, download the
platform's files and `SHA256SUMS`, check the sums, then the attestation (with the
[GitHub CLI](https://cli.github.com), signed in):

```bash
gh release download v0.61.0 --repo Dodd-Zone/dodd \
  --pattern 'dodd-core-0.61.0-win32-x64.*' --pattern SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS
gh attestation verify dodd-core-0.61.0-win32-x64.tar.gz --repo Dodd-Zone/dodd \
  --signer-workflow Dodd-Zone/dodd/.github/workflows/release-artifacts.yml \
  --source-ref refs/tags/v0.61.0 --deny-self-hosted-runners
```

`sha256sum` comes with Git for Windows' Bash; on a Mac, use `shasum -a 256 --check
--ignore-missing SHA256SUMS`. The attestation check pins the repository, this
workflow, the tag and GitHub-hosted runners: `--repo` alone also accepts an
attestation made by any other workflow or ref of the repository. Run it on the
`.dodd-release.json` as well when you want the manifest's attestation too.
`fetch-release.mjs --cache <dir> --from <folder>` (or `--org <org>` in place of
`--cache`) then runs the install's own checks on the folder without installing
anything ([Release artifacts from
GitHub](#release-artifacts-from-github)).

### The manifest, `dodd-release.json` (schema `dodd.release/1`)

| Key | Value |
| --- | --- |
| `schema` | `"dodd.release/1"` |
| `kind` | `"core"` or `"pack"` |
| `name` | the artifact's base name: `dodd-core`, or `dodd-pack-<id>` |
| `repo` | `owner/name` of the source repository, `Dodd-Zone/dodd` for the core |
| `version`, `tag`, `commit` | `X.Y.Z`, `vX.Y.Z` and the tag's full commit SHA |
| `sourceDateEpoch` | the commit time in seconds; every tar entry's mtime |
| `platform`, `arch` | Node's `process.platform` and `process.arch` of the build, or both `null` for a platform-neutral pack |
| `node` | `{ version, abi }` of the Node that built it (`process.versions.modules`), or `null` for a pack |
| `buildId` | the dashboard's Next `BUILD_ID` (letters, digits, `_`, `-`; at most 64), or `null` |
| `artifact` | the tarball's file name, `<name>-<version>[-<platform>-<arch>].tar.gz` |
| `links` | `[{ path, target, type }]`: `target` relative to the link's folder (some `../` steps, then names), `type` `dir` or `file`. No link sits inside another link or points at or through one. |
| `native` | the files a native-module repair (`ensure-native`) may replace: every `*.node` file |
| `pruned` | `[{ rule, paths }]`: what each prune rule removed |
| `files` | `[{ path, mode, size, sha256 }]`, sorted by path; `mode` is `"0644"` or `"0755"` |
| `totals` | `{ files, bytes }` over `files` |

Paths are relative with forward slashes and no `.`, `..`, drive or `:` (on Windows a
`:` would name an NTFS alternate data stream). `files` holds every
file of the tree except `dodd-release.json` itself and the installer's receipt
`.dodd-release-receipt.json`. Readers ignore keys they do not know; a change that
breaks a reader bumps the schema to `dodd.release/2`. The same file is used by pack
artifacts (`kind: "pack"`).

**Checking a tree against it.** `verifyTree(dir, manifest, options)` in
`lib/release-artifact.mjs` re-hashes every file, offline, and reports missing, extra
and changed files (content, and mode off Windows), extra empty folders, and missing,
wrong or extra links. Two options come from the installer's receipt:
`manifestSha256` pins the tree's own `dodd-release.json` (a replaced manifest is then
caught; without it the file is `not-checked`), and `repaired` (`{ path: sha256 }`)
lists the native binaries `ensure-native` replaced: a changed file listed in `native`
passes only when it hashes to its entry. `validateManifest` checks the schema alone.
The library also reads tar (`readTar`, `writeEntries`), so nothing depends on a
system `tar`.

### Pack release assets

Run `node ops/scripts/pack-artifact.selftest.mjs` for a local example with
synthetic tags, an offline fetch, extraction and checks after tampering. A
maintainer with an exact HTTPS checkout, fetched tags and `origin/main` can run
the following from a core with its dependencies installed. Supply the reviewed
event commit and CI result. The parent of the new output folder must exist.

```sh
node ops/scripts/build-pack-artifact.mjs --dir ../dodd-pack-github --out ../assets \
  --repo Dodd-Zone/dodd-pack-github --tag v1.2.3 --commit "$EVENT_SHA" --dist "$DIST"
```

The version above is illustrative. Add `--dry-run` to rehearse an untagged HEAD
at its declared version. This skips only the local tag and main ancestry checks.
Neither mode publishes. Only Git blobs enter the archive. Dirty checkout files,
filters, generated folders and local dependencies cannot supply bytes. The
producer requires the catalog mapping, exact origin, HEAD and release identity.
For bundled packs `--dist` is the lowercase SHA-256 of compact UTF-8 JSON
`[[relativePath,sha256],...]` with no final newline, from a **fresh build** on
the pack's release core. Paths below `dist/` use slash separators and byte
order. An omitted, different or obsolete file changes the digest. Omit the
option for source-only packs.

For the example, `SHA256SUMS` contains exactly two lowercase SHA-256 lines,
two spaces before the name and LF after each line, in this order.

1. `dodd-pack-github-1.2.3.tar.gz`
2. `dodd-pack-github-1.2.3.dodd-release.json`

The sidecar equals the embedded `dodd-release.json` byte for byte. The table
above applies with `kind: "pack"`, `name: "dodd-pack-github"`,
`repo: "Dodd-Zone/dodd-pack-github"`, `tag: "v1.2.3"`, the peeled commit
and its timestamp. Platform, arch, node and buildId are null. Links, native
and pruned are empty. The file list covers all tracked regular files, including
source, docs and committed bundles. Modes come from Git plus the shared
shebang rule. The pack path policy in `lib/pack-artifact.mjs` rejects unknown
roots, hidden state, nonportable paths, aliases and special entries. Both
packed and expanded sizes are capped at 64 MiB and the sidecar at 1 MiB.

#### Consumer handoff

Resolve the catalog source, stable published release, tag commit and main
ancestry independently. A checksum or local fixture alone cannot establish
origin. Use the existing fetcher's `platform: null, arch: null`, canonical
GitHub URLs and API digests. Its default signer targets the core workflow.
Supply a pack-specific attestation verifier before online use. For example,
the [reusable workflow is the signer](https://cli.github.com/manual/gh_attestation_verify).

```sh
gh attestation verify "$ARCHIVE" --repo Dodd-Zone/dodd-pack-github \
  --signer-workflow Dodd-Zone/.github/.github/workflows/pack-release.yml \
  --source-ref refs/tags/v1.2.3 --source-digest "$EVENT_SHA" --deny-self-hosted-runners
```

Preserve advisory policy for unavailable verification and fail on rejected
evidence. Before extraction call the independent reader with trusted inputs.

```js
const verified = verifyPackAssets(dir, {
  repo: 'Dodd-Zone/dodd-pack-github', tag: 'v1.2.3', commit: resolvedCommit,
});
writeEntries(emptyFolder, verified.entries);
const result = verifyTree(emptyFolder, verified.manifest, {
  manifestSha256: verified.manifestSha256,
});
if (!result.ok) throw Error('pack tree mismatch');
```

The reader returns `sha256` for the archive, `manifestSha256` for the sidecar
and `pack` parsed from `dodd.pack.yaml`. Enforce host.core, pack API, platforms,
capabilities and the existing activation gate separately. A neutral Widget
archive still requires Windows. Pin both hashes and the provenance result in
the receipt for offline checks. Preserve the installed identity in the lock,
distinct from these transport hashes. The planned lock v3 release entry keeps
source, repo, commit, modules and artifact and adds `dist: "artifact"` or
`"git"`. Installer, lock migration, rollback and activation remain separate work.

## Publishing to a release repo

The core's repository holds its whole history. To let someone install and update
Dodd without seeing that history, publish each release to a second, **release-only
repo**: one commit per release, each the full tree of the release, so a reader with
access to it gets the code, the changelog and the updates, and nothing else.

```bash
node ops/scripts/publish-release.mjs <version> --dry-run   # everything but the push
node ops/scripts/publish-release.mjs <version>
```

**Where it goes is config, never code.** `release.publishRepos` in the workspace's
`dodd.config.yaml` lists `owner/name` repos on the same host as the core's `origin`
([configuration.md](configuration.md)). `--repo <owner/name|url|path>` (repeatable)
and `DODD_RELEASE_PUBLISH_REPOS` override it for one run. `release.mjs --finish`
runs the script for each configured repo after the tag and the GitHub release
(`--no-publish` skips it); a failure is listed at the end like a failed GitHub
release and never undoes the tag. Rerun the script by hand after fixing it.

**What it does**, per repo, in this order:

1. **Only a release.** `v<version>` must be a release of the checkout: a tag on
   origin's `main` (`releaseTagState`, S-15). A target that is the checkout's own
   origin is refused.
2. **Export** the tree of the tag with `git archive`, without `.github/workflows`.
   The release repo runs no CI on purpose: the core's workflows need secrets (the
   leak-scan denylist) and gate pull requests the repo never gets. Dropping them is
   safer than relying on someone disabling Actions there (a fork or a new owner would
   run them again). The rest of `.github/` ships. The script checks that every file,
   mode and byte equals the tag's tree. Track workspace package `bin` targets
   with mode `100755` in the core so pnpm can link them on macOS and Linux
   without making the released checkout dirty.
3. **Leak scan** of exactly what will be pushed: `leak-scan.mjs --require-denylist`
   over the exported tree (the denylist is found from the core checkout, as for CI),
   and the outward-text rules over the commit and tag messages. A finding refuses
   before anything is pushed and prints no term.
4. **One commit** on the release repo's `main`, on top of the previous snapshot (the
   first is a root commit), so a file deleted since the last release is deleted there
   too. Author, committer and tagger are `Dodd release <noreply@users.noreply.github.com>`
   at UTC, in an isolated git config: never the local identity, signing or hooks.
5. **Annotated tag** `v<version>`, its message the CHANGELOG section, then
   `git push --atomic origin main v<version>` (no force). A version already there with
   the same tree is a no-op; with another tree it is refused (a published tag is never
   moved); an older version after a newer one is refused (snapshots go in order).

The script runs git itself, so the git guard does not see its pushes. The guard's
tag rule covers only Dodd-Zone/dodd (`RELEASE_TAG_REPOS`), so even a hand push of a tag to the release repo is not
denied; `git-guard.selftest.mjs` pins both.

**Setting one up.** Create an empty private repo (no README, license or
`.gitignore`, so the first snapshot is the root), add `release.publishRepos`, and
publish the versions you want readers to have, oldest first. Readers need read
access only: they clone it like any remote (`git clone <release repo url> dodd-core`,
then the install steps in [setup.md](setup.md), "Get the core"), and cannot push back,
so they keep their changes in their workspace. Each snapshot's
`main` carries its tag, so their release check, Update now and `upgrade.mjs` see it
as a release; only tags on the repo's `main` are offered. Test it without touching a real repo:
`node ops/scripts/publish-release.selftest.mjs` (temp repos).

**What a reader does not get:** history, the development workflows, and the
`.git` data of the core. They do get every file of each release, so anything in the
tree is in the snapshot: the leak scan is the gate.

## Dev, staging and prod on one machine

The dashboard you use every day (prod) runs from checkouts that only ever take
releases. Changes are made, and tried, somewhere else:

```
<org>\
  dodd\                 prod workspace (your content)            dashboard on 38472
  dodd-core\            prod core: at a release tag, never edited
  packages\<pack>\      prod packs: at a release tag, never edited
  dev\
    dodd-core\          dev core: its own clone, clean on main, the base for worktrees
    packages\<pack>\    dev packs: clones or separately provisioned artifacts
    dodd\               staging: a copy of dodd\                  dashboard on 38473
<wtRoot>\<repo>\<slug>\ one worktree of a dev clone per change, on feat/ or fix/
```

`dev\` mirrors the org folder, so every relative reference in it (`start.bat`'s
`..\dodd-core`, `CLAUDE.md`'s imports, `moduleRoots`, a pack's `link:`
dependencies) points at the dev copies with no rewriting.

```bash
node ops/scripts/staging.mjs setup     # once: clone the core and the packs into dev\, install them
node ops/scripts/staging.mjs refresh   # copy the prod workspace into dev\dodd (replaces the copy)
node ops/scripts/staging.mjs start     # a dev core checkout's dashboard on the copy: http://localhost:38473
node ops/scripts/staging.mjs status    # branches, the copy's age, which checkout serves 38473
```

- **setup** clones each repo from its prod checkout's `origin` and installs it.
  In the versions layout ("Updating without closing sessions" below) the prod core
  and packs are junctions to release folders; `staging.mjs` names each by its
  junction (`packages\<pack>`, never `versions\<pack>@<version>`), so its dev clone
  is `dev\packages\<pack>`, and it runs from the prod core as well.
  A pack installed without git (an unpacked archive) cannot be cloned. Setup finds
  it already in `<org>/dev/packages/<pack>`, or copies it when you ask:
  `staging.mjs setup --artifact <pack>` copies the installed prod folder (read
  only), and `--artifact <pack>=<folder>` copies an unpacked build you chose.
  The source must hold every module root the workspace names, contain no link
  and, for a pack with a dashboard provider, its built provider file; the
  destination is never replaced. With none of these, setup stops and names each
  pack, where staging expects it and the options, so a configured module root is
  never left missing without saying so.
  For a pack distributed as an artifact, provision a separate build compatible
  with the core and platform you plan to test under `<org>/dev/packages/<pack>`.
  For example, an artifact with a `modules/` directory goes at
  `<org>/dev/packages/<pack>/modules` when the workspace names
  `../packages/<pack>/modules`. Use the pack's distribution artifact and staging
  configuration. Keep production pack files, credentials and pack state in prod.
  After staging the Git checkouts, setup reports any configured package roots
  still unavailable and exits nonzero.
- **refresh** builds the new copy beside the old one (`devdodd.new`) and swaps it
  in only when it is complete and checked, so a failed refresh keeps the old copy.
  Refresh refuses while a dashboard serves the staging copy or the port's
  workspace cannot be verified. A dashboard serving a different workspace can
  stay up during refresh. Stop that listener yourself before running start.
  It also refuses while a background start of the copy still runs, and while
  that start's claim file cannot be checked.
  If a configured module root in the staging package tree is unavailable,
  refresh reports its path and keeps the prior copy.
  A leftover `.old` recovery path from a previous refresh is kept. A later
  successful refresh can install a new copy beside it.
  It copies the workspace without `.git` (nothing in staging can push to
  the workspace repo), `node_modules`, run locks, SQLite side files or nested
  workspace copies under `.dodd/` (`upgrade-backups/`, a staging preview: the state
  backup leaves them out too). It also leaves out `.dodd/remote/` (this machine's
  remote access), `.dodd/run/` and `.dodd/services/` (what the running programs
  write about themselves) and `.dodd/cache/kept/` (titles and first paragraphs the
  dashboard kept), and `staging-keep.txt` cannot bring them back: it keeps no
  file from those folders and none that a link leads to outside the copy. Databases go
  through SQLite's online backup, while prod keeps writing them; a destination of about 255 characters or more (which
  SQLite cannot open on Windows) goes through a short temporary path. Prod paths in
  the config files (`CLAUDE.md`, the top-level yaml and json files,
  `content/tasks/settings.yaml`, each `content/projects/**/project.yaml`) become dev
  paths, and the refresh stops if any of them still names the prod workspace.
  `.claude/` and prose (missions, sessions, evidence) are history and read-only
  references: left as copied. `doctor` run in the copy probes the port the copy was
  refreshed or started on. `start.bat` and
  `open.bat` are replaced by ones that start the staging dashboard. The config is
  marked `instance.staging: true`, named `<name>-staging`, with every scheduled
  job paused. What exists only in the old copy is not lost: the files listed in
  its `staging-keep.txt` (one workspace-relative path per line, `#` comments;
  for example a `project-context.yaml` being tried there) are put back, and any
  other top-level file prod does not have is saved to `.staging-dropped/`. The
  refresh prints both.
- **start** runs a dev core checkout's dashboard on the copy, on 38473, without
  the scheduler: the checkout `staging.mjs` runs from when that is the dev clone
  or a worktree of it, else the dev clone, or the one `--core` names ("Trying a
  worktree branch on staging" below). Only one runs at a time. It shows a STAGING badge, and it refuses what would reach outside
  the copy: opening an issue from a proposal, and accepting or merging a lesson
  candidate made from a Claude memory (that rewrites the real memory file). Run
  now asks first, because what a job sends is real.
  Start checks the selected staging package roots, including `--pack`
  destinations, before `--replace` can stop the serving dashboard.
  If a Git worktree's module directory disappears, start can still resolve
  the pack from its checkout and use the module root in the selected checkout.
  If that root is missing too, start reports the unavailable path.
- **Claude sessions** belong in the prod workspace, also when building the core
  or a pack (they work in the change's worktree through absolute paths, "Where a
  core or pack change is made" below), never in `dev\dodd`: the staging copy is
  for the staging dashboard. Its `.claude/` is left as copied, pointing at prod, so a session
  opened there by mistake cannot repoint the user-level `dodd` plugin. The Dodd
  MCP server is registered for your user against the prod workspace, so its
  `task_*` tools write prod tasks wherever a session runs.
- **Secrets:** the copy leaves out this machine's remote-access folder
  (`.dodd/remote/`). It has the workspace's `.env` files, so a node job run from
  staging reaches the real services. It is a local folder like the workspace;
  `refresh` replaces it.

**The flow:**
1. Branch and change in a worktree of the dev clone (`dev\dodd-core`,
   `dev\packages\<pack>`), as below. The dev dashboard is staging, so a change is
   tried on a fresh copy of your real content (`refresh`, `start`) before any PR.
2. PR into `stage`, CI, merge, as "The life of a core change" above. System >
   Versions and updates then lists the PR under "Waiting for a release" after the next
   `release-check` run (Check for releases runs it at once), for the core and each
   pack.
3. Release through the reviewed PR `stage` -> `main`: `release.mjs <version>
   --prepare` from a `stage` checkout, then `--finish` after the merge
   ("Releasing"; a pack: its own `ops/release.mjs`).
4. Prod picks it up: `release-check` fetches the new tags each morning, System >
   Versions and updates and the brief show it, and **Update now** installs it
   ([dashboard.md](dashboard.md), "Versions and updates"). `upgrade.mjs` from a plain
   terminal does the same.

### Where a core or pack change is made

The `dodd:ship` skill repeats this word for word.

**The rule.** A core or pack change is made in a git worktree of the dev clone (`<org>/dev/dodd-core`, `<org>/dev/packages/<pack>`), at `<wtRoot>/<repo>/<slug>`, on `feat/<slug>` or `fix/<slug>` (`chore/<slug>` for housekeeping). `wtRoot` comes from `<DODD_HOME>/profiles/_defaults.yaml` and defaults to `<user Documents>/Projects/.wt`. `dodd wt create <repo> <slug>` makes the worktree once that tool ships; until then, the equivalent is:

```bash
git -C <dev clone> fetch origin
git -C <dev clone> worktree add --no-track -b feat/<slug> <wtRoot>/<repo>/<slug> origin/stage
```

- Worktrees branch from the repo's base ref: `origin/stage` for the core (the profile's `baseRef`; a repo without a stage branch uses `origin/main`).
- The dev clone itself stays clean on `main`: it is the base clone every worktree is made from. Releases are prepared in a `stage` worktree ("Releasing").
- Never edit the prod checkouts (`<org>/dodd-core`, `<org>/packages/<pack>`): the dashboard runs from them and they take only releases.
- Never make a core or pack change in a Desktop worktree of the workspace. The session stays in the workspace with the Desktop Worktree toggle off, and works in the `.wt` worktree through absolute paths (`git -C <worktree>`, file tools on `<worktree>/...`).
- Worktrees do not share `node_modules`: run `pnpm install` in the worktree before its checks.
- `--no-track` keeps the branch from tracking `origin/stage`; the first push is `git push -u origin feat/<slug>`.
- Remove the worktree only after its PR is merged (`docs/worktrees.md`).

**Trying a worktree branch on staging.** Staging serves a worktree directly; the dev clone is never switched or detached for it. Run `staging.mjs` from the worktree: it finds the org folder from the dev clone the worktree belongs to (its `git-common-dir`), not from the worktree's own location, and `start` serves the checkout it runs from. `--core <checkout>` names another worktree of the dev clone (or the dev clone itself), `--pack <checkout>` points the staging copy's `moduleRoots` at a pack worktree (a later `start` without it puts them back on `<org>/dev/packages/<pack>`), and `--org <org>` overrides the org folder. `start` installs the checkout's dependencies when it has no `node_modules`.

```bash
node <worktree>/ops/scripts/staging.mjs refresh     # only when the copy is stale; it replaces the shared copy
node <worktree>/ops/scripts/staging.mjs start       # http://localhost:38473, never 38472 (prod)
node <worktree>/ops/scripts/staging.mjs start --pack <wtRoot>/<pack>/<slug>   # with a pack worktree
node <worktree>/ops/scripts/staging.mjs status      # which checkout the staging dashboard serves
```

- **One staging dashboard at a time, and one staging copy.** Agents working in parallel take turns: `start` refuses while another checkout serves 38473 and names it (path, branch, pid, since when); `status` shows the same. `--replace` stops that dashboard (by its recorded pid, never anything on 38472) and serves yours; use it only when the other run is yours or finished. `refresh` refuses while the dashboard runs, since it replaces the copy for whoever is testing on it.
- A pack worktree's `link:` dependencies are relative to the dev clone's place in the org folder and may not resolve from `<wtRoot>`; a pack job that needs them can fail there even when its definitions load.

`doctor.mjs` holds prod to it: the core and each pack sit exactly on a release
tag with no changes ("pinned to a release"). In a dev clone or on a staging copy
it reports the branch, local commits and the MCP registration as information.

## Upgrading

In each other install, in the core checkout:

```bash
node ops/scripts/upgrade.mjs --check
node ops/scripts/upgrade.mjs --ws <workspace>
```

- `--check` fetches the release tags and shows the changelog between this version
  and the latest, plus any checkout or versions-layout blockers. It changes
  no workspace files or installed links. `--check --json` exposes these in `blockers`. On Windows the
  CLI checks for process holders during the upgrade itself, indicated by
  `processCheck: "run-only"` in the JSON plan. The dashboard checks its process
  blockers separately during the Update now preview.
- **Packs** come along: each git checkout behind the workspace's `moduleRoots`
  goes to the newest release tag (fetched from its own `origin`) whose
  `dodd.pack.yaml` `host.core` range includes the target core, with its
  changelog shown and `pnpm install` run in it. "Up to date" means the core and
  every pack. `--to` picks only the core's version.
- **Version selection** (v0.52): the candidates are the installed release and the
  pack's release tags above it; a pack never moves down. Each candidate's
  manifest is read tolerantly (only `schema`, `id`, `packApi`, `host.core` and
  required dependencies), so a release that uses manifest keys this core does not
  know is still chosen by its range. When the newest release excludes the target
  but the installed one fits, the installed one is kept and the plan says why. A
  release with no contract manifest has no range and stays a candidate, marked
  `unprotected`. When no release fits, not even the installed one, the plan
  refuses with `pack-incompatible` before anything stops, unless the owner passes
  `--allow-stopped <pack id>` (repeatable; `update.mjs` passes it through): the
  pack then stays installed at its version, keeps its lock entry, settings, state,
  history and on/off value, and the gate holds it as incompatible on the new core.
  A pack-only update checks against the running core; a pack that no release fits
  is already held there, so it is kept and does not block. A pack whose lock pin is
  `origin: adopted` (bytes the owner confirmed by hash) is never moved: the plan keeps
  it and says so. To take a newer release, install it and adopt it with `dodd packs
  lock`. When the target core is outside the adopted release's range, it refuses with
  `pack-incompatible` like any other pack. Required dependencies
  among the planned packs must be in range (`dependency-version`). The JSON plan
  lists each pack's `id`, `choice` (`update`, `keep`, `stopped` or
  `unprotected`) and `reason`, the `consents`, and `problems`
  (`{ code, pack?, message }`, beside the `blockers` text); `planId` covers the
  choices and consents.
- When the workspace declares a launch strategy, preview and apply check that
  adapter against the selected core and pack releases, including packs that
  stay at their installed release. They use the workspace's pack overrides and
  existing lock pins. This checks manifests and available files without running
  the adapter or building the dashboard. Update now checks the plan again
  before stopping processes. If the selected revisions or adapter inputs
  change, review the new plan and retry. Build receipt checks still run after
  switching releases.
- **Pack ranges:** preview and apply also check every installed pack's
  `host.core` range (from its `dodd.pack.yaml` at the selected release, or as
  installed when it stays) against the target core, with the pack host gate.
  A pack whose range excludes the target is a blocker that names the pack, its
  range and the target: install a pack release whose range includes the target
  first, or turn the pack off. A pack the owner turned off does not block. A
  pack without a contract manifest has no range: when the core moves it is
  listed as a warning (`warnings` in the JSON plan), "unprotected", and not
  blocked. Update now refuses on these blockers before it stops anything.
  The target version is the release's own `package.json`, which must match
  its tag. A planned manifest this core cannot validate (a newer key, say) is
  still checked by its `host.core` alone; without a readable range it blocks
  as invalid. A pack named by `--allow-stopped` is not a blocker here either.
  Apply checks the ranges again just before the switch. Pass
  `--ws <workspace>`: without a workspace the plan warns that pack ranges were
  not checked.
- Without it, `upgrade` refuses when:
  - there are uncommitted changes;
  - there are local commits the release does not contain (push them as a branch
    and open a PR first);
  - a single checkout would install dependencies with a pnpm version that differs
    from the release's pin. Correct the version and retry;
  - any process runs from the core checkout. Installing over files a running
    process holds open fails on Windows. That includes the dashboard, and **every
    Claude session**, which starts the Dodd MCP server from the core, idle or
    not. So run it from a plain terminal with Claude closed, or pass
    `--stop-mcp`: when Dodd MCP servers are all that blocks, it stops them and
    goes on. Those sessions stay open but lose the Dodd tools until they are
    restarted. Anything else (the dashboard, another script) still blocks.
- After your yes, it:
  1. fast-forwards to the release tag;
  2. runs `pnpm install` and `ensure-native`;
  3. runs the new release's workspace migrations (`migrate.mjs --apply`, which
     shows them and asks again) and `doctor.mjs`;
  4. prints the upgrade notes, and logs to `<workspace>/.dodd/upgrades/`. The log
     keeps everything the migrations printed (each one's result), while they
     still ask their questions on the terminal.

  `--to <version>` picks an older release; `--yes` skips both questions.

  Steps 3 and 4 start the new release's scripts from disk, so they are always the
  release's own. The one exception is the upgrade to 0.3.0: the 0.2.0 `upgrade.mjs`
  doing it has no migration step, so 0.3.0's upgrade notes say to run
  `migrate.mjs` once by hand.

Then do the upgrade notes, any migration that waits for your yes, and restart the
dashboard.

### Release artifacts from GitHub

`upgrade.mjs` checks git for a git core: release tags fetched from `origin`. A core
installed from a [release artifact](#release-artifacts) checks GitHub Releases instead
(`lib/releases.mjs` `releaseSource`; the release-check job and the dashboard's Update now
read the same source): one Releases API page, the published releases that carry this
platform's tarball, its manifest asset and `SHA256SUMS`, newest first; the newest one above
the installed version (or `--to`) has its tag checked to be on main, and one that is not is
listed as rejected while the next one is checked (`listReleases` in `lib/release-fetch.mjs`).
How the update then installs it is in [The update transaction](#the-update-transaction-v052).
The download-and-verify step also runs by hand; it extracts, installs and runs nothing:

```bash
node ops/scripts/fetch-release.mjs --org <org> [--tag vX.Y.Z] [--platform win32-x64] [--json]
node ops/scripts/fetch-release.mjs --org <org> --from <folder>    # offline
```

`fetchRelease` in `lib/release-fetch.mjs` does it in this order, and stops at the first
failure with a code (`rate-limit`, `off-main`, `no-asset`, `digest`, `manifest`,
`oversize`, `attestation`, `busy`, …):

1. **Find the release** through the Releases API: `--tag`, else the latest published
   one that is not a prerelease, of a `Dodd-Zone` repository only; a draft or a tag
   that is not `v<X.Y.Z>` is refused. The API needs no sign-in, but allows 60 requests
   an hour without a token; one fetch makes three or four (downloads do not count). When
   a token is at hand (`GH_TOKEN`, `GITHUB_TOKEN`, else `gh auth token --hostname
   github.com`) it is used, and sent to `api.github.com` only, never to a download host.
   At the limit the message says when it resets, and suggests `gh auth login`,
   `GH_TOKEN` or `--from`. A 5xx from the API is retried once.
2. **Take the artifact's cache folder,** `<org>/versions/cache/<artifact>/` (the
   tarball's name without `.tar.gz`), under one lock per artifact for the whole run:
   `<org>/versions/cache/.locks/<artifact>.lock`, taken with the core's lock module
   (`packages/core-lib/src/locks.mjs`: exactly one winner by hard link, takeover of a
   stale lock one taker at a time through `<lock>.takeover`, released locks and
   tombstones in `.locks/old/`, pruned after 7 days). Another run is refused with
   `busy`, naming the file to delete if no fetch runs. A lock is stale when its process
   no longer runs, or when it cannot be read and is older than a minute (a writer that
   died); a live lock has no age limit, since a download may take longer than any. Then
   the old `receipt.json` is deleted: a receipt exists only while the files beside it
   passed every check of the run that wrote it. A file-system error anywhere (a cache
   path that is a file, no permission) is refused with code `io`, never raw.
3. **The tag is on main:** the tag's commit (an annotated tag is peeled), then the
   compare API against the fully qualified branch, `refs/heads/main...<commit>`, so a
   tag named `main` cannot stand in for it: the status must be `behind` or `identical`
   with the commit as merge base. This runs before anything downloads.
4. **Pick this platform's assets** (`--platform` overrides): the tarball
   `dodd-core-<version>-<platform>-<arch>.tar.gz`, its manifest asset
   `<…>.dodd-release.json`, and `SHA256SUMS` (or the tarball's `.sha256`). Each must be
   served from `github.com/<repo>/releases/download/<tag>/` and not be empty. A release
   without this platform's tarball is refused with the platforms it has.
5. **Download** into the cache folder. An interrupted tarball download (or a 5xx)
   resumes from its `.part` file (HTTP Range): up to three tries in one run, and a later
   run resumes what is left. A resumed file that fails its digest is downloaded once
   more from the start. More bytes than the release lists are refused, a redirect never
   leaves HTTPS, a download that sends nothing for 60 s is cut, and the whole fetch
   stops after 30 minutes. A tarball already in the cache that matches is not
   downloaded again.
6. **Digests:** `SHA256SUMS`, the manifest asset and the tarball must hash to the
   digest the Releases API lists for each when it has one, and the manifest asset and
   tarball to their `SHA256SUMS` lines. A file that does not is deleted. The manifest
   must be valid and name this repo, name, version, tag commit, platform and tarball.
7. **Attestation** (owner question Q3; the default is advisory, `ATTESTATION_POLICY`):
   `gh attestation verify` with the release workflow
   (`.github/workflows/release-artifacts.yml`) as signer and `refs/tags/<tag>` as
   source, always against github.com (`GH_HOST` is set for the call). gh is found
   by its absolute path from the absolute `PATH` entries only, never in the current
   folder (where Windows would look first, so a planted `gh.exe` could receive the token
   and answer "verified") or through an empty or relative entry; on Windows only
   `gh.exe` counts. The token lookup uses the same path. Only "gh cannot
   do the check" is `not-checked` and lets the fetch go on: gh not found on `PATH` or
   could not be run, too old (its `attestation verify --help` succeeds without
   `--source-ref`, or reports an unknown command or flag), or no token. Anything else
   that is not verified stops it: `--help` failing for another reason (a configuration
   error, say), gh rejecting the tarball, finding no attestation, timing out or
   overflowing its output.
   **Without an attestation, only the release's own `SHA256SUMS` ties the bytes to the
   repository** (anyone who can upload release assets can replace both); the CLI says
   so when the result is `not-checked`.
8. **Read the tarball,** only now: the bytes read are hashed again, gunzipped with
   zlib's `maxOutputLength` set from the manifest (its files, their headers and the end
   marker; at most 2 GiB, in memory; tarballs up to 1 GiB), then `readTar`. The
   `dodd-release.json` inside must equal the manifest asset byte for byte, and the
   entries must be exactly the manifest's files: regular files only (a link or folder
   entry is refused), with its path, size and SHA-256.
9. **Write the receipt,** `receipt.json` (schema `dodd.release-receipt/1`, written
   atomically): repo, name, version, tag, commit, platform, arch, `source` (`github`
   or `folder`), each asset's name, size and SHA-256 as read and checked, `onMain`
   (`verified` or `not-checked-offline`), `attestation` (`policy`, `result`, `reason`)
   and `verifiedAt`. When step 6, 7 or 8 fails, the manifest and tarball are deleted
   too, so nothing that failed a check stays under its final name. The install step
   copies the receipt into the release folder as `.dodd-release-receipt.json`; its
   manifest digest is `verifyTree`'s `manifestSha256`.

**Offline, `--from <folder>`:** a folder holding the tarball, its manifest asset and
`SHA256SUMS`, as downloaded from the release page (regular files; a link is not taken).
Nothing goes to the network: the files are copied into the cache and get the same
digest, manifest and tarball checks; `onMain` is `not-checked-offline` and the
attestation `not-checked`. When the folder holds more than one version, pass `--tag`.
The folder may not be the cache folder itself.

### The update transaction (v0.52)

From v0.52 every apply is one journaled transaction (`ops/scripts/lib/upgrade-txn.mjs` on
`lib/update-transaction.mjs`). A failure or a crash always leaves one consistent
selection: the core and pack links, `dodd.packs.lock.json`, `versions/state.json` and the
migrated files all belong to the release set the update started from, or, after the
commit, to the new one. The journal is private state in
`<workspace>/.dodd/updates/txn/<id>/`; the committed selection and the one before it are
kept in `<workspace>/.dodd/updates/selections/`.

| Phase | Dashboard | What happens |
| --- | --- | --- |
| prepare | running | Take the update lock; record where the update starts from; install each moving release in its own folder; smoke-test the new core's Dodd MCP server; check the pack ranges again; the **new** core's `packs.mjs check --what-if` judges the planned folders and lock: every pack active now (except one stopped with `--allow-stopped`) must stay active, and the launch strategy must resolve. A failure here changes nothing that runs. |
| commit | stopped | Switch (lock, pack links, core link, `state.json`), run the new core's migrations as one journaled run, then the new core's `packs.mjs check` on the real lock and module roots. A failed switch, migration run or check rolls everything back, migrations included. |
| finalize | running | Record the commit, save the selections, release the lock, remove release folders nothing uses. |

`upgrade.mjs --yes` runs them in one go, with the dashboard stopped (as before).
`--phase prepare`, `--phase commit --txn <id>`, `--phase finalize --txn <id>` and `--phase
rollback --txn <id>` run one each, for a driver that keeps the dashboard up during prepare.
An apply needs a workspace (`--ws`), and a target core from v0.52 on (it must have
`packs.mjs check`); the plan refuses an older one with `to-core-unsupported`.

**Update now** (`update.mjs`) runs the phases around the dashboard: prepare while it runs
(status `preparing`; a failure here leaves it running, untouched), then the stop, commit,
the adapter's build and the start, then finalize. When the new release does not build or
does not listen in time (V4), the update rolls back (`rolling-back`) and builds and starts
the previous release: the result is `rolled-back`, or `failed` with both errors when the
previous release does not start either; the files on disk are then the previous release.
A commit that rolled back reports `rolled-back`, or `rollback-incomplete` when a migrated
file changed since the migration and was left alone. A commit phase that died without
finishing its rollback (killed, or the rollback itself failed) is recovered with `--recover`
while the dashboard is still stopped; when recovery does not finish, nothing is started and the
status names the recover command. A V4 rollback never runs under a listener it cannot stop with
the launcher's ownership proof: the update then ends `failed` and names the command to run once
that process is gone. Every phase runs from the old core's real folder, never through the core link.

#### Updating one pack alone

`upgrade.mjs --only <pack id>` (and `update.mjs --only`, and Update on the pack's row in Versions) plans the same transaction with
one moving repository: that pack, at its newest release whose `host.core` holds the **installed** core. The core does not move, so no
migration runs, and no other pack moves. In the versions layout the candidate lock may differ from the installed one in that pack's
pin alone. Refused before anything stops:

- `core` (it moves together with its packs), an unknown id, or `--only` with `--to`;
- a newer release that needs a newer core or is otherwise not accepted, and an adopted pin (the updater never moves one);
- a damaged `dodd.packs.lock.json`, releases that could not be fetched when the tags at hand show nothing to install, and two
  installed folders that claim the id;
- **another pack's pin would change** (`lock-other-pins`): what is installed in its folder differs from its pin, and a one-pack
  update must not approve those bytes on the way. `packs.mjs lock --preview` shows the difference;
- **another pack, although it stays:** a required dependency that the planned set does not meet, also a neighbour's
  (`dependency-version`), and a pinned pack that is held on the installed core;
- in a single checkout, a pinned pack (`lock-needs-layout`), as in every update there.

`dodd rollback` goes back to the selection before it, lock bytes included.

**Rolling back by hand.** `dodd rollback [--yes]` (the same command: `versions.mjs rollback --ws <ws> [--yes]`, for the
workspace `dodd` resolves; without `--yes` it only shows what it would do) goes back to the previous
committed selection, as a transaction of kind `rollback`: exactly the repos whose release
differs, and that selection's lock bytes. Two repos updated at different times do not both
go back to their own previous release. It refuses with `prev-missing` when a folder of that
selection is gone (GC never removes one: it keeps every folder the current and the previous
selection name). Workspace migrations stay applied unless `--revert-migrations` reverts the
run of the transaction you leave. It refuses right after a rollback (a second one would roll
forward: Update moves forward again), and when the previous selection is from before a pack moved
into the layout (`dodd packs add` or `install`, whose transactions name the whole selection):
that pack has no release folder to go back to. Before the first committed selection, rollback
still moves each repo to its own previous release. Before it switches to a release-artifact
folder it checks that folder: its receipt must name the tarball and pin the manifest the
update's journal recorded (else, when the release is cached, the cached manifest; before any
recorded update, only the receipt itself), and every file must match that manifest, as an
install checks a folder before reusing it.

An older core may have repaired better-sqlite3 at startup for a different Node ABI
and left its receipt's `repaired` map empty. If that binary is the only change and
the saved core selection pins the verified cache's commit and tarball, the preview
announces a replacement. The manifest must match the copy inside that tarball and
any separate manifest digest the selection recorded. With `--yes`, rollback moves the old folder
aside and installs a fresh copy from the cache. It never loads the changed binary.
The release's own `ensure-native` may need to download a prebuild. The fresh
install must verify and record the repair or rollback restores the old folder
and stops before switching. A mismatched recorded repair never qualifies.
Close any Dodd session still using the previous release before replacing its folder.

Other changed folders are refused with nothing moved.
`--reextract --yes` moves it aside, extracts the release again from `versions/cache/`, and
puts the changed folder back if that fails; when the release is not cached, the refusal names
`fetch-release.mjs --org <org> --tag v<version>` to put it there first. Rollback
refuses invalid or conflicting artifact digests and saved artifact targets that
no longer identify as installed artifacts. A `--ws` that is no workspace (no
`content/` and no `dodd.config.yaml`) is refused rather than read as "no saved selections". The
refusal while the dashboard runs names the port it checked (`--port`, else 38472).
The versions root's update lock protects both saved-selection and legacy rollback
from concurrent or unfinished updates, including updates from another workspace.
With a saved selection, the registered links must point to the current releases
in `versions/state.json` before rollback can prepare a switch.

**No hang at the end on Linux.** Node waits for V8's background compile threads when a process
ends, and on a busy Linux machine the two could wait for each other: the result was printed and
the command never ended ([nodejs/node#54918](https://github.com/nodejs/node/issues/54918)).
`versions.mjs`, `upgrade.mjs` and `update.mjs` run without those threads
(`--no-concurrent-recompilation --no-concurrent-sparkplug`), so this can't stop them. V8 reads these options only at the
start, so on Linux and macOS a command that was started without them starts itself again in place,
with the same process id, before it does anything (`lib/no-background-compile.mjs`; `update.mjs`
has its own copy). On Windows nothing changes: the fault was never seen there. The `dodd` wrapper and
the helpers of an update (`adapter-action.mjs`, `stop-running.mjs`, `pack-services.mjs`) keep their
threads: the wrapper never stopped in 7,229 repeats, and no stop of a helper is known. When a command of
the update acceptance doesn't end on Linux, `logs/stall-<pid>.txt` has the states of its threads,
and the run prints them.

**The pack lock follows its pins.** With a `dodd.packs.lock.json`, prepare reads each planned
release folder through the gate, checks it as a release (`lib/pack-provenance.mjs`: a trusted
`Dodd-Zone` origin, the tag on main, the folder exactly at the tag) and moves each pin to the
planned release with `planLock`: version, commit, modules and installed bytes. A pack without
a pin stays without one; pins are added only by `dodd packs lock`. A pinned pack that cannot be
re-pinned (it no longer verifies, its tag moved) refuses in prepare. The JSON plan lists the
pins that move under `lock.changes`. When it lists any, the launch adapter preflight already
judges the workspace's `launch.strategy` against that candidate lock, built the same way from
copies of the planned releases (the tag's files through a scratch index, checked as releases the
same way), so an adapter pack that moves is not held by the pin it replaces; a candidate that
cannot be built blocks before anything stops. The switch writes the new lock first, and a rollback puts
the old bytes back. A single checkout cannot re-pin (it has no prepared folder before the
stop): a pinned pack that would move there is refused with `lock-needs-layout`.

**After a crash** (a power cut, a killed terminal) `upgrade.mjs` and Update now refuse
with `txn-pending` until the transaction is finished: `node ops/scripts/upgrade.mjs --recover
--ws <ws>` says what it would do, `--yes` does it. Recovery never runs a forward step: a
transaction that switched nothing is abandoned, one that did is rolled back, and one
whose every step finished while its dashboard runs from the new release is committed.
Running it again after another crash finishes the job. A crash while the new core's migrations
ran is rolled back with them: the run carries the transaction's id even when the journal never
recorded it. When a rollback meets a migrated file that changed since (`rollback-incomplete`),
the message names each file and the copy of it from before the update. Restore either version
and run `--recover --yes` again, or keep the files as they are with `--recover --yes
--keep-changes`, which finishes the transaction as `rolled-back` with those files recorded. On Windows a crash can leave no
core link at all, so each journal folder has `recover.cmd` and `recover.sh` that call
the old core by its real path.

**A single checkout** (no versions layout) checks the pnpm pin of each target with a
lockfile before it opens a transaction. If the launcher supplies the wrong version,
correct it and retry immediately. Commit fast-forwards and installs after the stop.
Rollback resets each checkout and reinstalls unless the version check stopped that
checkout before install. If the restored release requires a different pnpm, rollback
finishes with a warning to run `pnpm install` there before restarting.

**Release artifacts** (a core installed by `dodd setup` or the bootstrap CLI, or a git core
moved with `--dist artifact`). Only the install step of prepare differs; commit, finalize,
rollback and recovery are the ones above. `prepareArtifactVersion` (`lib/versions.mjs`):

1. fetch and verify the release into `versions/cache/` ([Release artifacts from
   GitHub](#release-artifacts-from-github); `--from <folder>` reads downloaded files
   instead of a bundle), and refuse one whose tag commit is not the plan's;
2. remove what interrupted installs left (`versions/.<name>@<any version>.extract-*`, a stray
   file of that name too; one a process still holds is skipped and logged), extract it into a
   temporary sibling,
   `versions/.dodd-core@<version>.extract-<pid>`, and create the manifest's links (junctions
   aimed at the final folder on Windows);
3. run the release's own `ensure-native`: it replaces better-sqlite3's binary only when this
   Node's ABI is not the build's, and that binary's digest goes into the receipt's `repaired`;
   any other changed native file is refused;
4. check every file against the manifest (`verifyTree` with the manifest digest the fetch
   pinned), write `.dodd-release-receipt.json` (schema `dodd.install-receipt/1`, the
   bootstrap CLI's), and **rename the folder into place: the commit point** (retried for about a
   second while Windows refuses it with EPERM, EBUSY or EACCES, as a scanner reading the new files
   makes it do: `locks.mjs` `retrying`; still refused, the install fails with that error and the
   temporary folder goes when it can, at the latest at the next install or `gc --yes`). A crash
   before it leaves no release folder (the next install removes the temporary one of a
   process that is gone), after it a complete one. The links are checked after the rename.

**One installer or switch at a time: `versions/.install.lock`.** It is taken, with the core's
`locks.mjs` protocol (record `{ pid, startedAt, by }`, stale once that process is gone; a record the
core writes also carries its holder's `birth`, an exact start identity that never follows the wall
clock, and a running pid whose birth differs is a reused pid; the CLI's records stay pid-only), by an
artifact install, by an update's switch for all of commit (switch, migrations, verify, and the
rollback of a failed one), by `--phase rollback` when it moves links (refused `busy`, the journal
stays as it was), by `--recover` (after checking that the transaction's updater is gone), by
`versions.mjs rollback --yes` and `gc --yes`, and by the GC after an update. The bootstrap CLI's
`dodd setup` takes the same file for its whole run (fetch, install, `state.json`, the core link).
So a setup and a core switch exclude each other: whichever comes second is refused (`busy`,
naming the holder) and changes nothing; a commit refused that way is abandoned, so the running
release stays. A setup that ran between an update's prepare and its commit is caught too: under
the lock, commit first checks that the links and `state.json` still are the transaction's *from*
selection, and abandons it otherwise (`selection-moved`). Within one process the lock is
re-entrant (a rollback that extracts from the cache, a commit that rolls back).

An installed folder is reused only when its receipt names the same tarball and manifest digest as
this run's fetch and the tree still verifies against that digest (what the running core writes, `.next/cache/`,
`.next/trace`, unchanged copies in `.next/server/route-cache/` and the launcher's `..next.dodd-owners/` records, is no change; a recorded repair counts only for better-sqlite3's binary); a folder
without a receipt was not made by an installer and is left alone, and a git prepare never removes an
artifact folder or one `state.json` names. A folder with only one of the receipt and the manifest is
half an artifact: it is refused, never removed as a failed git prepare, and its revision is never read
with git (no folder without `.git` is: git would answer for a repository around it). No `pnpm
install` and no build run, so prepare takes seconds. `versions/state.json` records each
repo's `kind` (`git` or `artifact`, from the folder it switches to). A repo changes kind at
an update: `upgrade.mjs --dist artifact` moves a git core to release artifacts at its next
release, and the git folder it leaves stays as previous, its bare store with it, so
`versions.mjs rollback` goes back to it like to any release folder (and sets `kind` back).
The journal records an artifact repo's tarball digest; when a rollback's release folder was
removed by GC, it is extracted again from `versions/cache/`, offline, only when the cached
tarball, manifest and `SHA256SUMS` hash again to that digest and to the cache receipt (whose
presence alone proves nothing); a changed cache is refused and nothing moves. GC keeps the
cached artifacts of the current and previous releases and of the saved selections.
`--artifacts` runs the update acceptance's release-artifact rows on fixture cores in about a
minute (`upgrade-txn.selftest.mjs` runs it too): git to artifact, rollback across kinds,
artifact to artifact, rollback, a crash at each step of prepare and switch with its
recovery, a rollback through the cache with a tampered cache refused, `versions/.install.lock`
held as `dodd setup` holds it (commit, rollback and recovery refused; a setup between prepare and
commit), a rollback to a changed artifact folder (refused, then `--reextract`), and a commit
rename Windows refuses twice (retried). An artifact core outside the versions layout cannot be
adopted: `upgrade.mjs` tells it to reinstall with the bootstrap CLI. `--check` on an artifact
target says the core's upgrade notes come after the download (`core.notes: "after-download"` in
the JSON plan; `"in-plan"` for a git target).

**The update acceptance** (`ops/scripts/update-acceptance.mjs`, contract row F10) rehearses
all of this on disposable installs before a release that changes the updater:

```
node ops/scripts/update-acceptance.mjs --from v0.51.0 --candidate <ref> [--repo <core repo>] [--dashboard]
```

It needs the `--from` tag in `--repo`: it rehearses the 0.51 to 0.52 path, so in a repository whose
history starts at 0.60.0 it cannot run until it is moved onto a later `--from` release, and its
`m0020` row needs a candidate that still has that migration.
It builds the `--from` release from its tag with packs, in the versions layout, releases the
candidate as a simulated next version on local bare repositories that stand in for
`github.com/Dodd-Zone` (git may use only local files; no network, no GitHub), and then runs the
old updater to the candidate, migration `0020-pack-installs` (and twice more), the first pack
lock with an adoption by hash, a core-and-packs update, a pack-only update, an incompatible
target refused before anything stops, `versions.mjs rollback`, a killed update at several
journal steps with its recovery, a pack whose folder is gone and a damaged pinned file. After
each row it compares the links, `versions/state.json`, the lock bytes, the journal, the gate's
pack states and a hash of the workspace data. The packs are fixtures with the catalog's names;
their own code is not run. `--dashboard` adds Update now with a running dashboard (a console
window opens on Windows). Everything stays in one new folder under the scratch root
(`<os temp>/dodd-scratch/<run-id>-update-acceptance`, [maintenance.md](maintenance.md), "Scratch folders"),
which is deleted when the run ends, however it ends. `report.md`, `report.json` and `logs/` are copied first
to an evidence folder (`--evidence <dir>`, default `<os temp>/dodd-evidence/<folder name>`; it must be outside
the scratch root). If that copy fails the install is kept for 7 days and the run exits nonzero. `--keep-install` keeps the install too, for 7 days. A dashboard started by `--dashboard` is stopped before the install is deleted, on a crash or a signal too. An explicit `--out <dir>` is yours: it is
not deleted, and it may not be inside the scratch root (refused when the path as given or where it really leads is under it). `--rows <id,id>` runs only the named rows (a prefix of the list: later rows need the state
the earlier ones leave), for a quick check of the tool itself. The run never uses ports 38472 to 38475. It takes several minutes (two `pnpm install`s).

**Upgrade and rollback fault injection** (`update-acceptance.mjs --faults`).
Run `node ops/scripts/update-acceptance.mjs --faults` before opening a PR that changes the update, upgrade, rollback or
versions code (`versions.mjs`, `upgrade.mjs`, `update.mjs`, `lib/update-transaction.mjs`, `lib/upgrade-txn.mjs`,
`lib/versions.mjs`, `lib/release-artifact.mjs`). It builds the fixture world the `--artifacts` rows use (a git release folder and
three release artifacts, no network, no `pnpm install`, about 40 seconds) and then breaks it on purpose, the way the council has
been finding by hand (core #36 rollback and transaction rounds): each `f-*` row injects one fault and checks that the link,
`versions/state.json` and the journal still name one release, that the command said what happened in a sentence (no stack trace),
and that the next command is not blocked. A fault is an `fs` call that fails (`lib/fault-preload.mjs`, loaded with
`NODE_OPTIONS=--import`, configured by `DODD_FAULTS`; its own self-test `fault-preload.selftest.mjs` runs in CI) or a tool the machine
does not have. The rows are `f-state-write` (the state file cannot be written during a rollback), `f-journal-write` (the update
journal cannot be written), `f-no-history` (a `state.json` the bootstrap CLI wrote, without `history`), `f-no-tools` (an artifact
update with neither git nor pnpm on PATH) and `f-damaged-previous` (the previous release folder lost its manifest or receipt).
The rows run on Windows, macOS and Linux; the injected faults are errno names, not OS calls. The log of injected failures is `logs/faults.log` and is copied with the other logs to the evidence folder before the install is deleted. `--out <dir>` keeps the report
(`report.md`, `report.json`); it never uses ports 38472 to 38475.

### Updating without closing sessions (the versions layout)

With single checkouts, an update rewrites the folder that every open Claude
session's Dodd MCP server runs from, so it refuses while one runs (or `--stop-mcp`
cuts those sessions off). The versions layout installs each release in its own
folder instead, and an update no longer needs anything but the dashboard stopped:

```
<org>\
  dodd-core            -> junction to versions\dodd-core@0.26.0   (every reference keeps this path)
  packages\dodd-acme     -> junction to versions\dodd-acme@0.8.0
  versions\
    state.json         each repo: its kind (git or artifact), link, bare store, current and previous release
    dodd-core.git\     bare store; each git release folder is a detached worktree of it
    dodd-core@0.25.0\  the previous release (kept: rollback, and sessions still on it)
    dodd-core@0.26.0\  the current release
    dodd-core@0.24.0-legacy\   the single checkout from before adopt (kept for undo)
    cache\             downloaded release artifacts (current and previous kept)
    leases\<pid>.json  a running Dodd MCP server and the release folder it runs from
```

An install from a release artifact has the same layout without a store: each release folder
is an extracted artifact with `dodd-release.json` and `.dodd-release-receipt.json`, and
`state.json` names `kind: "artifact"` and `store: null` (the bootstrap CLI writes it so).

- **What an update does** (`upgrade.mjs`, and Update now through `update.mjs`):
  install each moving release into `versions\<name>@<version>` (worktree, `pnpm
  install`, `ensure-native`; for a release artifact: download, verify and extract, see
  [The update transaction](#the-update-transaction-v052)) while everything keeps running; start the new core's Dodd
  MCP server once against the workspace (a smoke test); only then move the junctions
  (about 2 ms each); run the new release's migrations and `doctor.mjs`; remove release
  folders nothing uses. A failure before the junctions move changes nothing that runs.
- **Open Claude sessions keep their release.** Node resolves a script started through
  the junction to the real folder, so a session's Dodd MCP server keeps loading its
  files from the release it started with, until the session is restarted. New
  sessions, every hook call and the restarted dashboard get the new release. Restart
  Claude to move every session to it (closing and reopening the app once a day does).
  A session that stays open across two updates keeps its folder too: the server
  writes a lease, and cleanup keeps any folder a live lease names, plus the current and
  previous release. Windows preflight also allows the esbuild service spawned
  by a leased legacy stdio MCP server to keep running in that folder. Other
  helpers using the checkout still block. New client registrations use shared
  HTTP by default, so the legacy stdio case applies only to older open sessions
  and clients configured for stdio.
- **Hooks and instructions** follow the stable junction. From plugin 0.16.1,
  Claude's cached launcher resolves the handlers through its registered directory
  marketplace on every call. The launcher and `hooks.json` themselves stay in
  the plugin cache. After a wiring change, update `dodd@dodd` in each Claude
  profile and restart Claude Code. Keep a stub for one release when replacing a
  hook script so that a session with older wiring can still call it.
- **Tool changes stay additive.** A session that already loaded a tool's schema keeps
  it until it restarts (Claude Code re-reads the tool list, but the model keeps
  the schema it has). New tools and new optional fields are safe; a removed tool, a
  renamed field or a newly required one needs an upgrade note telling users to restart
  sessions.
- **The dashboard still restarts** (it runs the scheduler), but the install happens
  before it stops, so it is down only for the junction move, the migrations and its
  start. Its first page loads compile in the new folder.

```bash
node ops/scripts/versions.mjs status            # the links, the release folders and why each is kept
node ops/scripts/versions.mjs adopt --ws <ws>   # what adopting would do; --yes does it
node ops/scripts/versions.mjs rollback --ws <ws> --yes   # back to the previous committed selection
node ops/scripts/versions.mjs gc --yes          # remove release folders nothing uses, and leftovers of interrupted installs
node ops/scripts/versions.mjs undo --yes        # back to single checkouts (the -legacy folders)
```

**Adopting** (once per install, with the dashboard stopped; Claude sessions may stay
open): `adopt` checks that the core and each pack behind `moduleRoots` sit exactly on a
release tag, clean, with an `origin`, at `<org>\dodd-core` and `<org>\packages\<pack>`
(a pack's `link:../../../../dodd-core` dependency needs that depth). It makes a bare
store per repo (a local clone, its `origin` set to the checkout's), installs the current
release into its folder, smoke-tests the Dodd MCP server, and only then renames each
checkout to `versions\<name>@<version>-legacy` and puts a junction in its place. A
checkout that cannot be renamed (`EBUSY`: a terminal, an editor or another process has
its working folder in it) stops the switch, and the checkouts already moved go back. Open sessions'
Dodd MCP servers keep running through the rename (their working folder is elsewhere,
and Windows allows renaming a folder whose files are loaded). Nothing registered
changes: the MCP registration, the plugin marketplace, `start.bat`, the `CLAUDE.md`
imports and `moduleRoots` all keep naming `<org>\dodd-core` and `<org>\packages\<pack>`.

**Moving packs into the layout** (v0.52). The updater can only move, check and roll back a pack that
is a Git install in the layout. Two commands get one there, each with a preview (no change without
`--yes`), refused while the dashboard runs (`--port`, else `DODD_DASHBOARD_PORT`, else 38472), and
done as one update transaction of kind `install` that a failure or `upgrade.mjs --recover` undoes:

- `dodd packs add <org>/packages/<repo>`: a clean Git checkout exactly at its release tag, with a
  trusted origin, that is not in `state.json` yet (Worktrees on an install adopted before it was
  a release). It is registered at the **same** version: the bare store is cloned from it, the
  release folder prepared, and its covered bytes must equal the checkout's (local changes stop it).
- `dodd packs install <id> [--url <clone url>]`: a pack named in `packages/core-lib/src/pack-catalog.json`
  (the generic Dodd packs; not a trust list). The clone URL is the core's origin with the
  repository name replaced; a core without a Git origin (a release artifact) takes the address of the
  catalog entry's trusted source. A core whose Git origin is not under `Dodd-Zone` needs `--url`, and the
  address must be a trusted source. It installs the highest release whose `host.core` holds the
  running core, verified as a release before and after its packages are installed, and refuses
  (`modules-missing`) when that release lacks a module the folder there has. A non-Git copy at
  `<org>/packages/<repo>` is replaced; with nothing there it is a fresh install, and the command
  adds the `moduleRoots` entry to `dodd.config.yaml` itself (it prints the lines if it cannot).

Both refuse while a dashboard of this org runs: one on `--port` (default `DODD_DASHBOARD_PORT`,
else 38472) that serves this workspace or another workspace in the same org (they load the same
`<org>/packages`), one a workspace of this org has claimed on any other port (its launcher's
claim, `.dodd/run/dashboard-owner.json`), or a listener on `--port` that does not name a Dodd
config file it serves (`/api/workspace-config`). A dashboard of a workspace in another org is left
running, so a second install can add its packs. `--port` takes 1–65535. The first pack of a fresh
org also makes `<org>/packages`.

Either way the old folder is kept as `versions\<repo>@<version>-legacy` until `versions.mjs gc
--include-legacy`, and a pinned or newly installed pack's entry in `dodd.packs.lock.json` follows.
Every store the installer touches gets `core.autocrlf=false` and `core.eol=lf`, so a release folder
has the tag's exact bytes on every machine. `doctor.mjs` lists each `moduleRoots` pack that still
needs `packs add` or `packs install` (`ops/scripts/lib/pack-moves.mjs`; run them from a terminal with
the dashboard stopped, checkouts first, then catalog packs: workspace-automation, widget, GitHub), and a
`moduleRoots` line that names a release folder instead of the link. The updater's `not-in-layout` blocker names `dodd packs add`.

**Undo** puts each `-legacy` folder back at its path (it refuses when one is gone:
`gc --include-legacy` removes them) and sets `state.json` aside; the release folders
stay until you delete `versions\`. After an update, undo returns to the release from
before adopt; the workspace migrations since stay applied.

**Not removed while in use:** a folder is removed only when it is not the current or
the previous release and no live lease names it; even then it is first renamed aside
(refused while a process has its working folder in it) and its native files deleted
(refused while loaded or running), and on any refusal it is put back untouched. A
recursive delete of a folder in use would stop part-way, after deleting its JS files.

## Workspace migrations

A core change that an existing workspace needs (a new config key, a `content.yaml`
kind, a renamed file) ships as a migration, so every install catches up the same
way, however far behind it is. A new workspace from `templates/workspace/` already
has the change and needs none.

The chain starts empty at 0.60.0, the first public release: a 0.60.0 workspace needs no
migration, and the next one is `0021-<slug>.mjs` (`migrations/README.md`). Numbers 0001 to
0020 were used before 0.60.0 and are never reused.

```bash
node ops/scripts/migrate.mjs --ws <workspace>              # status: what each would do
node ops/scripts/migrate.mjs --ws <workspace> --apply      # apply the automatic ones
node ops/scripts/migrate.mjs --ws <workspace> --apply 0021 # one that needs your yes
node ops/scripts/migrate.mjs --ws <workspace> --skip 0021  # decline it
node ops/scripts/migrate.mjs --ws <workspace> --plan --json # dry run: each pending one's plan and declared writes
node ops/scripts/migrate.mjs --ws <workspace> --revert <run> # undo one --apply run
```

**Runs.** Each `--apply` is one run, `<state>/migrations/runs/<run id>/run.json`
(`dodd.migration-run/1`). Every write a migration makes through its context is
journaled write-ahead: the entry and a copy of the bytes it replaces are on disk
before the file changes. If a migration fails, the whole run is reverted and nothing after it runs.
`migrations.json` names the run of each applied migration. `--revert <run>` undoes a
run newest write first. A file that changed since the run is left alone and listed, and
the run ends `partial` (exit 1). A full revert makes the run's migrations pending
again. A saved copy is used only when it matches its recorded sha256. A direct
`apply()` call outside a run, as in a test, is journaled in a run of its own. Writes land at the real path: a write through a link changes the file it points at and keeps the link, and `remove` and `move` refuse a link. A rewritten file keeps its mode, and a revert restores it.

**Writing one:** `migrations/NNNN-<slug>.mjs`, the next free number, exporting:
- `id` (the file name without `.mjs`), `title` (one line);
- `consent: true` when it changes anything outside the workspace (user-level
  settings, memory files), or needs a person to read a dry run first. It then runs
  only when named with `--apply <id>`; `upgrade` and `doctor` list it;
- `detect(ctx)`, read-only: `{ needed: false }` when the workspace already has the
  change, whoever made it; `{ needed: true, plan }` with what `apply` would do; or
  `{ manual }` when a person has to decide (for example two candidate folders);
- `apply(ctx)`: makes the change and returns `{ changed: [paths] }`.

**From `JOURNALED_FROM` (0018) on, so every new migration:**
- an automatic migration writes only inside the workspace and only through
  `ctx.writeDoc`, `ctx.writeFile`, `ctx.remove`, `ctx.move` and `ctx.mkdir`. The
  self-test scans these files for direct `fs` writes, renames, removes and
  `child_process`.
- `detect` also returns `writes: [{ op, path }]` (`op` is `write`, `create`,
  `remove`, `move` with `to`, or `mkdir`; parent folders of a declared path need
  no entry). A write that was not declared, or whose real path leaves the
  workspace, fails the migration before it happens (`undeclared-write`,
  `outside-workspace`), and the run is reverted.

A consent migration may still call a script with `ctx.runScript`; that script needs
its own preview and undo.

Rules:
- **`detect` is the truth.** A workspace changed by hand, or by an old update
  package, must come out `needed: false`, and nothing is written for it.
  `<state>/migrations.json` only records what the runner applied or was told to
  skip.
- **Idempotent.** The runner asks `detect` again after `apply`, and fails the
  migration if it is still needed.
- **Keep what people wrote.** Edit YAML through `ctx.readDoc` and `ctx.writeDoc`,
  which keep comments and order, back the file up under
  `<state>/migrations/backups/` and journal the write. Don't rewrite a whole file.
- **Ask for paths, don't keep them.** `ctx.configFile()` and `ctx.stateDir()` are
  resolved on each call, because a migration may move them.
- **Reuse scripts.** A large change with its own backup and rollback stays a
  script; the migration detects the need and calls it with `ctx.runScript` (a
  consent migration only).
- **Content moves.** A layout change the core makes is a migration, with consent,
  a dry-run plan and a rollback (build it on `ops/scripts/lib/content-move.mjs`). A move that needs judgement (which mission
  a session belongs to, whether a mission is really about Dodd) is a person's:
  `doctor.mjs` reports what looks out of place, and the person runs
  `move-content.mjs` ([maintenance.md](maintenance.md), "Moving content").
- **Test it** in `ops/scripts/migrations.selftest.mjs`: one fixture that needs it,
  one that already has it, and a second `--apply` that changes nothing. The runner
  itself is tested there on the fixture chain in `ops/scripts/fixtures/migrations/`
  (an automatic, a consent and a manual one), through `migrate.mjs --migrations <dir>`.

### Workspaces from before 0.60

Releases before 0.60.0 were never public, and their migrations (0001 to 0020) are not
in this core. A workspace made by one of them must have applied all twenty before it
moves to 0.60.0: run `migrate.mjs` from that older core until it says "Up to date",
then switch cores. `doctor.mjs` names what such a workspace still lacks and points
here: the pre-0.2.0 names (`jarvis.config.yaml`, `.jarvis/`, the `jarvis@jarvis`
plugin, the `jarvis` MCP server), and a `metaMission` key or meta mission from
before 0.5.0. This core no longer reads the pre-0.2.0 names: rename them by hand
with the dashboard stopped (`jarvis.config.yaml` to `dodd.config.yaml`, `.jarvis/`
to `.dodd/`, `jarvis.module.yaml` to `dodd.module.yaml`, `JARVIS_*` settings to
`DODD_*`). Move Dodd's own sessions into a mission with `move-content.mjs`.

An install on such a core cannot reach 0.60.0 with Update now or `upgrade.mjs`: the public
repository's history starts at 0.60.0, so the installed release is not contained in it (the
"cannot fast-forward" blocker), and the old core trusts packs only from its old org. Move it by
hand with the dashboard stopped: point each store in `versions/` at the Dodd-Zone repository and
fetch it, prepare the 0.60.0 core folder and the packs' new releases beside the old ones, switch
the links and `versions/state.json`, then, with the new core, write the pack lock again (`dodd
packs lock`; a pack that is not a Dodd-Zone release is adopted by hash) and run `doctor.mjs`.
The old folders stay until `versions.mjs gc`, so switching the links back undoes the move.

## Checking an install

`node ops/scripts/doctor.mjs --ws <workspace>` checks the tools, the core checkout,
the workspace config and files, the content layout, Claude Code's registration, the
lessons, pending migrations, and whether each pack's `requires.core` fits this core.
It changes nothing ([maintenance.md](maintenance.md), "Checking an install").

## Packs and core versions

Use the [official pack batch](pack-batch.md) to check compatibility before
publishing a core minor. Run it separately from the core release command.

A pack's module manifests may say which cores they work with:

```yaml
requires:
  core: ">=0.3.0"        # space-separated comparators: >=, >, <=, <, =
```

A core outside the range skips that module and says why (System > Jobs, `job-config
validate`, `doctor`). Cores before 0.3.0 reject the key and drop the module, so a
pack adds it only once every install it runs on is at 0.3.0 or later.

## Without the remote

**An installed release** (or a new install) takes the release files from a folder:

1. On a machine with access, download the platform's tarball, its `.dodd-release.json`
   and `SHA256SUMS` from the release page into one folder, and check them there
   ([Verify a release by hand](#verify-a-release-by-hand)).
2. Copy the folder over.
3. On that PC, a new install runs `dodd setup --from <folder>`. The CLI has to get
   there too: `npm install -g @dodd-zone/dodd` needs npm's registry, or install the
   package file `npm pack @dodd-zone/dodd` made on the other machine. An installed
   core runs
   `node <core>/ops/scripts/upgrade.mjs --ws <workspace> --from <folder>` with the
   dashboard stopped.

The same checks run as online, except the two that need GitHub: whether the tag is
on `main` and the attestation. The receipt records the first as `not-checked-offline`
and the attestation as `not-checked` (offline source).
`fetch-release.mjs --org <org> --from <folder>` (or `--cache <dir>`) runs the checks
alone, without installing
([Release artifacts from GitHub](#release-artifacts-from-github)).

**A clone** gets a bundle:
1. `node ops/scripts/release.mjs <version> --finish --bundle <dir>` writes
   `dodd-core-<version>.bundle` (every release tag) and an `UPGRADE.md`.
2. Copy both over.
3. On that PC, run `node ops/scripts/upgrade.mjs --from <bundle>`.

## Two GitHub accounts on one machine

When the core lives under a personal account and the machine's `gh` is signed in
to a work account as well:

- **Commits and pushes** follow git config: an `includeIf "hasconfig:remote.*.url:..."`
  that sets the personal author for the core's remote, and a `url.<ssh-alias>.insteadOf`
  that pushes through the personal key. Dodd reads the core's repo from such a
  rewritten remote (`git@<alias>:owner/name.git`) like any other.
- **Dodd's own `gh` calls** (proposal issues, the CI checks, the
  release PR and the GitHub release in `release.mjs`) follow `DODD_GH_ACCOUNTS` ([configuration.md](configuration.md)).
  `release.mjs --gh-user <login>` overrides it for one release ([Releasing](#releasing)).
- **Your own `gh` calls** in a shell are yours to route (a shell function that
  sets `GH_TOKEN` from `gh auth token --user` for the personal owners).

## Keeping org material out

The core repo may be read by anyone its owner shares it with, so the core must
never hold org or personal values (`CLAUDE.md` in the core). The leak scan checks
this with generic rules plus a private denylist (where it is found:
[modules-and-packs.md](modules-and-packs.md), "Rules for the core"; from a
`.wt` worktree it is found beside the dev clone, and a scan that finds none
prints a warning saying where it looked):
- **`--untracked`** also reads new files git does not track yet. `release` uses it.
- **`--history`** reads every version of every file in every commit. Run it before
  a repo is pushed anywhere for the first time, because history is published too.

On a `work` install, org material stays in the workspace and the org's pack. It
reaches other installs only after a person decides it should.

## Moving folders and renaming

To move a workspace, the core or a pack to new paths, use
`ops/scripts/move-workspace.mjs`. It carries Claude Code, desktop app and Codex
sessions with the folder ([maintenance.md](maintenance.md), "Moving folders").
