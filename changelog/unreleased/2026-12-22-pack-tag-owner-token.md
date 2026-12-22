---
type: Fixed
summary: "pack-batch tags releases with the owner's login — pack-batch --release creates release tags with the owner's gh login and checks it before it writes anything."
---

## What changed
The pack repos only let the owner create `v*` tags, so the tag step of `pack-batch.mjs --release`
failed with the App token. The annotated tag object and ref are now written with the owner's own
`gh` login; every other write keeps `GH_TOKEN`. Before any pack is touched, `--release` checks that
login (a user with admin on every official pack) and stops with a clear message if it is missing.
The client refuses a tag write that has no owner token. The selftest records which credential each
step uses, and fails on the old code. `docs/pack-batch.md` has the new section. `release.mjs
--finish` already pushes the core tag with the local git credentials, so it is unchanged.
