---
type: Fixed
summary: "Inbound stays open when a source fails in an unexpected way, Overview shows every dated step, and a pack's source says what is wrong and what to do"
---

## What changed

- **A source whose code returns or throws a failure that is not text** took the whole Inbound page down, or looked like a source with nothing in it. It is named as failed now, and the other sources stay.
- **A cache file that no provider presents:** records without a key fell into one. Each stands in the list now; it can't be archived or made a task, because it has nothing to be recognised by. A key or a title that is a number counts as text.
- **Inbound says only what it knows:** a record whose source could not be fetched is not called gone, one that is gone no longer offers Archive and Make a task, and one of a pack that doesn't run says so. A job or a page of a pack that is refused no longer counts as a missing source; Overview and Versions name it. Two sources whose filters share a name in the address show both labels.
- **Overview:** "Coming up" shows 20 steps and a button for the others, instead of leaving them out. A failed job says that it runs again now, or that it is switched off. Paused and finished projects no longer count as quiet ones.
- **Pages of packs:** a source whose last fetch failed never says "0", and one that was never fetched says that. The advice under it fits the cause: run the job, turn it on, give the fetcher what it lacks, or look for a newer version of the pack. Wide columns stand in the open record, so that a row's title keeps its place.
- **Keys:** `j` and `k` in the controls around one list no longer step through another list on the same page.
