# Prepare official pack compatibility changes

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
* This command never tags, releases or merges. How a pack is released is
  outside it.
* Use a scoped GitHub App installation token or fine-grained PAT as `GH_TOKEN`.
  Core needs Contents read. For the pack repos grant Metadata, Contents,
  Pull requests, Checks, Commit statuses and Actions read for inspection.
  Writes require Contents, Workflows, Pull requests and Actions write on the
  packs. The identity needs no merge permission. Keep repository
  protections in place and LEAK_SCAN_DENYLIST in ordinary CI. The client
  refuses every write except, in a pack repo, branch objects, the compatibility
  refs, its own pull requests and the pilot and `ci.yml` dispatches.
  A workflow's own GITHUB_TOKEN can suppress downstream events. See
  [GitHub event triggering](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)
  and [merge permissions and head matching](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request).

## Run the batch

From the core root, substitute the prepared SHA. Keep reports outside the checkout.

```sh
node ops/scripts/pack-batch.mjs 0.64 <sha>
node ops/scripts/pack-batch.mjs 0.64 <sha> --prepare > ../reviewed.json
```

1. Preview uses only GET. It peels stable published tags, checks main ancestry,
   reads the exact manifest and skips compatible releases. Missing assets
   leave a skipped pack pending. A compatible manual tag on main without a
   published release also stays pending. Finish publication separately before
   relying on its assets. The batch never creates another bump for that tag. A patch such as 0.64.1 never creates a PR,
   even if no release covers it.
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
   If stage trails main after a manual release, the compatibility branch starts
   from main and targets stage. The reviewed PR brings the release commits
   back to stage. Reconcile diverged branches before preparing a batch.
3. Review the batch once. Check every `compare` link for the full delta from
   main, including outstanding stage work, workflow pins, version, `url`,
   `head`, matrix run IDs and any failed or pending rows. Keep the original
   UTF-8 report intact. The command never merges, enables auto-merge or
   releases. A maintainer reviews and merges each pack PR.

Each pack progresses independently. Exit 1 indicates pending or failed work or
a moved candidate. Exit 2 indicates a command or global validation error.
Use `--minutes 0` for one observation or allow up to 240 minutes for workflow
waits (default 90). A token must remain valid.

Offline checks run with `node ops/scripts/pack-batch.selftest.mjs`.
