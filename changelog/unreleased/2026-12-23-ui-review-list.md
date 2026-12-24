---
type: Changed
summary: "Review is one list of everything that waits for your decision, and you decide each item in the panel beside it."
---

## What changed
- Questions, lesson candidates, lesson changes, knowledge updates, activation, ideas and Inbound requests stand in one list, the one that waits longest on top. Search, kind and project narrow it.
- The owner actions of roadmaps are in the list and in every number of Review: the menu, the tab and a project's page.
- An item opens beside the list: the text, the files before and after, what it rests on, and what each choice does. On a phone it is a page of its own.
- A decision applies to what you read. If the item was changed while you had it open, you see the new text first.
- What you type for a decision is kept with its item in this browser until the item is decided. Another item, another page and a reload don't lose it.
- If something was decided elsewhere, the panel says when, and nothing is written again.
- A lesson that would go to every session, or would guard tool calls, says so and needs your yes that you read it.
- Before an issue is posted on GitHub you read its exact text with the result of the leak scan. It is posted only as you previewed it.
- A knowledge update that can't be applied, for example because its file has changed or is gone, stands in a group of its own, "Can't be applied", and isn't counted.
- After a decision the next item opens by itself. The number in the menu is the number of items you can decide now.
- Under what waits stand the last five decisions, "Recently decided", and "All history".
- When a damaged `dodd.config.yaml`, or a pack's folder that can't be read, may hide a request, Review says so, and the number in the menu and on Overview says that there may be more, such as "3+".
- When one kind can't be read it is named above the list, and the others stay.
- A question file that holds JSON but no question is left out of every list of questions. Before, it could break the whole list.
- The Activation tab is gone: skills, checks and apps wait in the list with everything else.
- The history is a tab of its own, as before.
- For people who build on Dodd: `decision_ask` takes optional `references` and `sessions`, a question answered or withdrawn by a click in the dashboard carries `answer.decidedBy: "me"`, and `dodd open --path` accepts an address with two values in its query.

## Upgrade steps
None.
