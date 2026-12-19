# Preview official pack compatibility

Use a trusted, installed core development checkout with Node 24 or newer.
Only the official entries in the core pack catalog participate. The command
does not publish core, install packs or change trust. It uses the GitHub API
directly and never runs code downloaded from a pack.

* The candidate must be the full lowercase SHA of the prepared core `stage`
  tip. Its package version must equal the target. Keep that tip fixed through
  the batch. Use a read-only GitHub token in `GH_TOKEN` for higher API limits.

```sh
node ops/scripts/pack-batch.mjs 0.64 <sha>
```

1. Preview uses only GET. It peels stable published tags, checks main ancestry,
   reads the exact manifest and skips compatible releases. Missing assets
   leave a skipped pack pending. A compatible manual tag on main without a
   published release also stays pending. Finish publication separately before
   relying on its assets. The batch never creates another bump for that tag. A patch such as 0.64.1 never creates a PR,
   even if no release covers it.

The preview checks that the release caller exists and preserves the minimum core version.
Reconcile divergent branches or gaps in compatibility by hand.

Each pack progresses independently. Exit 1 indicates pending or failed work or
a moved candidate. Exit 2 indicates a command or global validation error.

Offline checks run with `node ops/scripts/pack-batch.selftest.mjs`.
