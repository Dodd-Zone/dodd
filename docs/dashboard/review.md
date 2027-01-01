# Review `/review`

Everything that waits for your decision, in one list, the oldest first. **Waiting** has what is open, **History** what was decided. Nothing here is decided by an
agent.

| Kind | What it is | Your choices |
| --- | --- | --- |
| Question | An agent, task or job asks one thing | An answer, **Another answer**, dismiss |
| Questions | Several at once, on a page of their own ([below](#a-round-of-questions)) | Answer, discuss, dismiss |
| Lesson candidate | Something sessions could know ([lessons.md](../lessons.md)) | Accept, merge, reject |
| Lesson change | A lesson is new or was edited | Approve, or edit it again |
| Knowledge update | An agent leaves a change of a document to you ([project-context.md](../project-context.md)) | Apply, decline |
| Activation | A skill, a check or an app changed ([activation.md](../activation.md)) | Approve; the approved version runs meanwhile |
| Idea | A change to Dodd that a session proposed | Issue, task, lesson, merge, reject, done |
| Inbound request | An item from outside that asks you | Open it at its source, archive |
| Feedback report | An agent reports a fault of Dodd | Keep, reject |

## Waiting

Open an item to see its text, the files that would change and where it came from. **Compare files** shows before and after.

- **A decision counts for what you saw.** If the item changed meanwhile, nothing is written and you see the new text first.
- **Ask for changes** sends a candidate, an idea or an update back to the agent with a note. It decides nothing.
- **A repeated failure** of a tool that lessons aren't shown before, such as `Edit`, comes as a lesson candidate without a trigger, and its text says so. No session gets it until you add one.
- **Select** lets you reject several candidates and ideas with one reason.
- **An issue on GitHub is public.** You see the exact text and the result of the leak scan before you confirm. After a finding the button is **Post anyway**.
- **An idea that was sent before without an answer from GitHub** may have its issue already. Look at the issues before you confirm it again.
- **Rejecting a feedback report deletes it for good.**
- An agent's text is shown as it was written. A reason or a note has at most 800 characters, the reason for a restore 2000.
- A damaged store is named above the list and never written over.
- What you type stays in this browser until the item is decided. If no answer came, press **Check again**; nothing is sent twice.
- A warning that a lesson would go to every session, or that a guard would stop calls, asks for one more tick.
- **Paused:** there are lessons, skills, checks or apps, but no approved set on this computer yet, or the record of it is damaged. The notice has the button; with nothing to approve and no record there is no notice.

### A round of questions

A round is one row, "3 of 8 answered". It opens `/review/round/<id>`.

- A linked document stands beside the questions and stays in view while you scroll. In a smaller window it is a pop-up, and on a phone a page of its own.
- Answer in any order. What you type is saved at once, also in a second window.
- **Take all recommendations** fills the open questions that have one; **Undo** takes them back.
- **Look and send** shows what will go. You can send a part now and the rest later.
- **Discuss before deciding** sends a note in place of an answer. The reply appears there.
- You can change a sent answer until the agent has read it.
- Dodd can't wake an agent. **Copy a line for the agent** gives you a sentence to paste into its session.
- **Dismiss this round** closes what is open. What you sent stays.
- **In the history** a round is one row from its first sent answer on, "4 of 8 answered, 4 still open", or "Withdrawn" with the reason. The row goes when its only sent answer goes back into discussion.

### Knowledge updates

**Apply** names the other projects that use the same document. An interrupted set offers **Reconcile** or **Propose restore**. If its project was renamed or removed,
it can only be declined.

A correction that an agent applied itself doesn't wait here. It stands in the history, marked **by Agent**.

## History

All decisions, the newest first, with filters for kind, outcome and project. A row opens what was asked, your answer and what came of it.

- **Propose restore**, at an applied update, makes a new update with the earlier text. It waits in Review like any other.
- **Mark as done**, at an idea that became an issue or a task, closes it in Dodd only.
- A rejected feedback report is deleted and has no row. Of a lesson only the last approval is kept.

## As data

All of these only read:

| Route | Gives |
| --- | --- |
| `GET /api/review/queue` | What waits. Each item has `actions` with the exact `call` that decides it |
| `GET /api/review/item?id=<kind>:<id>` | One item in full, with `status`: `waiting`, `decided`, `unknown` (404) or `unread` (503) |
| `GET /api/review/history?kind&project&q&before&limit` | What was decided, at most 100 at a time |
| `GET /api/ties?project`, `?mission`, `?roadmap` | What waits and which agents work there |

An action says what it `needs` (`confirm`, `reason`, `note`, `text`, `target`, `reviewed`), what is `optional`, what to `preview` before, and its `risk`: `public` or
`outside` the workspace. A list that could not read a store says so in `unread`, with `partial: true`.

A write carries the digest that the item was shown with (`expected`). If it no longer fits, the answer is 409 with `reason: "changed"` or `"decided"`, and nothing is
written. The same call sent twice counts once. Approving, applying, declining, asking for changes, rejecting several, sending a round and
posting an issue work only from the dashboard's own page. A program on this computer can still answer a question, and accept, merge or reject a lesson candidate or an idea. `lib/review-queue.ts` has the shapes.
