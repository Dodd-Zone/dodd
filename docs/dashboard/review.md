# Review `/review`

Everything that waits for the owner's decision is in one list, and each item is decided in the panel beside it.
Two tabs: **Waiting**, with its count, and **History** (`?tab=history`).

## Waiting

The list (frame 0037, phone 0039) holds questions, [rounds of questions](#a-round-of-questions), lesson candidates, lesson changes, knowledge updates,
activation, ideas, Inbound requests and the feedback reports of agents, the one that waits longest on top. A row has the kind, what is asked, a line under it
(the answers of a question, or what the main choice does and to what), the risk, who asked, since when and the project. Search, **Kind** and **Project** narrow it
(`?q=`, `?kind=lesson,question`, `?project=ORBIT`, `none` for items without one). An Inbound request says where it is
("acme/orbit#17"). Under the queue stand **Your roadmap steps** (Kind: Your step). They are counted and found like the rest, at the project
of their task or else of their roadmap, and lead there, as they are done there. Three groups are for
information and are not counted: **Can't be applied** (a knowledge update whose file has changed or gone, that is too large or can't be read
here, or whose project was renamed or removed: it can be declined, and often sent back with a note), **Can't be decided yet** (the row says why)
and **Held back** (lesson candidates over the weekly limit), which is folded at first. A store that
can't be read is named above the list, the other kinds stay, and the count says "at least" ("9+"). So it is with a damaged `dodd.config.yaml`,
or a pack's folder or file that isn't there or can't be read: requests may be missing then, and the list says why. A pack that this computer never had, and only the list that computers share names, is no fault and isn't named.

**Recently decided** stands under all of them, also when nothing waits: the last five decisions, each a link to its place in the History, and
**All history**. It is read after the list, so the list doesn't wait for it. When something newer may be missing, one line says so.

**Several at once.** **Select** puts a box before each lesson candidate and idea, the only kinds that can be rejected
together. **Reject 2** takes one reason and sends it for each of them, as it was shown when it was chosen
(`apps/control-plane/lib/review-several.ts`). What didn't go through is named with its reason. What can be tried again stays chosen;
one that was changed or decided meanwhile doesn't, so it is read before it is chosen again. The reason stays until all are through,
and is kept in this browser. Under **Can't be applied**, **Decline all 3** closes the updates that the filter shows after a
question, each with its own request; one that fails is named and stays.

**Paused.** While lessons or activation have no approved set on this machine, or the record of it is damaged, an alert says so. For
activation it stays away while there is no skill, check or app to approve; a skill folder, the projects folder, a project's folder or
its `project.yaml` that can't be read is never taken for none, and a line says that the set can't be read. A lesson that was accepted
and isn't committed is left out of the set: the alert then names the two approvals that are left, the set and then that lesson, which
opens after the first one. **Look
at the set** lists what would be approved, a check with its commands in full, and only there, with the box ticked, is **Approve current
set**. It approves exactly the texts that were listed; a set that changed meanwhile is listed again and needs a new tick. Every page that
names this fault takes its words from `apps/control-plane/lib/review-paused.ts`.

**The panel** (`?item=<kind>:<id>`, frames 0037 to 0040) has two tabs. **Summary** shows the text, the fields that
change, the files, the evidence and, closed, the revision details. **Compare files** (`?pane=compare&file=2`) shows each
file before and after. The Decision bar stays at the bottom: each choice says what it does, or what it still needs. On a
phone the panel fills the screen, with Back.

**An item's own page** (`/review/<kind>/<id>`) shows and decides the same, from the same code. **Open full page** in the panel leads
there and keeps the filter and the open tab; "What waits" and the trail lead back to the queue with that filter. An id is one part of the
address, so a "/" in it is written `%2F`. After a decision nothing else opens by itself. An address of nothing that waits says that it
was decided and when, that nothing records what became of it, or, for an item that goes away while it is open, that it doesn't wait any more. A
kind that doesn't exist shows "Page not found", with HTTP 200, because the loading screen was already sent.

- The panel offers what the item's `actions` say and nothing else; it knows no kind. `apps/control-plane/lib/review-decision.ts` turns
  the actions into choices, and `scripts/review-page.selftest.ts` holds every kind to it.
