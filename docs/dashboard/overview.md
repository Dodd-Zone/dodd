# Overview `/`

How the work and the workspace are doing, and where to look first. The page changes nothing: every number, row and
failure leads to its own page. It is `components/overview/Overview.tsx`; its loader is `lib/pages/overview.ts`.

**Four numbers** from the [shared counts](../tasks-and-mcp.md#shared-counts), each with its last 14 days as a line and a link to what is
counted:

- **Decisions waiting**, the same number as at Review in the menu and on its page. The line under it says them by kind, your roadmap
  steps first ("6 actions · 4 ideas · 1 lesson").
- **Overdue tasks**, with the age of the oldest.
- **Due today**: how many are the agent's, and how many are due tomorrow.
- **Failing jobs**, with the latest failure.

The change since yesterday is shown only when yesterday is known. A number that can't be read is "–". One read in part has a "+" ("4+";
a 0 is then "–"). Why stands once: in the alert above the numbers when it names the source, else in the line under the number
("GitHub isn't loaded yet", until something has read it). An interrupted knowledge update of several files whose project is gone
stands there too, after such a reason, and has no alert, because Retry can't help. One with a damaged record has its alert. Every other one
isn't named: it can be declined in Review.

**Projects needing attention.** Up to six projects in the order of the counts (3 × decisions + 2 × overdue + 1 × due
today), with the state word of the Projects list. The line under them says how many more have work waiting and how
many are quieter, without the paused and archived ones, as the list behind it begins; where none needs attention it says "All 10 projects". A project label on tasks that is no project has no page, so it is only in the numbers.

**Coming up · 7 days.** Tasks due from tomorrow to seven days ahead, and roadmap steps that have a date. A step whose task is listed is
that task. The link beside it, "Tasks due this week", leads to the tasks alone, today's too: dated roadmap steps have no list
of their own.

**Flow · 14 days.** Tasks opened and closed per day. "Closed" counts dropped tasks too. The total of closed tasks leads to that list.

**Health.** One dot for each job, for its last run: also a weekly job's, however old it is. A bad run that nothing has followed keeps the
dot until the job ends well. The words beside it count the runs of the last 24 hours. The first failing job is named there, and the name
leads to that run. A run that ended but needs a look says why: "a tool was refused, check the result", or "its report can't be read, check the
result". A job that ended well after a failure says "failed yesterday
06:06, ok since", without a colour and without a check, and leads to the failed run. One that failed and runs again, or was switched off,
doesn't count as failing: its line says so. Three jobs beside the first failing one have a line of
their own, or four when there are just four; the rest is one line: "2 more jobs · failed earlier, ok since". "scheduler is off" and "all
jobs are paused" stand at the jobs when one is switched on that can't start.

Below stand the packs (and which have a newer release) and the last backup of the workspace's state, which is marked when it is older than
7 days or when there is none. Only when all of this could be read and nothing is wrong is it one line, "All healthy", which leads to System.

**Since yesterday.** What was finished in the last 24 hours, from the activity feed: releases, tasks an agent closed, roadmap steps
and missions. When there is nothing, the page says that none of these was finished; what you did yourself isn't listed here.
An entry that came after you last saw the page has a green line under its check for 10 minutes. When you last saw it is
kept in this browser (`dodd.overview.seen`), never in the workspace.

**Old addresses.** `/today` leads here, `/?task=T-1` to `/tasks?task=T-1`, and `/?question=Q-1` to `/review?item=question:Q-1`.

**When it reads.** A change to a task, a roadmap, a question or the activity log shows at once (`/api/overview/events`).
Job runs, packs and backups show at the next read, every 2 minutes while the page is visible. After 5 minutes without a
good read the top bar says "Not updated for 6 min" (then hours, then days), with Retry.

**A source that can't be read** has one name and one line in the alert above the numbers ("Some of this page can't be read: Questions"), however many parts of the page miss something
for it: first the fault, then what is missing ("1 task file can't be read. What is due may be missing."), and Retry. The part that needs it
says what isn't known, and the other parts stay. What only makes the decisions waiting uncertain (lesson candidates and changes, ideas,
feedback reports, a tab of Inbound) is said at that number, without an alert. Only a source that does not exist counts as empty.

A roadmap is put together with the tasks and questions it names: while its own files are well, the fault is named "Questions" or "Tasks"
and not "Roadmaps". A project's file is "Project MOSS". While the whole page can't be read, the details of its alert also keep what was
missing in the view that is still shown.

**Layout.** At 1920×1080 the page fills the window: two thirds and one third, and "Coming up" and "Since yesterday"
scroll by themselves. On a lower window the page scrolls. Below 1280px the numbers stand two by two. At 1240px and under it is one column,
and "Coming up" shows 20 rows and then a button for the rest. A phone shows the numbers two by
two, then the projects, health, four entries of "Since yesterday", what comes up and the flow.
