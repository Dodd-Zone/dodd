# Review: the History tab, and additions to Waiting

Part of [dashboard.md](../dashboard.md), section "Review `/review`". It replaces the paragraph "**History** holds the latest 20" there, and adds to what it says of `GET /api/review/history` and `loadReviewHistoryItem`. Of the Waiting tab it changes one sentence: after a decision the next item opens by itself only while the focus is still in the decision bar. Whoever has gone on to another place presses **Next**.

**History** (`/review?tab=history`, frame 0038) lists everything that was decided, of every kind, newest first: what became of it, its kind and title, who decided where the store says so, when, and the project. Search, **Kind**, **Outcome** and **Project** narrow it and stand in the address like those of Waiting. The page reads the newest 2,000 decisions; where there are more, a line says so. A store that can't be read is named above the list, the other rows stay, and the count says "at least" ("72 of 72+").

- A row opens the decision beside the list (`?item=<kind>:<id>`), read-only: what was asked, the answer or the reason whole, what it led to, and **Compare files** where the files are still kept. Where they aren't, the panel says so. An earlier decision on the same item has its time behind the id (`question:Q-1@2026-12-02T10:00:00.000Z`), so each row has an address of its own.
- A kept feedback report is shown whole, as it was written.
- **Propose restore**, at an applied update of which a file still differs from how it was before, asks for a reason and makes an update that puts the files back. It writes none of them: the new update waits in Review like any other. If a file changed while the decision was open, nothing is proposed, and what was typed stays. Where it would be refused, the button isn't there, and the panel says why and what helps: a file of the update lies beyond what one search looks through, its change back is longer than a review shows, or it can't be read here now. That is looked at each time the decision is opened.
- **Mark as done**, at an idea that became an issue or a task, asks where it was built (at most 800 characters) and closes the idea in Dodd. The issue or the task stays as it is. The idea keeps its row, which then says "Already done" and where it was built. What the monthly review advises for it stands above. If the idea changed while it was open, nothing is written, and what was typed stays in the field. If it was closed elsewhere, that stands: the panel says so and shows what was typed until **Discard it** is pressed. The filter **Outcome** finds those that are still open: "Sent as an issue" and "Made a task" (`?tab=history&outcome=issue,task`).
- An idea in Waiting that was posted before without an answer from GitHub may have its issue already. The text it would be posted with says so above it, with **Look at the issues**, and it is posted only after "Post this text in <repository> again?" is confirmed with that warning in view.
- An address of nothing that was decided says so. When a store that could know it can't be read, the panel names that store instead.
- An approved lesson is shown whole. The version before it isn't kept, and the panel says so.
- An item that was decided elsewhere leads here from Waiting (**Open in History**), also where the decision came while it was open.
- A link from 0.65.0 to an update, an activation or an Inbound item leads to the same item, in both tabs and at an item's own address. Its id was written in another way then (`currentReviewId` in `lib/review-queue.ts`). The History tab of 0.65.0 named an approval by its receipt (`activation-receipt:<id>`): `receiptHref` in `lib/pages/review-history.ts` looks it up.

## Waiting: a knowledge update that others share, that was interrupted, or whose project is gone

- **Apply** says whose knowledge changes with it: "This also changes the knowledge of BIKE and TRAIL, which share it." With more than four other projects it names three and counts the rest; the fact **Shared with** names all of them.
- When applying a set was interrupted and only some of its files were written, **Reconcile** can't finish it. **Propose restore** beside it asks for a reason and makes an update that puts the old texts of the changed files back. It writes none of them: the new update waits like any other. Once it is applied, Reconcile brings the set back as it was proposed. A file whose change back is too long to show has to be put back by hand. While a file of the set is missing or can't be read, the page only names the set, and says that the file is needed first.
- An undecided update whose project was renamed or removed stands under "Can't be applied", with **Decline** alone, and "Decline all" takes it, too. No page says any more that it can't be read. That is still said of an interrupted set of such a project, which needs the project back and then Reconcile, and of one whose record is damaged. In what `GET /api/review/queue` names under `unread`, this replaces "an undecided knowledge update whose project was renamed or removed" of dashboard.md.

## Waiting: an update beyond the limits of a search

One search looks through a limited number of files ([project-context.md](../project-context.md)). An update whose file lies beyond them can't be applied. It stays among what waits, says why, can be declined, and "Decline all" leaves it out, because an entry in `project-context.yaml` makes it applicable again. An interrupted set of files that lies there is named above the list with its id (`unread`; the first three of several), because it has to be reconciled first.

## Routes

| Route | Does |
| --- | --- |
| `GET /review/history` | Everything decided in Review, newest first, in pages of at most 100. Read only. The tab reads the same list in one go. |
| `GET /review/history/record?id=` | One decision as the panel shows it, its texts as HTML: `<kind>:<id>` for the latest on that item, `<kind>:<id>@<time>` for an earlier one. Read only. |

`loadReviewHistoryItem(id, decidedAt?)` gives the row, the summary, the facts and texts and, for an applied update or an approval of a skill, check or app, the files before and after. Where those aren't kept any more, `gone` says why. When nothing is found and a store that could hold it can't be read, it fails with that store's reason.