- A decision goes to the item and the revision that were on the screen. If the item was changed while it was open, nothing
  is written: the new text is shown, what was typed stays, and **Review it** comes before the choices. If it was
  decided elsewhere, the panel says when, and that nothing was written again, and **Open in History** leads to the decision. An item that was decided keeps its name and says what became of it. When the file with the
  lesson candidates or the ideas is damaged, the panel says so in a sentence, and Details has the exact words.
- **Evidence** is one part for every kind: sessions, files and what an agent wrote. A path is a link where a page shows that file.
- **Ask for changes** sends a lesson candidate, a knowledge update or an idea back with a note. Lesson changes and activation have no such
  route: the panel says how to get them changed.
- After a decision the next item of the same filter opens by itself, but only while the focus is still in the Decision bar. Whoever has
  gone on to another place presses **Next**. When nothing is left, the panel says "Queue clear". The confirmation says what happened: when a
  part of it didn't come true (the memory file stayed as it was, the copy for agents couldn't be updated), it says so and the next item waits
  for **Next**.
- An item that goes away while it is open is "decided" only when it was decided on this page or a store says so after the
  item was read. The lessons store keeps nothing of an approved removal, and a rejected feedback report is deleted, so a link to one says that nothing records it.
- What was typed is kept in this browser with its item, through an error, another item, another page and a reload, until the item is decided or gone. Leaving asks nothing. When no answer comes, nothing is sent twice: **Check again** reads what
  became of it.
- Opening and reading an item writes nothing.

### What is special to a kind

- **A lesson candidate** that the monthly review would word differently shows both texts. **Accept** takes the original wording, **Accept as
  suggested** the other one, and says which suggested fields can't be taken.
- **A lesson change** shows the fields that change and both versions of the file. Approval covers the fields; agents read the text
  from the file, so a change of the text alone doesn't wait in Review ([lessons.md](../lessons.md), "What needs approval").
- **An issue on GitHub** is posted in two steps: **Open an issue** shows the exact title and text with the result of the leak
  scan, and only then asks. After a finding the button is **Post anyway**. An idea that was posted before without an answer from GitHub
  may have its issue already. The text it would be posted with says so above it, with **Look at the issues**, and it is posted only after
  "Post this text in <repository> again?" is confirmed with that warning in view.
- **A feedback report of an agent** is shown whole and as it was written, never as Markdown, with its kind, page, address and
  technical details. **Keep** leaves it in the workspace and in the history; nothing is sent. **Reject** asks once more and
  deletes it for good: the Feed says when a report was rejected, and nothing anywhere says which or what it said.
- **A decision request of Inbound** is the same item as its Inbound row: its id is `inbound:<source>/<row key>`, and
  archiving the row there ("Archive in Dodd") clears it from Review until the row shows new
  activity. A provider's routine rows, with no `decision` marker, appear in Inbound only.
  Review waits at most 8 seconds for the feed. A source that fails, or a feed that does not answer in time, is named above
  the list, and the page shows the decision requests the caches already hold.

**Activation.** What Dodd delivers (skills of the workspace, Stop-hook checks, the code of project apps) waits here for your approval like
everything else (Kind: Activation), and the approved revision stays in effect meanwhile ([activation.md](../activation.md)). A group is
approved with the digests of the texts that were shown. A file that can't be shown (it isn't text, or it is too large) blocks the
approval, and the panel says so. A group can wait twice: its files changed, and a restore of it was requested. Skill folders that are only
links are never delivered; Health names them ([health.md](health.md)).

### A round of questions

Several questions that an agent asked together (`round_ask`) are one row with the kind **Questions**, "3 of 8 answered" and the next open
question. It counts as one. The row opens a page of its own, `/review/round/<id>`, not the panel.

- **Answer in any order.** What you type is saved while you type, also over a reload and in a second window. When two windows change the same
  answer, the page shows both and asks which stays. While Dodd doesn't answer, the text stays on the page and is saved later.
- **Take all recommendations** fills only open questions that have one. **Undo** takes them back.
- **Look and send** shows what goes before it goes. You can send some answers now and the rest later. When something changed since you
  looked, nothing is sent and the page names the question. When the dashboard's response gets lost, the page reads the round again and
  says whether it was done.
- **Discuss before deciding** sends your note in place of an answer. The reply appears under the question, which stays open. An answer
  you gave beside the note stays on the page. It counts again once the reply is there.
