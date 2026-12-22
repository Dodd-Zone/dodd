---
type: Added
summary: "See which packs come from repositories you trust — `dodd packs status` and doctor show `Community: <owner>/<repo>, trusted on <date>`, apart from Dodd-Zone packs"
---

## What changed
- `dodd packs status` lists the packs of trusted repositories in a block of their own, also those that are not installed yet. `--json` has the same under `trust`, and each pack has `community`.
- Doctor adds the line to the pack's row. A trusted pack that is not installed gets an information row.
- If `dodd.packs.trust.json` has a mistake, both say that no repository in it is trusted, and where the mistake is.
- The dashboard has the data ready on its server. The Packs page shows it in a later version.
- `docs/modules-and-packs.md` has a new section, "Trust a repository outside Dodd-Zone".
- Without a trust file, `dodd packs status` and doctor say what they said before.
