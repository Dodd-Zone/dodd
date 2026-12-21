# Release official packs for a core minor

Use a trusted, installed core development checkout with Node 24 or newer.
Only the official entries in the core pack catalog participate. The command
does not publish core, install packs or change trust. It uses the GitHub API
directly and never runs code downloaded from a pack.

## Before enabling writes

* The candidate must be the full lowercase SHA of the prepared core `stage`
  tip. Its package version must equal the target. Keep that tip fixed through
  the batch and use the same reviewed core tools and catalog. Keep other
  writers off the pack branches during publication.
* A pack may carry a pilot release caller, `.github/workflows/pack-release.yml`,
  but none is required. A pack without one pins nothing. Its pull request run does
  not test the target core, so the batch dispatches `ci.yml` on the branch with
  `core-ref` set to `v<target>`, and requires that run to succeed with every
  `Checks (…)` job green and none skipped, on each OS of the matrix. A
  `ci.yml` without a `core-ref` input leaves the pack `prepared`, never
  `verified`, and exit 1. Where the
  caller exists it must be the reviewed pilot: its local reusable `ci.yml`
  takes `candidate` and exports `dist`, and the caller pins that candidate as
  `core-sha` for the producer workflows in Dodd-Zone/.github at one approved
  full workflow SHA. Manual dispatch must only rehearse. The batch then
  requires the Windows and Ubuntu Node 24 and 26 checks for v0.60.0, v0.61.0
  and the candidate, plus the rehearsal build job. Revisit the assertions if
  the pilot matrix changes. Keep every pack's own checks, the ordinary PR, main
  and tag scans, and Windows-only widget activation.
* This command never merges. Only `--release` tags, and only the annotated release
  tag (see "Who makes the release tag").
* Use a scoped GitHub App installation token or fine-grained PAT as `GH_TOKEN`.
  Core needs Contents read. For the pack repos grant Metadata, Contents,
  Pull requests, Checks, Commit statuses and Actions read for inspection.
  Writes require Contents, Workflows, Pull requests and Actions write on the
  packs. The identity needs no merge permission. Keep repository
  protections in place and LEAK_SCAN_DENYLIST in ordinary CI. The client
  refuses every write except, in a pack repo, branch objects, the compatibility
  refs, its own pull requests, the pilot and `ci.yml` dispatches and the
  annotated release tag.
  A workflow's own GITHUB_TOKEN can suppress downstream events. See
  [GitHub event triggering](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)
  and [merge permissions and head matching](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request).

## Who makes the release tag

Each pack repo has a ruleset that lets only the repository owner create `v*`
tags. `GH_TOKEN` (the App installation token) therefore makes every write
except the tag: the compatibility branch and PRs, the Release PR, the dispatches.
The annotated tag object and its `refs/tags/v<x.y.z>` ref are created with the
owner's own `gh` login, the account that `gh auth token` gives with
`GH_TOKEN`, `GITHUB_TOKEN` and `DODD_GH_ACCOUNTS` removed from its environment.
The tag step is the only place that token is used besides the check below. The
client refuses a tag write when it holds no owner token, so the App token can
never be used for it.

`--release` checks the owner login first, before it opens a PR or touches a
pack: `GET user` must return a user (an App token is refused there) and
`GET repos/<pack>` must show admin on every catalog pack. If `gh` has no login
or the login is not an admin, the command stops with exit 2 and the message
"release tags are created with the repository owner's own gh login", and
nothing has been written. Run `gh auth login` as the owner, or `gh auth
switch` if another account is active, and repeat the same command. `--prepare`
and preview never tag and do not need it. Do not add the App as a bypass actor
of the tag ruleset instead.

## Run the batch

From the core root, substitute the prepared SHA. Keep reports outside the checkout.

```sh
node ops/scripts/pack-batch.mjs 0.64 <sha>
node ops/scripts/pack-batch.mjs 0.64 <sha> --prepare > ../reviewed.json
node ops/scripts/pack-batch.mjs 0.64 <sha> --release ../reviewed.json > ../published.json
```

1. Preview uses only GET. It peels the newest `v<x.y.z>` tag, checks main
   ancestry, reads the exact manifest and reports the pack compatible when its
   range covers the target. An annotated tag on main is a release. A
   lightweight tag never counts, and a tag whose only Release is a draft or
   pre-release does not either. No GitHub Release is needed or created. A
   newer lightweight tag is reported in the row's `warnings`. Only
   the newest annotated tag counts: if it excludes the target the pack needs a
   bump, even when an older tag covered it. A patch such as 0.64.1 never creates a PR,
   even if no tag covers it.
