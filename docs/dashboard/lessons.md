# Lessons `/library/lessons`

**Lessons** (`/library/lessons`) lists on the page kit what the agents have learned and whether it works, in groups:
*Waiting for approval* (no session gets it yet), *Recurring* (its problem came back since it was last made stronger),
*Working*, *Never used* (no session ever got it) and *Not in use* (superseded or retired). A row has the lesson's id and
title, how it is delivered, its deliveries in 14 days, its recurrences, and when a session last got it. `q`, `status`
(`waiting`, `recurring`, `working`, `unused`, `inactive`), `category` and `lesson`, the open one, are in the address.
- **The open lesson** stands beside the list above 1240px, in a sheet below that, and on a full page with Back on a
  phone: its summary and the text of its file, how sessions get it, the words in a message that set it off, the folders that it is
  limited to and, in the fold "Which tool calls", the patterns of its file, its numbers with every recurrence (the newest first, each a
  link to the session log that names it), why it should be made stronger, and its file and `sources:`, each with a button that
  copies the path from the workspace's folder. **Mark verified** sets `last_verified` to today. **Give it to every session**
  (rung 4) and **Ask before matching tool calls** (rung 5) apply a proposed escalation: each asks first, and is approved at
  once. While a change of the lesson waits for approval, a line with **Review** says so in its place. No button is there while
  the lesson's file is missing, not valid or can't be read. `GET /api/lesson?id=` answers with one lesson for the panel.
- **What can't be read** is named above the rows: a lesson file that is not valid, the log of the deliveries
  (`.dodd/lessons/fired.jsonl`) or the queue. The numbers that come from it are "–", and the lesson's state is "Unknown".
  While lessons are paused, a line says so and every lesson waits for approval. Opening the page writes nothing.
- **What waits** is decided in Review and only linked above the list, with its number: the lesson candidates
  (`/review?kind=candidate`) and the changes of lessons (`/review?kind=lesson`). A single one opens at once. The old
  addresses of the queue (`?tab=queue`, `?candidate=<id>`) lead there. A candidate isn't edited on the page: Accept writes
  its own wording, "Ask for changes" sends a note, and `lessons.mjs accept` takes other texts (`--use-suggestion`: the advised ones).
- **What the last intake could not read** is named above the list, file by file, with the reason
  ([lessons.md](../lessons.md), "The queue").
- **Lesson approval** has an older page under Review, `/review/lessons` (frames 0161 and
  0129), where `/library/lessons?tab=pending` leads. The waiting changes are a narrow
  list; the selected one (`?lesson=<id>`, else the first) sits beside it (on a phone it opens on
  its own, with Back), with the approved and proposed value of every changed field (a new
  lesson says "No approved version" once and lists each field with its proposed value), the
  evidence (the `sources:` of the lesson file the digest covers; for a removal, of the
  last approved lesson), how sessions get it now and after approval (beside the comparison when
  the pane is wider than 960px, else below it; Advisory,
  Always, Guard: asks or refuses, Removed, or Not delivered), both digests in full, a checkbox, the line "Applies on
  this machine." and **Approve change** or **Approve removal**. The action
  block stays in reach at the foot of the window. Sessions use the last approved
  version until then. `POST /api/lessons/<id>` with `action: "approve"` accepts
  only a same-origin request from this page (403 otherwise; 409 when the lesson
  changed since the page loaded). **Accept** on a candidate approves the
  new lesson in the same request. With no approval state on this machine
  (or a damaged one) no lesson is injected, and this page offers **Approve current
  lessons** (the Lessons tab only links to it): the set it approves, as committed at git HEAD (`POST /api/lessons`
  with `action: "approve-current"` and the digests shown, same-origin only).

See [lessons.md](../lessons.md).