- **Changing a sent answer** works until the agent has read it. The page says when it did.
- Dodd can't wake an agent. It reads the answers when its session goes on. **Copy a line for the agent** copies a sentence to paste there.
- A linked document opens beside its question, on a phone in its place (`?document=<question>`). Only Markdown under `content/` opens, and no
  link there that leads out of that folder.
- **Dismiss this round** closes the open questions without an answer, such as when the agent is gone. What you sent stays.

Text of the agent is shown as text. Every write goes to `/api/rounds/` (`draft`, `take`, `undo`, `send`, `dismiss`) and is a press on the
dashboard's own page: anything else gets 403 `browser-only`. `send` and `dismiss` also need `confirmed: true`, and `send` takes the digest
of each question as the look showed it. A damaged file, or one of a newer Dodd, is named here and above the list, and is never written over.
The page: `apps/control-plane/components/review/round/`.

### Knowledge updates

What an update is, and who proposes one: [project-context.md](../project-context.md).

- **Apply** says whose knowledge changes with it: "This also changes the knowledge of BIKE and TRAIL, which share it." With more than four
  other projects it names three and counts the rest; the fact **Shared with** names all of them.
- **An interrupted set of files.** When only some of its files were written, **Reconcile** can't finish it. **Propose restore** beside it
  asks for a reason and makes an update that puts the old texts of the changed files back. It writes none of them: the new update waits like
  any other. Once it is applied, Reconcile brings the set back as it was proposed. A file whose change back is too long to show has to be put
  back by hand. While a file of the set is missing or can't be read, the page only names the set, and says that the file is needed first.
- **A project that was renamed or removed.** Its undecided update stands under "Can't be applied", with **Decline** alone, and "Decline all"
  takes it, too. An interrupted set of such a project is named above the list: it needs the project back, and then Reconcile. So is one
  whose record is damaged.
- **Beyond the limits of a search.** One search looks through a limited number of files. An update whose file lies beyond them can't be
  applied. It stays among what waits, says why, can be declined, and "Decline all" leaves it out, because an entry in
  `project-context.yaml` makes it applicable again. An interrupted set of files that lies there is named above the list with its id (the first
  three of several), because it has to be reconciled first.

## History

`/review?tab=history` (frame 0038) lists everything that was decided, of every kind, newest first: what became of it, its kind and title,
who decided where the store says so, when, and the project. Search, **Kind**, **Outcome** and **Project** narrow it and stand in the address
like those of Waiting. The page reads the newest 2,000 decisions; where there are more, a line says so. A store that can't be read is named
above the list, the other rows stay, and the count says "at least" ("72 of 72+").

- A row opens the decision beside the list (`?item=<kind>:<id>`), read-only: what was asked, the answer or the reason whole, what it led to, and **Compare files** where the files are still kept. Where they aren't, the panel says so. An earlier decision on the same item has its time behind the id (`question:Q-1@2026-12-02T10:00:00.000Z`), so each row has an address of its own.
- A question, a lesson candidate, an idea and a feedback report name who asked or reported it, as while they waited, with a link where there is a page to open. An update that an app proposed names the app. An idea that was sent as an issue is marked "Posts publicly", on its row and in the panel.
- A round of questions is one row from its first sent answer on ("4 of 8 answered, 4 still open"). While some of its questions still wait, it stands under Waiting and not among the last decisions there. The panel lists each question with its answer and says whether an agent has read it. **Open its page** leads to the round. When no question was answered and none is open any more, the row says "Withdrawn", with the reason. When its only sent answer goes back into discussion, nothing of it is decided any more: the row goes until something is, and the round waits under Waiting.
- **Revision details**, at a knowledge update and an activation, folds out what the store keeps about that revision.
- A kept feedback report is shown whole, as it was written.
- **Propose restore**, at an applied update of which a file still differs from how it was before, asks for a reason and makes an update that puts the files back. It writes none of them: the new update waits in Review like any other. If a file changed while the decision was open, nothing is proposed, and what was typed stays. Where it would be refused, the button isn't there, and the panel says why and what helps: a file of the update lies beyond what one search looks through, its change back is longer than a review shows, or it can't be read here now. That is looked at each time the decision is opened.
- **Mark as done**, at an idea that became an issue or a task, asks where it was built (at most 800 characters) and closes the idea in Dodd. The issue or the task stays as it is. The idea keeps its row, which then says "Already done" and where it was built. What the monthly review advises for it stands above. If the idea changed while it was open, nothing is written, and what was typed stays in the field. If it was closed elsewhere, that stands: the panel says so and shows what was typed until **Discard it** is pressed. The filter **Outcome** finds those that are still open: "Sent as an issue" and "Made a task" (`?tab=history&outcome=issue,task`).
- An address of nothing that was decided says so. When a store that could know it can't be read, the panel names that store instead.
- An approved lesson is shown whole. The version before it isn't kept, and the panel says so.