2. Prepare proposes one patch increment per affected pack, synchronized
   across package, manifest and changelog. The upper bound advances one minor
   while preserving the current minimum core. Review any gap by hand.
   It folds outstanding changelog fragments, updates the gate table and
   pins the candidate in the pilot caller when the pack has one. Older matrix legs exercise their
   actual versions. CI definitions and committed bundles stay intact. A stale bundle needs a separate fix.
      If stage already supports the target, the pack stays pending whatever its
   tags or releases say, so a manual version edit is never bumped again.
   Reruns reuse the PR or fast-forward a recognized generated branch on
   the same base. If stage moved while a compatibility PR for the target is
   open, the pack stays pending until that PR is closed or merged. Never edit
   generated branches by hand.
   If stage trails main after a release, the compatibility branch starts
   from main and targets stage. The reviewed PR brings the release commits
   back to stage. If stage has moved on since, so each has commits the other
   lacks, that is accepted only when everything main added is release
   bookkeeping that stage did not also change: changelog files, and a
   `package.json` or `dodd.pack.yaml` whose only difference is the version
   field. A changed pilot caller or contract table is refused. The files taken
   from main are listed as `fromMain` in the row. The compatibility commit then takes
   main's side and has both as parents, so the Release PR merges cleanly and the
   folded changelog is not reverted. Any other content on main, or a file both
   sides changed, is a real divergence: reconcile it before preparing a batch.
3. Review the batch once. Check every `compare` link for the full delta from
   main, including outstanding stage work, workflow pins, version, `url`,
   `head`, matrix run IDs and any failed or pending rows. Keep the original
   UTF-8 report intact. The explicit release command approves the verified
   rows in that file. No approval is inferred from a green workflow.
4. Release **never merges** and dispatches nothing. A maintainer merges each PR
   with a merge commit, and the command resumes after every merge: first the
   compatibility PR into stage, then the `Release x.y.z` PR from stage to main
   that the command opens. Until a PR is merged the row stays pending and
   nothing is written. The saved report is not proof: on every run, before it
   opens or tags anything, the command re-reads the rehearsal and CI runs for
   the reviewed head (matched by head SHA, event, workflow and branch, since GitHub clears a
   run's pull requests once the PR merges), including the run on the target core with every operating
   system passing and none skipped. A red, missing or pending run blocks it.
   After each merge it checks both parents and the reviewed tree. GitHub's merge
   API guards only the head, so a squash, a rebase or a concurrent base change
   stops publication for inspection. Main's push CI and checks on the merge
   commit must pass too, though they cover the released cores only. The command
   then creates, with the owner's login, an **annotated tag** `v<x.y.z>` on that commit, with the message
   `Dodd <pack> pack <x.y.z>`. Stage is not touched: it trails main by that
   merge until the next compatibility PR brings it back. It creates no GitHub
   Release, so a pack's release-event workflow does not run. If main moved on
   after the merge, the tag still goes on the merge commit while it is on main,
   never on main's tip. An existing tag on another commit, a lightweight tag or
   any other message is refused. No forced updates or release deletion.
   Publication lives in `ops/scripts/lib/pack-publish.mjs`: moving to GitHub
   Releases later changes only that function.
5. Pass `--adopted <dodd.pack.yaml>` once per adopted pack that is not in the
   catalog, for example from the workspace's installed copy. A pack whose range
   excludes the target is listed under `adopted` and makes `ready` false.

## Evidence and recovery

Each pack progresses independently. Exit 0 means every pack is compatible,
verified or published and no adopted pack is blocked. Exit 1 means not ready:
pending, failed or needed work, an adopted pack the target would break, or a
core candidate that moved while the command ran. Exit 2 means a command or
global validation error, including a candidate that had already moved at the
start. Use `--minutes 0` for one observation or allow up to 240 minutes for workflow
waits (default 90). A token must remain valid. To resume after interruption or
after each maintainer merge, repeat the release command with the **original**
reviewed file. Existing merges must match both parents and the tree. An existing
tag must be annotated, on the verified merge commit and carry the command's
text, or the run stops. Repeating or running it twice at once makes one tag.
After a failed job, inspect and rerun the full relevant workflow on the same
refs. On drift or collision stop and review the new state before
preparing again. No forced cleanup is attempted.

Attach the JSON to core release review. Require `current` and `ready` plus
the same candidate before publishing core. Each successful row gives repo,
version, host range, tag and peeled commit. Newly published rows also include
the PRs, exact heads and workflow run evidence. This is publication evidence.
It does not verify release assets, attestations or workspace policy.
Refresh the release refs available to the workspace preflight separately
and run core preparation's pack preflight against that same candidate.
Resolve disabled or adopted packs and local pin constraints there.

Offline checks run with `node ops/scripts/pack-batch.selftest.mjs`.
