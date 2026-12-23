---
type: Changed
summary: "Versions and updates: an open pack says first why it does not run, then its pages and jobs, with its settings in a fold."
---

## What changed

In System > Versions and updates, the core or a pack opens beside the list like every other record: Escape and Back close it,
and on a phone it is the page. It says first what a press of the switch did, or why the pack does not run, then what the pack
does, its pages, how many of its jobs are on, and its release. The folder, the settings and the names of the secrets are in the
fold Details. A long folder is no longer broken inside a word, and code in a pack's description is drawn as code.

The open row is read on its own from `GET /api/versions/record?id=`, so the list no longer sends every pack's folder and settings.
A page of a pack that is off or can't run says the same, with a link to its switch.