## Old addresses

- `/review/activation`, `/review/lessons` and `/review/updates` lead to the same item, or to the list with that kind
  (`apps/control-plane/lib/redirects.mjs`). For an activation and an update a route answers (`app/review/activation/route.ts`,
  `app/review/updates/route.ts`), because only the workspace knows whether a change or a restore of the group waits, and which project is meant.
- A link from 0.65.0 to an update, an activation or an Inbound item leads to the same item, in both tabs and at an item's own address. Its id
  was written in another way then (`currentReviewId` in `lib/review-queue.ts`). The History tab of 0.65.0 named an approval by its receipt
  (`activation-receipt:<id>`): `receiptHref` in `lib/pages/review-history.ts` looks it up.

## What waits, as data

`GET /api/review/queue` gives the list of the page: questions, lesson candidates, lesson changes, knowledge updates, activation, ideas
from sessions, Inbound requests and the feedback reports of agents that wait, in one list, oldest first, an item without a date last.
Each item says what is asked, who asked, its project and what the main choice does, and
carries the calls that decide it: routes that exist, bound to the digest, revision or answer
state it shows. `count` is the items that can be
decided now and your roadmap steps (`ownerActions`, beside the list). It leaves out an update that can't be applied
any more (`leftover`), and the menu, the tab, the project pages and `GET /api/counts` take it from the same function
(`waitingOf` in `apps/control-plane/lib/review-queue.ts`). Candidates over the weekly limit (`held`) and the paused notices are given beside
the list and never counted.
`unread` names what had to be left out, and `partial` then says that the count is "at
least": a store or an Inbound source that can't be read, a `dodd.config.yaml` that can't be used, a pack's or module's folder or file that isn't
there or can't be read, a module that doesn't load as it should, a damaged question, candidate, idea, feedback report
or knowledge update, an interrupted update of several files whose project was renamed or removed, or when one of them can't be read or lies beyond what one search
looks through, damaged requests for checks and restores, knowledge updates beyond what one read takes, and a roadmap that can't be read in full. The projects' settings (`source: "project"`) are named without `partial`: without
them items show no project, and none is missing. A skill or app folder that is a link can't be approved; it is
neither listed nor named here.

Reading the list decides nothing. The readers it shares with other pages write as they do
there: the lessons' parse cache (`.dodd/lessons/index.json`) is written again when a lesson
file changed, reading the roadmaps deletes the presence records of sessions that were last
seen more than 24 hours ago, reading the feedback reports deletes what a write that was stopped more than an
hour ago left behind, and the Inbound sources refresh their caches. For the GitHub pack
that is a `gh` search, at most one a minute, whose result goes into
`.dodd/cache/github-inbound.json`.

## Decisions, as data

**A decision in Review applies to the item as it was shown.** Every call that depends on the
item's state carries the digests it was shown with. When the stored item is another one, the
route writes nothing and answers 409 with a sentence in `error` and a `reason`:

- `{ error, reason: "changed" }`: the item, or what it would be merged into, isn't what was shown;
- `{ error, reason: "decided", at }`: it was decided meanwhile; `at` is the time, or null when
  the store keeps none. This one wins when it changed too.

A question that was removed (404) and a candidate whose own lesson id was taken since (400) carry
`reason: "changed"` too; an id that the owner's edit of the draft leads to doesn't. A refusal without `reason` is another one, for example the leak scan's, a
busy store, or an update of several files that was interrupted: its `error` says what to do.

These calls sent twice are answered as done the second time: approving a lesson, a skill, a check
or an app, applying or declining a knowledge update, admitting or rejecting a lesson candidate, and the same
answer or dismissal of a question with the same `request_id`. Accepting a candidate, a merge, a
restore and a decision on an idea from a session get `decided` the second time.

