---
type: Changed
summary: "Versions and updates: the update history lists every past attempt, and only a release tag on main is offered."
---

## What changed

System > Versions and updates has a real update history. It starts with the last release check and lists the attempts to update,
newest first: what changed, where it was started, why it failed, and how it ended. "Show 20 more" brings older ones. The log and the
updater's own words are in a fold under the last attempt.

- A newer release is now a version tag on `main`, as for the updater. A tag on another branch was offered before, and the update then refused it.
- An update counts as running for 30 minutes after its last step, in the alert and in the history alike. It was 10 minutes in one and 30 in the other.
- When going back after a failed update did not finish, the two commands to choose from stand there to copy.
- Before the first release check a row says "On", and "Releases not checked yet" stands once, under the title.
- An open pack says how many of its jobs can't be read. Two packs with one name each show their own jobs.
- What is wrong in a settings or job file is said in a sentence.
- A list without a search and without a filter no longer shows a number such as "6 of 6".

`GET /api/install/history` has a new field, `kind`: `update`, `restart` or `either`.
