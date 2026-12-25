# Roadmaps `/roadmaps`, `/roadmaps/<slug>`

The list (frame `0061`, `components/roadmaps/RoadmapsList.tsx`) is built with the page kit
(`components/page/`). Its search, status (Active first) and project are in the address (`q`,
`status`, `project`). A row is one link: the project's key, the title, the steps (done of total, a
bar by status), the streams, a warning when steps disagree with their tasks, when it was updated
and the status. An active roadmap where nothing has changed for more than 14 days, by the `updated` dates of its own file, of its
streams and of the tasks of its steps, says "No change since" and that day, here and in the head of its page. While one of them
can't be read, it isn't said. The project's column and filter appear once a roadmap has a project. The list
reads again by itself when a roadmap file changes, and names a roadmap whose file or folder can't be read, first with what to do, then what is wrong: "Correct the file, then retry." with the line for a damaged one, "Check the file, then retry." for one that is missing or can't be opened.

What waits on you is not on the list: a roadmap's own page
shows all of its own. It is your steps plus open questions asked by the roadmap's
tasks, counted once (`tallyWaiting` in `@dodd/roadmaps/waiting`) for each stream card ("1
decision for you") and the brief; a question belongs to the first stream whose step uses its
task. In the brief a complete or archived roadmap's leftovers do not count (`countsAsWaiting`);
its own page still shows them.

A roadmap's own page (frame `0055`, `components/roadmaps/RoadmapPage.tsx`) says where the plan stands, stream by stream,
and writes nothing of the workspace. The header has the state, the percent done, a "Drifting" warning when steps disagree with
their tasks (press it to go to the step, one after the other) and, with more than one stream, a card per stream that opens it (on a phone, with more than five streams, the cards are folded). The toolbar searches
steps and shows Open (the default), Done or All; both are in the address, as is the open task (`?task=`). Each stream is a fold,
open while it has open steps, with its count, its progress and its mission; a finished one is folded. When every stream names the same
mission, the header says it once and the streams don't. A step is one row: its state, title, task key, pull requests, how late it is.
It says "Decide in Review" when a question of its own task waits for you, and "Waiting on you" when the roadmap names an action of yours
for that task; the bars count a step that a question holds as waiting. What a session asked or left behind is at the mission and the project, and at no step (`lib/ties.ts`).

A row with a task opens it in the panel of the Tasks page: beside the steps from 1241px, where the search, the filters and the other
steps stay usable, over the page in a narrower window, and as the page on a phone. Opening and closing it leaves the page where it was, with
the focus back on the step. A step without a task is no link. A dropped step is in no count and shows only under All. `j`/`k`
step through the rows, `#stream-<id>` and `#phase-<stream>-<phase>` open the stream they point into, and the page reads again
by itself when a roadmap file changes. A stream, task or section that can't be read is named where it would stand, and the rest
stays. An unknown roadmap answers 404.

The texts and titles of a roadmap's files stand without the marks of code, links and emphasis; a link's address stands in brackets behind
its words (`lib/roadmap-words.ts`). Under "Next" and in its own sections they are formatted.

Your steps have no list on this page: they are in Review ("Your roadmap steps"), where questions are answered too.

Opening a roadmap only reads. A step's GitHub pull request links show the cached state from two files,
`.dodd/cache/roadmap-prs.json` and the Inbound GitHub result, read by one reader (`@dodd/roadmaps/pr-states`): the newer
wins, and merged stays merged. A state older than a day says so. The header says how many states are known and since when ("40 of 260 pull request states checked, 2 hours ago"),
or that none was checked. Its **Refresh** button asks `gh` (`POST /api/roadmaps/pr-status`, 25 pull requests a press, longest ago first, and it
says how many are left; a merged one is not asked again) and says so when `gh` is missing, offline or refused; where nothing could be read it adds that the states shown are from before. Nothing
refreshes them on a timer.