**Decline** closes a knowledge update for good without applying it
([project-context.md](../project-context.md)). It is offered for an open one, and it is the only
choice when a file changed since it was proposed, when a change is longer than Review shows, or
when a file isn't available any more, is larger than 1 MB now or can't be changed here. An
interrupted update is finished first. Only an interrupted update of one file that Apply can't
finish any more, because the file holds neither the old nor the new text or is out of reach, is
offered Decline too, and its `effect` says that part of it may be written.

**Reject several** (the page: "Several at once") is `POST /api/review/reject-several` with `{ items: [{ id, expected }], reason }`:
1 to 50 lesson candidates and ideas (`rejectTogether` on the item), each with the `expected` of its
own Reject. It is as many single decisions as items. The answer names the ones that are `done` and
the `refused` ones, each with `reason` (`changed`, `decided` or `error`) and a sentence in
`message`; those stay as they are, and none undoes another. `done` means that the item is stored
with this reason and as the owner's decision: one that was rejected before in another way is
`decided`, and the very same request sent again is `done` again. `outcomeFailed` names the ones of
`done` whose tracked outcome couldn't be written; the same request writes it later. When a list
stays locked, the rest isn't tried: each is `refused` with `error` and "Try again".

**Ask for changes** (`ask-changes`, with `needs: ["note"]`) is `POST /api/review/ask-for-changes`
with `{ id: "<kind>:<id>", expected, note }` and answers `{ id, changesAsked: { note, at } }`. It
decides nothing: the item waits, counts and keeps its `expected` as before, and shows the note in
`changesAsked`. A second note replaces the first; the store keeps both. Once the item is a new
version `changesAsked` is null again. It is offered only where an agent reads the note:

- a lesson candidate, a held back one too, and an idea: `lessons.mjs queue` and `proposals.mjs list` /
  `show` print it, and `dodd:improve` and `dodd:maintain` act on it, once;
- a knowledge update that isn't interrupted and whose files are there: `knowledge_update_get` and
  `knowledge_update_list` give it, and the agent answers with a new proposal;
- not a question (**Another answer** reaches the asker), a lesson change, activation, an Inbound
  request or a feedback report: no agent reads those again before the decision.

The reason of a Reject or a Decline and a note are kept with the item, at most 800 characters; a
longer one is refused, never cut. `decidedBy: "me"` is stored only for a click on the dashboard's
own page. **Decline**, **Reject several** and **Ask for changes** take nothing else: an agent, curl,
another origin and an address the dashboard doesn't trust get 403 `browser-only`, and no MCP tool
does any of them.

### What an action needs

What an action (`actions[]`) needs before its `call` is sent; `reviewRequest`
(`lib/review-queue.ts`) builds the body and stops while something is missing:

- `needs`: what the owner gives first (`reviewed`, `confirm`, `reason`, `note`, `text`,
  `target`). A merge takes the target's id and digest; `target` holds the suggested one, which
  is still the owner's to choose.
- `optional`: what the owner may give as well, such as the reason of **Decline** or **Reject**.
- `first`: a call that runs before it without another click, such as admitting a held candidate.
- `preview`: a call whose answer the owner reads before a second click. For an issue it gives the
  exact text and `expectedText`, and only that text is posted.
- `onlyWith: "findings"`: offered only when the preview found something, as **Post anyway** is.

`risk`, on an action and for the main choice on the item, says that it posts publicly (`public`) or
writes outside the workspace (`outside`). `suggested` is the advice of the monthly review for a
candidate or an idea, when the item offers that action: `action` is the action's id, `target` what
to merge into while that one exists, and `note` the reason. `edits` names the fields of a
candidate's draft that the advice changes, with a label and the advised value, or is null. Accept
as it stands writes the original wording, and its `effect` says so. The list cuts the values; the
item in full has them whole, each with `send`: what the page puts into `edits` of Accept's body
when the owner takes that change, or null when the route can't take it (folders, or a guard to
remove), and then the page doesn't offer it. `reach` and `needs` there are those of the lesson with
the edits sent: whoever sends any of them needs both these and Accept's own `needs`.

