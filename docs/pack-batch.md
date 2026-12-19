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
* The candidate must include the pack artifact producer. First activate the
  reviewed pilot in each participating pack's default branch and stage as
  `.github/workflows/pack-release.yml`. Its local reusable `ci.yml` takes
  `candidate` and exports `dist`. The caller tests that pin and supplies it as
  `core-sha` to the existing `pack-build.yml` and `pack-release.yml` workflows
  in Dodd-Zone/.github. Pin both to the same approved full workflow SHA.
  Manual dispatch must only rehearse. A stable published release must run
  the producer with the rehearsal checks and upload SHA256SUMS last.
  Prove those behaviors on the GitHub pack before enabling the other four.
* Preserve the pilot job names and every pack's own checks. The batch requires
  the Windows and Ubuntu Node 24 and 26 checks for v0.60.0, v0.61.0 and the
  candidate, plus the appropriate build or publish job. Keep the release-core
  dist comparison and the ordinary PR, main and tag scans. Widget activation
  stays Windows-only. Revisit the assertions if the pilot matrix changes.
* Use a scoped GitHub App installation token or fine-grained PAT as `GH_TOKEN`.
  Core needs Contents read. For the pack repos grant Metadata, Contents,
  Pull requests, Checks, Commit statuses and Actions read for inspection.
  Writes require Contents, Workflows, Pull requests and Actions write on the
  packs. Use an identity allowed to merge after checks. Keep repository
  protections in place. The publisher itself needs contents:write,
  id-token:write and attestations:write. Keep LEAK_SCAN_DENYLIST in ordinary CI.
  A workflow's own GITHUB_TOKEN can suppress downstream events. See
  [GitHub event triggering](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)
  and [merge permissions and head matching](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request).

## Run the batch

From the core root, substitute the prepared SHA. Keep reports outside the checkout.

```sh
node ops/scripts/pack-batch.mjs 0.64 <sha>
node ops/scripts/pack-batch.mjs 0.64 <sha> --prepare > ../reviewed.json
node ops/scripts/pack-batch.mjs 0.64 <sha> --release ../reviewed.json > ../published.json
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
   pins the candidate in the active caller. Older matrix legs exercise their
   actual versions. CI definitions and committed bundles stay intact. A stale bundle needs a separate fix.
   Reruns reuse the PR or fast-forward a recognized generated branch on
   the same base. A new stage base creates a separate branch. Close stale
   PRs after inspection. Never edit generated branches by hand.
   If stage trails main after a manual release, the compatibility branch starts
   from main and targets stage. The reviewed PR brings the release commits
   back to stage. Reconcile diverged branches before preparing a batch.
3. Review the batch once. Check every `compare` link for the full delta from
   main, including outstanding stage work, workflow pins, version, `url`,
   `head`, matrix run IDs and any failed or pending rows. Keep the original
   UTF-8 report intact. The explicit release command approves the verified
   rows in that file. No approval is inferred from a green workflow.
4. Release repeats validation, merges the exact compatibility PR into stage,
   creates a Release x.y.z PR from stage to main and checks it before merge.
   It checks both parents and the reviewed tree after each merge. GitHub's
   merge API guards only the head. A concurrent base change can leave a
   merge needing inspection. Publication then stops. Main must pass CI and a
   fresh rehearsal on its exact merge SHA. The command creates a lightweight
   tag and stable GitHub release there. Only the existing release event
   producer builds, attests and uploads. After success, stage fast-forwards
   to main. No forced updates, asset replacement or release deletion.

## Evidence and recovery

Each pack progresses independently. Exit 1 indicates pending or failed work or
a moved candidate. Exit 2 indicates a command or global validation error.
Use `--minutes 0` for one observation or allow up to 240 minutes for workflow
waits (default 90). A token must remain valid. To resume after interruption,
repeat the release command with the **original** reviewed file. Existing
merges must match both parents and the tree. A reserved tag must point to the
verified main merge. An existing release must match its marker and tag.
After a failed job, inspect and rerun the full relevant workflow on the same
refs. Partial uploads require producer-side inspection. The command will not
repair them. On drift or collision stop and review the new state before
preparing again. No forced cleanup is attempted.

Attach the JSON to core release review. Require `current` and `ready` plus
the same candidate before publishing core. Each successful row gives repo,
version, host range, tag, peeled commit, release ID and API digests for the
archive, sidecar and checksum marker. Newly published rows also include the
PRs, exact heads and producer run evidence. This is publication evidence.
It does not verify downloaded bytes, attestations or workspace policy.
Refresh the release refs available to the workspace preflight separately
and run core preparation's pack preflight against that same candidate.
Resolve disabled or adopted packs and local pin constraints there.

Offline checks run with `node ops/scripts/pack-batch.selftest.mjs`.
