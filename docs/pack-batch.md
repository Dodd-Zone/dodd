# Release the official packs for a new minor version of the core

For maintainers. `pack-batch.mjs` finds which packs in the core's catalogue don't cover the coming version, prepares a pull request in each, and tags what you merged. It never merges, never
publishes the core, never installs a pack, and runs no code from a pack.

```sh
node ops/scripts/pack-batch.mjs 0.64 <sha>                                                # look; changes nothing
node ops/scripts/pack-batch.mjs 0.64 <sha> --prepare > ../reviewed.json                   # one pull request per pack
node ops/scripts/pack-batch.mjs 0.64 <sha> --release ../reviewed.json > ../published.json # go on after each merge
```

`<sha>` is the full commit at the tip of the core's `stage`, whose `package.json` has the target version. Don't move `stage` until the batch is done, and let nobody else write to the packs' branches.
Keep the reports outside the checkout, unchanged.

## Steps

1. **Look.** A pack is ready when its newest annotated tag `v<x.y.z>` on `main` covers the target. A lightweight tag never counts. A patch version of the core never needs a new pack version.
2. **Prepare.** Each pack that needs it gets a branch and a pull request into `stage`: patch version up by one, the range of core versions extended by one minor, changelog fragments folded. Its
   `ci.yml` is started against `v<target>` with the input `core-ref`; without that input the pack stays `prepared` and can't be released.
3. **Review** every `compare` link in the report: also other work that waits in `stage`, workflow pins, and rows that failed or wait.
4. **Release.** Run the command, merge what it asks for **with a merge commit**, run the same command with the **first** report again. First the pull request into `stage`, then the one from `stage` to
   `main` that the command opens, then it makes the tag. Before each step it reads the runs again: a red, missing or skipped one stops it. A squash or a rebase stops it too.

Adopted packs outside the catalogue: `--adopted <path to dodd.pack.yaml>`, once for each.

**Exit codes:** 0 ready; 1 not ready (something waits, failed, or `stage` moved); 2 a wrong call or a general error. `--minutes <0-240>` is how long it waits for runs (90 unless set).

## Two logins

| Login | For | Needs |
| --- | --- | --- |
| `GH_TOKEN`, an App installation or fine-grained token | Everything except the tag | Core: Contents read. Packs: Contents, Workflows, Pull requests, Actions write; Metadata, Checks, Commit statuses read |
| The repository owner's own `gh` login | Only the annotated tag, because a ruleset lets only the owner make `v*` tags | Admin on every pack |

`--release` checks the owner's login first, and writes nothing without it: run `gh auth login`, or `gh auth switch`. Don't make the App an exception in the ruleset.

## When something is in the way

- **Interrupted, or just merged:** the same command again. Twice makes one tag.
- **A job failed:** repair it, start the whole workflow again on the same commit, then the command.
- **`stage` of a pack moved** while its pull request is open: merge or close that one first. Never edit the made branches.
- **`main` has commits that `stage` lacks:** changelog files and version numbers are taken back by itself (`fromMain` in the report). Anything else you sort out before.
- **`stage` already covers the target,** without a release: the pack stays pending; release it by hand.
- **A tag exists** on another commit or with another text: refused. The command deletes and forces nothing.

Attach the last report to the review of the core's release: it must say `current` and `ready` for the same commit. Test without network: `node ops/scripts/pack-batch.selftest.mjs`.