`reach` says when a lesson candidate goes to every session (`always`), asks before or refuses
matching tool calls (`guard`), or has a prompt trigger that fits nearly every message (`prompts`
names the words, such as "the"); its Accept then needs `reviewed`. Text that agents wrote is quoted
and cleaned of invisible characters, and an option that reads like one of Dodd's own buttons is
shown as `Option 1: "…"`. "Asked by" never shows a path, and names a job only when there is one of
that name now; when not every job definition can be read, the effect of an answer says so.

## One item, as data

`GET /api/review/item?id=<kind>:<id>` (`loadReviewItem`) gives one of these items in full, and
reads only the store of its kind. It also only reads. `status` says what became of it:

- `waiting`: the `item` as in the list, with
  - `summary`: the whole text as Markdown, never cut. A character that can't be seen is written
    out, for example `[U+202E]`, except a joiner inside a word that needs it or inside an emoji.
    For a lesson candidate it is the lesson that Accept writes. It is null for activation,
    whose files say it, for Inbound, whose own page shows the content, and for a feedback report, whose words are in `texts`;
  - `facts`: what its source says in a word or an address, each with a `label`, a `value` and, for a page of this
    dashboard, an `href`; `texts`: texts to show as they are and not as Markdown, `code` for technical ones. Only a
    feedback report has them;
  - `changes`: for a lesson change, the fields that differ from the approved lesson, with `before` and `after`; `remark` says what approval covers;
  - `files`: each file that approving writes or delivers. Of a knowledge update: `path`, and from `line` on the text it
    was proposed on (`before`) and the `proposed` one. Of a lesson, skill, check or app: the approved text and the one that waits, `null` where there is no such file, and
    `fault` when a text can't be shown. `holds` says which of them the file has now,
    `other`, or `unknown` when a file of the update isn't available any more; `cut` that the change is longer than Review shows; `note` what changes when the
    two texts can't show it, such as blank lines. When the update isn't the one
    in the list any more, the answer is `unread`;
  - `evidence`: `references` (paths, as text; nothing opens them) and `sessions` (with a link
    when the session's log names it);
  - `revision`: label and value pairs, such as the triggers of a lesson, the files of an update
    and the digest it was shown as; for a lesson change also what was approved before;
  - `mergeTargets`: what Merge can go into now, each with the `expected` that the merge sends as
    `expectedInto`;
- `decided`, with `decidedAt`, null when the store keeps no time;
- `unknown` (404): nothing of that id waits, and nothing says it was decided;
- `unread` (503): its store can't be read or is paused, and `reason` says which. A lesson, a skill,
  check or app, and an Inbound request can wait again after a decision, so they are `unread`, not
  `decided`, while the store that would say so can't be read.

## The history, as data

`GET /api/review/history?kind=&project=&q=&before=&limit=` gives what was decided, of every
kind, in one list, newest first: answered and withdrawn questions,
decided lesson candidates and ideas, the approvals of lessons and of skills, checks and apps,
applied and declined knowledge updates, archived Inbound requests and the feedback reports of agents
that were kept. A row has the id its
item had while it waited. One item can be decided more than once, so a page needs `id` and `decidedAt`
together as a row's key. The first approval of a whole set on a computer is one row.
`kind` and `project` take comma lists (`project=none`: no project), `q` looks in title,
detail, project and target, `limit` is 1 to 100 (50), and `next` goes into `before` for the
page after. `total` is what the filters match, `all` what there is.

The list says only what the stores keep:

- `decidedBy` is `me` for lesson and activation approvals, for a candidate whose lesson was
  approved with the same click, for a question answered or withdrawn by a click in the dashboard, and for
  a rejected candidate or idea and a declined update whose store says that the owner's click
  decided it, and for a kept feedback report. Otherwise it is `null`: applied updates, merged candidates and archived requests
  don't record who.
- A declined update and a rejected candidate or idea have their reason as `detail`, if one was given.
- A lesson's approval state keeps the latest approval of each lesson only, and an approved
  removal leaves no record.
- An archived Inbound request is listed from the source's row while the source sends it, and
  from what the archive recorded after that. A row archived as routine stays routine, also if
  its source marks it later. A request archived before the archive recorded it is listed only
  while its source sends the row; a row that couldn't be read when it was archived is counted
  in `unread` once its source no longer sends it. The archive drops entries after 120 days.
- Skills, checks and apps keep a limited number of earlier revisions.
- Where a private record is gone, its shared outcome under `content/outcomes/` stands in,
  with less in it.
- A rejected feedback report is deleted, so it has no row.

`loadReviewHistoryItem(id, decidedAt?)` reads one decided item by its address, however far
back: the row, the summary, the facts and texts and, for an applied update or an approval of a skill, check or
app, the files before and after. Where those aren't kept any more, `gone` says why.
Without `decidedAt` it is the latest decision with that id. When nothing is found and a store that could hold it can't be read, it fails
with that store's reason. `GET /api/review/history/record?id=` gives one decision as the panel shows it, its texts as HTML: `<kind>:<id>` for the
latest on that item, `<kind>:<id>@<time>` for an earlier one.

A store that can't be read is named in `unread` and `partial` is true. The stores are read
again only after one of their files changed, the applied updates apart from the rest: saying
which can be restored takes the most time, so a changed task or question doesn't pay it.
Reading decides and writes nothing.

## Ties

`GET /api/ties` says what waits for you and which agents work, per project, mission
and roadmap step, for the pages that show it (Missions, a mission, a project, Roadmaps). `?project=<key>`,
`?mission=<slug>` or `?roadmap=<slug>` gives that part of the full answer:
`{ projects, missions, steps, partial, unread }`, each of the first three a map of
`{ waiting, working }`; steps are keyed `<roadmap>/<stream id>:<step id>` (a step's id is its
own within its stream only), and a key without anything is left out, as is a step without an id.

- `waiting` holds what the list of Review counts, oldest first and then your roadmap steps (`kind: "owner"`,
  at the places of their task, or at their roadmap's project), so a project's number is the list filtered by that project. Each has `since` and `askedBy`
  (`label`, and `task` when a task asked and gets the answer).
- An item is at its own project; at the missions and steps of the task that asked, or, for one
  found in a session's log, of the tasks that name that session (`sessions`,
  `worker.session`; none when those are of different missions); and at the mission in whose
  folder it was found (for a session's question, each mission that holds a log of it).
- A task is at the missions it names (`[[<slug>]]`, or `project: <slug>`), or, when it names none,
  at the one its task project's `link` is about; and at the steps that use it.
- `working` holds the sessions working now (the last 10 minutes), each with `startedAt`. One that names a task
  (`presence_set` `task`, its id or key) is at that task, open or closed, and at no place when
  the name leads to none. Otherwise its worker session or its worktree says the task. Either way it
  takes that task's project, missions and steps. A session without a task is at the projects
  whose `project.yaml` (an older Worktrees profile too) lists the repository of its checkout,
  else nowhere. An older profile may write a remote as `owner/name` or as a GitHub address; a
  newer file takes `owner/name` only. A child session (`presence_set` `parent`) is left out
  while its parent works on the same task. `startedAt` is when the session's
  record was first written, in UTC, also when it paused since; `null` when the record doesn't say.

The read never waits for Inbound, whose requests are at none of these places; a tab that isn't
loaded is named in `unread`, and `partial` is then true. So is any other source that can't be
read: damaged, or not allowed. Only a path that isn't there counts as empty. A damaged approval
record is named too, and so is a project file with a value of the wrong kind.

The waiting items come from the read the shared counter keeps (`GET /api/counts`): read again
when a file it came from changes, at most 30 seconds old, and never kept when a store failed.
A new session log is no such change, so it can take 30 seconds to put a question at its
mission. A roadmap's steps are kept until a file of it or a task file changes, and not at all
while it can't be read whole. Which sessions work is read on every request, from the records
written in the last 10 minutes and their parents.

## The count in the menu

The count beside Review in the menu is read from the proposals through a cache with
no timer, because reading them takes about 2 s on a real workspace and blocks the
dashboard while it runs. It is kept until something it depends on changes: the
proposals folder, the source files the proposals concern, the registry
(`project-context.yaml`), the registered projects (`content/tasks/settings.yaml`),
the lesson approval file or a lesson file (a few stat calls per request). A result
that read nothing completely is never kept, and one built from files that changed
within two seconds of the read starting is read again on the next request. When a
read failed the menu shows "–" (the phone tab no number); when the lists are incomplete it shows "N+" and
a screen reader hears "at least N". The page itself is always read fresh. The count
adds the Inbound decision requests found in what providers have already cached; it
asks no provider to fetch, so it can be low until the Inbound or Review page has loaded the
feed once. No MCP
tool, API or file format is involved.
