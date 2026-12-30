---
type: Changed
summary: "Claude Code knows Dodd's rules without asking first: they are now a file in your workspace."
---

## What changed

- Until now `CLAUDE.md` imported the rules from Dodd's own folder. Claude Code asked "Allow external CLAUDE.md file imports?" at its first start, with No chosen. After a No the question didn't come again and Dodd's rules stayed missing; `claude -p` with no answer yet ran without them, too.
- The rules are now in `.claude/rules/dodd-core.md` in your workspace, a copy that setup and each update write. Your own rules stay in `CLAUDE.md`.
- If you edit the copy, no update replaces it. An older Dodd doesn't replace the copy of a newer one either, for example on a second computer. `doctor.mjs` and the Health page say when the copy was edited, is missing, is older or newer than this Dodd, or loads twice.
- `dodd update` and `upgrade.mjs` say at the end when they changed `CLAUDE.md` or wrote the file, and what is left to do by hand. The page Versions and updates says it, too. The update to this version is still shown by the Dodd you have now, so `dodd update` doesn't say it this time: its log does.
- Codex and Antigravity get the same rules as before, through `AGENTS.md`.
- A pack's rules are still outside the workspace, so with such a pack Claude Code still asks.

## Upgrade steps

- **Automatic:** the update writes the file and changes the import in your `CLAUDE.md` to it. It does the same when you changed the path in it. If you removed the import, the rules load again. If `CLAUDE.md` leads to your own version of the rules, nothing is changed. The file is written also when the rules load from another place; `doctor.mjs` then names that place. A file that holds only its first line stays: that is how you do without the rules. An import of Dodd's rules in `CLAUDE.md` then changes to that file too, so none load. Your own file of that name is moved to `dodd-core.own.md` beside it. Every case: "Dodd's rules and updates" in `docs/setup.md`.
- **Workspace in Git or on several computers:** commit `.claude/rules/dodd-core.md` together with `CLAUDE.md` (`git add` it: it is a new file); without it the other computer has no rules. Computers with different versions of Dodd can share it: the newest rules stay.
- **Back to the version before:** `dodd rollback --yes --revert-migrations` also takes the file away and puts the old `CLAUDE.md` back. Without `--revert-migrations` both stay and work; an older `doctor` then says that no import is `CLAUDE.core.md`. Don't add that import, or the rules load twice. If the way back says that it left `.claude/rules/dodd-core.md` alone, delete that file, for the same reason.
- **After:** if you use Codex or Antigravity, run `dodd sync codex` or `dodd sync antigravity` once.
