---
type: Added
summary: "See which repositories you trust and what is installed from them — `dodd packs status` and doctor show `Community: <owner>/<repo>, trusted on <date>`, apart from Dodd-Zone packs"
---

## What changed
- `dodd packs status` lists the packs of trusted repositories in a block of their own, also those that are not installed yet. `--json` has the same under `trust`, and each pack has `community`.
- Dodd compares the Git origin of an installed copy with the repository you trust. A copy from another place stays with the other packs and says where it is from. A copy without an origin that Dodd can read says that this isn't checked. The origin is what the copy says about itself. Dodd doesn't compare its files with the repository here.
- Doctor adds the line to the pack's row, also for a pack without a contract manifest. A trusted repository without a copy here gets an information row.
- If `dodd.packs.trust.json` has a mistake, both say that no repository in it is trusted, and where the mistake is.
- The dashboard has the data ready on its server. The Packs page shows it in a later version.
- `docs/modules-and-packs.md` has a new section, "Trust a repository outside Dodd-Zone".
- Without a trust file, `dodd packs status` and doctor say what they said before.
