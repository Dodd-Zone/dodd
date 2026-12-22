---
type: Added
summary: "Trust one pack repository outside Dodd-Zone — `dodd packs trust <owner>/<repo>` shows what it holds and records your yes, and `dodd packs untrust <id>` takes it back"
---

## What changed
- `dodd packs trust <owner>/<repo>` reads a GitHub repository and shows its numeric ID, its newest release that this core can run, what the pack says it adds and asks for, a copy that is installed already and where that one is from, its licence, its changelog, whether GitHub attested the release, and how many packages it needs. It ends with a plan ID and writes nothing. The same command with `--write --expected-plan <planId>` reads everything again and records the trust only if nothing changed in between.
- The record is in `dodd.packs.trust.json` in the workspace. One repository is trusted for one pack. Dodd's own trust in Dodd-Zone stays in its code, and the file can't change it. A file with a mistake in it grants nothing, and the error says where the mistake is without repeating a value.
- **Trust installs nothing and updates nothing.** The pack lock and the packs you adopted by hash stay as they are. Updates from a trusted repository come with a later version.
- Dodd refuses:
  - a pack ID that a Dodd-Zone pack or another trusted repository has;
  - a repository that was deleted and made again;
  - a release whose tag moved to another commit. A deleted tag is shown, not refused;
  - a release without an attestation, or one that could not be checked, when earlier ones had it;
  - a release that is too large, or whose files have other names on Windows or macOS;
  - a pack with more npm packages of its own than the one in its root, because Dodd can't check their install scripts yet;
  - a pack that says it needs install scripts. **A package that needs one without saying so is not found here.**
- Reading a repository runs nothing from it. For a private repository Dodd uses the sign-in that Git and `gh` already have. It stores no token and shows none.
- `dodd packs untrust <id>` removes the record, also when a later Dodd-Zone pack took the ID. An installed copy keeps running. With `--stop` the pack is also switched off.

## Upgrade steps
- **Optional:** to trust a repository, run `dodd packs trust <owner>/<repo>`, read what it shows and run the command it ends with.
