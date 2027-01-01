# Changelog

Versions follow semver. Each release lists one line per change and, under
"Upgrade notes", what an existing install must do: since 0.18.0 the details and
the upgrade steps are in `changelog/<version>.md` (work in progress in
`changelog/unreleased/`, one fragment file per change). PRs add a fragment and do
not edit this file; `release.mjs --prepare` writes each fragment's line here. Each
entry starts with `- **Added:**`, `- **Changed:**`, `- **Fixed:**`, `- **Security:**`
or `- **Removed:**` and a short title before ` — `: the GitHub release page shows
only that title (docs/shipping.md, "Release notes"). `## Unreleased` holds only
lines written before fragments, which the release keeps.

## Unreleased

## 0.67.0 (2027-01-01)

- **Added:** Rounds of questions also stand in the History, the brief, the Feed and the numbers of the Overview.
- **Added:** `dodd log write` saves a session log when an agent has no connection to the Dodd MCP server.
- **Added:** Dodd installs on Macs with Intel too — releases now have a build for them, as for Apple silicon. Setup needs an npm tool after 0.2.1 for it.
- **Added:** Versions and updates says of the installed Dodd whether its origin was checked: built by Dodd's release workflow, only on GitHub's list of builds, or not checked.
- **Added:** Overview says when a push of your content was stopped on purpose, why, and what to do.
- **Added:** At most 5 new ideas from sessions are offered in Review in any 7 days, as for lesson candidates; the others are held back and come later.
- **Added:** Three first steps on Overview — a new workspace shows how to connect an agent, add a project and let the agent make the first task. The first two steps are marked done by themselves, and all three go away with your first task, note or other content.
- **Added:** An agent can add a project: tell it "Add my project at <folder>", and Dodd then knows the project by that folder.
- **Added:** Overview also says when a push of your content failed: no network, no sign-in, no right to write, or another reason.
- **Changed:** A new install no longer shows what only the maintainers of Dodd need — the jobs council-queue-reporter and scratch-sweep are in no list until dodd.config.yaml has an entry for them, and the skills ship, branch-protection-audit and gha-quoting-audit moved to the plugin dodd-maintainer. A workspace that runs one of the jobs keeps running it.
- **Changed:** When Dodd can't tell if a dashboard still runs, the message names the file that blocks the start and says when it is safe to delete it.
- **Changed:** Dodd starts Windows PowerShell and gh in one fixed way.
- **Changed:** The log line about settings that Dodd hands on because it can't read some files is short: it names three of the files and how many more, or their folder.
- **Changed:** Review and the lessons command now say when a waiting lesson candidate has no expiry date and so never expires.
- **Changed:** The readers of Codex's and Antigravity's sessions were written anew, and a damaged line no longer hides the whole list.
- **Changed:** When Dodd's MCP server isn't connected, Dodd's rules tell agents not to search for its tools but to say so and edit the files: a new task goes to the Inbox as a note, comments and new projects wait.
- **Changed:** A new release appears only when its files are built and tested — before, it was public for 10 to 30 minutes without files, or for good when a build failed.
- **Changed:** Claude Code knows Dodd's rules without asking first: they are now a file in your workspace.
- **Changed:** The part that reads Claude Code's sessions for the session list was written anew and does the same as before, apart from small differences in a few titles and texts. A line that holds only `null` no longer stops the list, and a word given twice in a search counts once. A subagent started with a slash command has the same title everywhere. The topics of a session can be other words than before.
- **Changed:** The last lines of setup say how to stop Dodd and start it again without the command dodd, which npx doesn't install, and how to get that command. From a clone they name its own script.
- **Changed:** The heading of a page is its own name, and search fields and filters have an edge that is easy to see.
- **Changed:** Dodd's own rules for agents are less than half as long, so each request of a session in the workspace costs at least 1,400 tokens less.
- **Fixed:** A title that you drop with "Discard changes" is no longer saved when its record became writable again while the question was open.
- **Fixed:** Library Health finds a roadmap step's task by its key, and the first approval of lessons is explained where it is needed.
- **Fixed:** A path that is already in a list of files and folders is no longer dropped without a word — a message says so, and a project's folder that was taken out elsewhere meanwhile is added again.
- **Fixed:** A row with several states, such as a worktree with uncommitted and unpushed work, shows each of them whole
- **Fixed:** Setup no longer says Done when a chosen pack was not installed — it names the packs that are missing, says what helps, and ends with exit code 1. A pack picked from the list that is not made for this system leaves nothing to do, so that is not an error.
- **Fixed:** The guides and the instructions for agents say what Dodd does today — agents correct project knowledge themselves, and a session log is one summary.md.
- **Fixed:** `--allow-stopped <pack>` now also works for a pack that is pinned in `dodd.packs.lock.json` — the update refused it although its own message offered the option. The pack stays installed and held, and its pin still names the installed release.
- **Fixed:** A repeated backfill of ideas from older summaries no longer loses a new point, and dodd doctor says where to run the update of a project's plugin and when none is needed.
- **Fixed:** What you save in an editor while Dodd writes the same task, note or mission README is no longer overwritten.
- **Fixed:** `evidence.mjs check` reads a commit with many changes from GitHub, such as one that takes in `stage`.
- **Fixed:** A failed chain of commands is named by the line that says why it failed, not by its first line — and a workspace can list answers that are no failure.
- **Fixed:** A page no longer misses a change that comes while it opens — what an agent or an editor saved between the reading of a page and its first moment on the screen stayed unseen until the next change or a reload. The page now notices and reads itself again.
- **Fixed:** An upgrade never takes changes that it couldn't read for no changes — it read at most 1 MB of what Git answers and took a longer answer for an empty one, so an update that failed could reset your own changes in a single checkout.
- **Fixed:** The guard follows more ways to clear the state folder, and answers in time when a short command changes the folder often
- **Fixed:** Values at the top of a file stay as they were typed when an inbox note becomes a mission or a lesson is edited — a phone number keeps its leading zero, and version 1.10 no longer becomes 1.1.
- **Fixed:** Task comments and moved content keep their letters too when a file isn't saved as UTF-8, and a note in UTF-16 no longer makes a task twice.
- **Fixed:** A workspace with thousands of notes answers faster — a project's page reads its tasks, missions and numbers once instead of several times, a changed task no longer has every mission and session log looked at again, and the first search with Ctrl K after a start no longer reads the tasks anew for each part of the session list. A changed content.yaml now shows at once instead of after up to 30 seconds.
- **Fixed:** Fewer false alarms about lessons, memory links and handoffs
- **Fixed:** A release can't go out with a changed plugin under its old version — preparing one now compares the dodd plugin with the last release, and stops with the changed files and the version when the version did not go up.
- **Fixed:** A session that names its task by key (such as ATLAS-1) gets its log under that task's mission — before, it went to the general mission.
- **Fixed:** A release checks the install from any checkout — `release.mjs --prepare` runs its four checks (doctor, upgrade plan, staging smoke check, packs) also outside `<org>/dev`, and `--finish` refuses while one did not run and nobody named it.
- **Fixed:** A session log that can't be saved leaves no empty folder, and a failure below a bare "Error:" keeps its message
- **Fixed:** Saves of a project app: none is lost when two run at once on machines that look the same or whose clocks differ, and a lock left by a crash no longer blocks for good.
- **Fixed:** Two sessions that share one session log no longer replace each other's text — a save names the version it has read, or nothing is written.
- **Fixed:** A second start leaves a running development dashboard alone — on a port of its own it no longer restarts it, and the start no longer refuses or deletes anything for a wrong reason.
- **Fixed:** A new title of a task or an inbox note is no longer lost without a question when it could not be saved.
- **Fixed:** After an update that crashed, the way back no longer takes a new program for the update when that program has just got its process number.
- **Fixed:** After the computer was cut off, `dodd start` no longer refuses because another program has got the process number that Dodd had.
- **Fixed:** The guard works out what a `find` takes from a folder, and the key scan finds a GitHub or AWS key with an underscore right behind it
- **Fixed:** The guard follows a list of `find` through `grep -v` and into a loop that deletes folders
- **Fixed:** The guard also works out what a `find` hands to `xargs`, and what one takes that starts above the workspace
- **Fixed:** The guides for setup and for approvals say what Dodd does today, and name the oldest Git that works, 2.25.
- **Fixed:** Clearer messages and fewer lost entries — a key that two tasks share is named with both, a task's id also works in small letters for a session log, and a new idea beside an edited one with the same title is kept.
- **Fixed:** When an editor is just saving a task's file, Dodd says so and asks to try again, instead of advice that doesn't fit.
- **Fixed:** Add project takes a pasted folder — a full path that you paste or type replaces the folder that the list put into the field, and a folder that isn't there is asked about before it is saved.
- **Fixed:** The `dodd:admin` agent now finds Dodd's skills — it gets no new permission.
- **Fixed:** A session's checkpoint takes the task that is linked to the session, not the first task number that came up in it.
- **Fixed:** A screen reader now finds the title of a dialog as a heading.
- **Fixed:** On macOS and Linux, when Dodd's main process is killed, the dashboard no longer goes on by itself and holds the port: it ends within a few seconds, and `dodd start` works again.
- **Fixed:** Fewer locks have to be cleared by hand, and messages about a lock or a port that is taken say who has it and what to do.
- **Fixed:** On a phone, the tabs with short words at the top of a page (like Feed or Jobs) are easier to press.
- **Fixed:** What an editor saves into a task, a note or a mission README in the very moment that Dodd replaces the file now stays, too.
- **Fixed:** The sessions page shows the name a session was given instead of its first message and counts the tokens of each reply once, and Needs you no longer overlooks sessions with a very long beginning. Some titles, counts and token sums can change after the update.
- **Fixed:** Looking up a task by its key (like WEB-12) no longer opens every task file each time, so it's quicker with many tasks.
- **Fixed:** An update says it is done only when the new dashboard shows its pages — if it does not, the previous version runs again.
- **Fixed:** One file with a key no longer stops the saving of all your other content — The content-commit job (commit-content.mjs --machine) leaves out only the file with what looks like a key, or a link to another place, commits the rest, and still ends with an error that names what it left out. Nothing is pushed until that is repaired.
- **Fixed:** A folder renamed only in upper or lower case, or replaced by a file, no longer stops the saving of your content — commit-content.mjs commits both cases now. Before, it ended with "git restore failed" and committed nothing at all, also none of the other files.
- **Fixed:** The pages about approved checks and the widget say what the newer packs do.
- **Fixed:** A `moduleRoots` line with many quotes in a row no longer holds Dodd up before its packages are installed.
- **Fixed:** For maintainers: when a release stops, the advice says before a run is repeated or waited for that it may publish without files for Macs.
- **Fixed:** After **Update now** or **Restart** in the dashboard, scheduled jobs run again and agents reach Dodd's tools, as after `dodd start`.
- **Fixed:** Two texts for agents — the start-of-session line says only that the dashboard is off, and a session log is asked to note a lesson that came up again.
- **Fixed:** The search on the Sessions page also finds a session by its name; after a rename, by the new one.
- **Security:** Programs that Dodd starts get only the secrets they need — jobs, services, the updater, git and gh no longer receive the others.
- **Security:** When Dodd downloads the program file of its database (SQLite), it takes only the exact file that this version knows, for Node 24 to 26.
- **Security:** The logs that Dodd writes and shows hide keys and passwords: the dashboard's own log, the logs of job runs, and those of an update
- **Security:** On Windows, the programs that Dodd starts by name, such as git and gh, always come from `PATH` and never from the folder that Dodd is working in.
- **Security:** An update without the GitHub CLI now also asks GitHub's public list whether the downloaded file was built by Dodd's own release workflow, and stops when the list names another build or none. The signature is not checked.
- **Security:** Masking of texts on the pages and in reports is more thorough.

### Upgrade notes

See [`changelog/0.67.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.67.0/changelog/0.67.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.66.3 (2026-12-27)

- **Added:** A round of questions can link its plan above the questions — `round_ask` takes a `document` for the whole round. Before, an agent could only attach it to one question, so a plan for all of them stood inside the first.
- **Fixed:** The Questions filter in Review finds every question — Review showed rounds of questions as Questions, but its Kind filter had them under a choice of their own, so Question found none of them. One choice, Questions, now finds single questions and rounds in Waiting. History has the same choice; it does not list rounds.
- **Fixed:** A document beside the questions stays in view while you scroll — On the page of a round of questions a linked document stood at a fixed place and scrolled out of sight, and in a smaller window it was squeezed or stood below all questions. It now comes along at the right, with its title and its cross, and is a pop-up where the window has no room for both. Closing it leaves the page where it is.
- **Fixed:** A note on a question can be cancelled — After Add a note the field stayed open with no way back. An empty one now has Cancel, one with words has Remove the note, and a removed note can be brought back.
- **Fixed:** On a round of questions, "Bring the note back" puts the cursor in the note and the page stays where it was.
- **Fixed:** Pages of a workspace that has grown open faster — the Overview, a project and Missions read each roadmap with every task, session and project file anew, several times for one page, and every sign of life of an agent had them do it again. Dodd now reads a file again only after it changed, and what several roadmaps share once for a page. The list of knowledge updates in Review is kept the same way, for at most ten minutes. A comment on a task stands there as saved as soon as it is, instead of "Sending…" until the task has been read again.
- **Fixed:** In Firefox, Enter on the row of a record that is open already leads into the record, as in other browsers — A second Enter on a link within half a second of the first is no longer taken for a double click there either.
- **Fixed:** With a contrast theme you see which page, tab, view and search result is chosen, and charts and run dots are drawn in its colours; at 300 % and 400 % zoom the Save bar no longer covers the field you type in, and a search warning leaves room for the results. In a window of any size, Tab no longer leads to fields under the Save bar.
- **Fixed:** A first setup says what it did and what to do next — the workspace starts on `main`, and a missing agent, a pack for another system and the log are named.
- **Fixed:** In Firefox on a phone, a list stands where it was after Back from a record — Its toolbar was two lines high for a moment, and the rows ended up 52 pixels lower.
- **Fixed:** On a round of questions, "Clear the answer", "Change the answer" and "Keep what was sent" leave the focus on their question, and so does "Use this" with a mouse or the keyboard. After a tap on "Use this" the phone's keyboard stays closed.
- **Fixed:** On phones and touch screens the link that opens a round's document takes a tap over at least 44px.
- **Fixed:** After Save is pressed with the keyboard, the focus goes back to the text field you last typed in, or to "Edit" in a task's or an Inbox note's text, else it stays on the Save bar.
- **Fixed:** The search field of a list is readable at rest: it says "Search", or shows only its icon where the word has no room.
- **Fixed:** A start of Dodd no longer runs a job again for a time that passed during its own successful scheduled run. A failed run is still tried once more.
- **Fixed:** A task with a long file name no longer makes its page scroll sideways — its Details stay on screen.
- **Fixed:** The update also names the files you added to a pack's folder, not only the ones you changed, so that you can copy them out before a later update removes that folder.
- **Fixed:** While `dodd.config.yaml` can't be used, no agent job runs by hand either, and the answer names the file and what is wrong in it.
- **Fixed:** The git guard also stops `git add`, `rm`, `mv`, `update-ref`, `checkout-index`, `submodule update` and other commands that write to a protected checkout or a base clone.
- **Fixed:** A dashboard that stopped answering and then ended is no longer called slow — the message says it isn't answering, and to start Dodd again.
- **Fixed:** Session logs of a task made in New task with a mission are filed under that mission — not under general.
- **Fixed:** A round of questions shows your newest answer after Back — leaving the page within about a second of typing no longer brings the old text and a false "Another window changed this answer".
- **Fixed:** A clone on a port of its own starts again after its folder was renamed or moved, and never runs another core that stands under the old name.
- **Fixed:** A start says in a sentence when the MCP server can't run because of its port, and what to do about a launcher that was edited.
- **Fixed:** In Firefox and Safari, Tab no longer leaves a field or a button of a form partly under the Save bar or the phone's tab bar.
- **Fixed:** The job check and `doctor` warn of a job that is on but can never start by itself, such as one with a misspelt time zone, and say why. `trigger` and `enable` say why a job is refused.
- **Security:** The leak scan and the git guard also stop Anthropic, OpenAI, GitLab, Google, npm, Stripe and Telegram keys, as the check of session logs does.

### Upgrade notes

See [`changelog/0.66.3.md`](https://github.com/Dodd-Zone/dodd/blob/v0.66.3/changelog/0.66.3.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.66.2 (2026-12-25)

- **Changed:** Agents correct project knowledge and folder settings themselves, and ask you before they switch a pack.
- **Changed:** The stop check and the model advisor no longer treat Dodd's own code folder as a workspace.
- **Fixed:** Dodd's guards read more spellings of the same commands, and a very long command always gets an answer in time.
- **Fixed:** An option, word or command that `dodd` doesn't know now gets a message and the help, and nothing else happens
- **Fixed:** The search, the Health page and the private state files tell files apart on drives with very large file numbers.
- **Removed:** Options, script addresses and library names that nothing used are gone, `lessons.mjs migrate coverage` among them.

### Upgrade notes

See [`changelog/0.66.2.md`](https://github.com/Dodd-Zone/dodd/blob/v0.66.2/changelog/0.66.2.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.66.1 (2026-12-25)

- **Added:** Agent homes on System > Providers — add, name and remove the folders where Claude Code and Codex keep their sessions.
- **Added:** Agents can start a job and read its log, and create a mission or a roadmap, so you don't have to click for it.
- **Added:** Dodd comes back after a crash — a background start is restarted up to three times, and dodd status says what really runs.
- **Added:** Names without values — `dodd setting-names <file>` shows which settings an env, compose, JSON, YAML or TOML file has.
- **Added:** Update one pack alone — a pack row in Versions and updates has its own Update button, and the core and the other packs stay.
- **Added:** A project's Settings tab sets where its repositories are on this computer, so a session in such a folder belongs to the project
- **Added:** An agent can ask several questions at once: one row in Review, answered on one page, looked through and then sent.
- **Added:** The Roadmaps list and a roadmap's page say when a roadmap stands still.
- **Added:** After a restart of the computer, your agent says that Dodd is off, and how to start it
- **Changed:** Forms: Discard goes back to the choice it took back, a second change from elsewhere no longer hides the first, and the smaller words of Tasks and settings say what to do next.
- **Changed:** The folds you opened or closed in a project report stay so after Reload and Show it.
- **Changed:** The card of a link in an open Library document, and Refresh on a project's Overview, look and speak like the rest of the dashboard.
- **Changed:** A pull request runs the tests nearest to its change — the merge queue still runs the whole suite.
- **Changed:** Agents ask once, when they open a pull request, whether it may merge by itself, and no longer a second time when it is ready
- **Changed:** Browser tests: one that fails by chance no longer puts a change out of the merge queue
- **Changed:** README and guides are about a quarter as long and say what Dodd does today: the way that works first, then the special cases.
- **Changed:** Four slow self-tests take about a quarter to half of the time they took
- **Changed:** `release.mjs --finish` no longer waits for a third test run of the same content — when the release commit passed on `stage` and in the release pull request, it tags the merge while the run on `main` is still going, and prints where to look at that run. A run on `main` that has failed still stops it.
- **Changed:** Agents can delete a finished branch — the git guard allows it in a base clone when the branch's work is proven to be in the default branch.
- **Changed:** One table says what `DODD_LESSONS=0` and `DODD_LESSONS_TOOL=0` turn off, and the hook follows it.
- **Changed:** The guard's list of reading programs holds only programs that are widely known.
- **Fixed:** While Dodd isn't answering: a link opens after "Discard changes" however long it takes, and a page on which you have begun a new form stays.
- **Fixed:** Tasks: comments that an earlier version left behind in the trash when it restored a task are shown on the task again.
- **Fixed:** Small repairs in the hooks: Dodd's guard judges more calls like their plain form, and it answers long calls sooner.
- **Fixed:** Notes: the header at the top of a note has a limit for its size, 100,000 characters when written out.
- **Fixed:** A pack can be added after `npx @dodd-zone/dodd setup` with `dodd packs install <id>`.
- **Fixed:** Release checks work with a downloaded core — the pack and prod checks before a release no longer skip a folder without .git.
- **Fixed:** Roadmaps: two programs that change one at the same moment both keep their change, and your comments in its files stay.
- **Fixed:** A roadmap's "Drifting" warning leads to its steps, and a mission's bar counts a waiting step the same in the list and beside it.
- **Fixed:** A stop with a damaged background claim stays a stop, and staging refresh refuses at once while a background start of the copy still runs.
- **Fixed:** Undoing a move inside content/ keeps what you wrote after the move.
- **Fixed:** A damaged search index is made anew by itself.
- **Fixed:** Detaching Claude Code or Codex puts your own settings back instead of deleting them.
- **Fixed:** The setup guide, the README and the agents' guides say what Dodd does today: the first steps on Windows, starting after a restart, the names of commands and pages.
- **Fixed:** The guard answers a command with a long default value for a variable at once.
- **Fixed:** Many open tabs no longer block the dashboard — a page that isn't seen gives its connection back, and is read again when you return to it.
- **Fixed:** Ctrl+C during `dodd update` no longer leaves the dashboard down, and an unfinished update says how to finish it
- **Fixed:** Scheduled jobs keep their times over a clock change and New Year, and a killed Dodd's job is ended at the next start.
- **Fixed:** Jobs, Versions and Task settings say what is so and what to do in rare cases: a file in use, a full disk, a tool that can't be read.
- **Fixed:** The syncs no longer replace a settings file of Claude Code or Codex that they can't read with Dodd's entry alone
- **Fixed:** A file that isn't saved as UTF-8 keeps its letters — Dodd no longer writes it back with é or ü replaced, and says how to save it instead.
- **Fixed:** Enter on Save no longer answers a conflict that came in the same moment.
- **Fixed:** Codex's config.toml stays valid with settings of your own in it, and your status line survives an undo and a move of the core
- **Fixed:** Changing a task, or renaming, archiving or restoring a note, keeps the labels, numbers and comments you typed into its header.
- **Fixed:** Words you wrote by hand stay: a line added to a task's file, a note that begins between two lines of ---, and two notes captured at the same moment.
- **Fixed:** Texts in other scripts than Latin keep their facts and get ids of their own, and long lesson lists no longer push out the session's own lines.
- **Fixed:** Review names the steps left after a lesson is accepted; the model advisor no longer stops small requests; switching a job on leaves no Missed run
- **Fixed:** Lessons are saved safely — the monthly review checks project pages, and applying a knowledge update reads the content fewer times.
- **Fixed:** On Linux, Dodd recognises its own dashboard, and needs no lsof
- **Fixed:** Ideas and lesson candidates: a full disk no longer leaves a lock behind that stops every later decision.
- **Fixed:** A job that may run longer than an hour keeps its lock while it runs, and a broken request no longer clears a job's switch or note.
- **Fixed:** Moving a workspace no longer stops halfway at a Claude settings file that isn't plain JSON.
- **Fixed:** A workspace move rollback keeps what was written since the move and checks everything before it changes anything.
- **Fixed:** A new session continues at the right place: it sees the newest next step, also days later, and answers that no session has read yet.
- **Fixed:** `dodd rollback` and the recovery of an update refuse while the dashboard runs, on whatever port
- **Fixed:** Session logs and texts no longer disappear without a word: two sessions saving at once, a log with a long header, a field with a wrong name, a note that can't be read.
- **Fixed:** dodd open and dodd setup say what has the dashboard's port, and how to go on
- **Fixed:** Inbound stays open when a source fails in an unexpected way, Overview shows every dated step, and a pack's source says what is wrong and what to do
- **Fixed:** The pack builder accepts a pack that runs its leak scan as a workflow of its own
- **Fixed:** On Windows, a pack keeps its release's line endings, so `dodd packs lock` can pin it
- **Fixed:** A pack that brings everything it needs, such as GitHub, installs and updates without pnpm
- **Fixed:** A typo in `dodd.config.yaml` no longer blocks `dodd stop`, and a full disk no longer ends `dodd update` halfway
- **Fixed:** An agent can run a PowerShell script of Dodd or of a pack with `-ExecutionPolicy Bypass` again.
- **Fixed:** A project's missions are counted as its Missions tab lists them, and on a phone the links of working agents are easier to press.
- **Fixed:** Providers: "Recently read" lines up with the lists above it, and on a phone each line shows its mark beside the name.
- **Fixed:** Clearer messages for a wrong project.yaml or machine.yaml — with the file and the line of the mistake; and the `ship` skill says how to remove a finished worktree.
- **Fixed:** A press on Reload of a project report or app is no longer lost while the page reads by itself.
- **Fixed:** An open project report keeps its place and stays readable when its file changes, goes missing or Dodd isn't answering.
- **Fixed:** Review no longer says "0 of 0+", finds what only History has, and Inbound names a file or service it can't read without a full path.
- **Fixed:** Review says where an answer is kept when its task is in the trash or damaged, and one item reads more clearly.
- **Fixed:** A run log that can't be written no longer makes a job fail and run again.
- **Fixed:** A scheduled job that fails is tried once more, not at every start of Dodd.
- **Fixed:** The leak scan names what it could not read instead of calling it clean, and the upgrade sees running processes in any folder.
- **Fixed:** One stuck or killed run no longer stops all scheduled jobs.
- **Fixed:** Search finds file names, paths, versions and words with an apostrophe, and a day starts at your midnight.
- **Fixed:** An open session says which tool calls were refused, and a slow session folder no longer reads as damaged
- **Fixed:** Settings that can't be used say so: `dodd packs status` names the reason, and a mistake in `project-context.yaml` comes with its place.
- **Fixed:** Capture, the search, Feedback and the shortcuts list behave in rare moments too: a note that is never answered no longer blocks Capture, and a name with two spaces is found as a whole name.
- **Fixed:** A stop that was in doubt counts as sure only when no background start of the workspace runs.
- **Fixed:** Tasks: when a task made from a note, a session or an idea can't be written, the page says why and what to do, without a path of the computer; the form of a task stays while another program writes its file.
- **Fixed:** Instructions and docs pages match the program again — the dodd:admin, dodd:ship and dodd:run prompts, the pack lock, widget, architecture, jobs and shipping pages, and the workspace template README.
- **Fixed:** An open title field stays, with the focus, when its record can't be renamed for a moment — what is typed no longer goes to the page's keyboard shortcuts.
- **Fixed:** Two browser tests no longer fail by chance: a capture saved twice, and a press on a link in a project's report.
- **Fixed:** A typing error in dodd.config.yaml no longer reads as "no packs installed", and a folder that is busy for a moment no longer costs the link to the release.
- **Fixed:** Updates and doctor say what to do — a mismatched release folder, two services on one port, a failed git status, Codex settings that no longer fit and a backup beside a running Dodd are named.
- **Fixed:** Versions says "Up to date" only when it knows — a check that failed, never ran or is older than the installed release says "Not known", with "Check now".
- **Fixed:** Reports and apps of a project: a progress without a value says "Not known" instead of 0, and a header follows a status that a script sets later.
- **Security:** The masking of secrets in texts covers more spellings, and every page, report and log uses the same masker
- **Removed:** Nine routes of the dashboard's API that no page asks — a script of yours that reads one of them gets a 404.

### Upgrade notes

See [`changelog/0.66.1.md`](https://github.com/Dodd-Zone/dodd/blob/v0.66.1/changelog/0.66.1.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.66.0 (2026-12-24)

- **Added:** For people who work on Dodd: named browser tests, with the pictures they take, run on GitHub with one command.
- **Added:** For people who work on Dodd: a council PASS now needs a clean word-list check of every commit of the pull request and of its branch name.
- **Added:** For people who build on Dodd: new addresses for the shared counts, for what waits and who works on it, and for Review, Health, project settings and feedback.
- **Added:** See which repositories you trust and what is installed from them — `dodd packs status` and doctor show `Community: <owner>/<repo>, trusted on <date>`, apart from Dodd-Zone packs
- **Added:** Trust one pack repository outside Dodd-Zone — `dodd packs trust <owner>/<repo>` shows what it holds and records your yes, and `dodd packs untrust <id>` takes it back
- **Added:** Roadmaps say which project they belong to, a roadmap can be closed by hand, and the list names stream files that can't be read
- **Added:** For people who work on Dodd: a made-up workspace as big and uneven as a real one — 133 open tasks, 200 sessions, 34 active missions
- **Added:** Feedback: write what looks wrong or is missing in Dodd from the menu, More or the palette, and keep it in your workspace.
- **Added:** An agent can file a feedback report (`feedback_report`). It waits in Review, where you keep or reject it; nothing is sent.
- **Added:** For people who build on Dodd: `POST /api/inbound/promote` makes a task from an Inbound item.
- **Added:** For people who build on Dodd: new read addresses for job facts, other tools' schedules and whole run logs. System > Jobs shows the facts, the schedules and the logs.
- **Added:** A project's Overview shows its worktrees (needs a current Worktrees pack).
- **Added:** In Review you can also decline a knowledge update or ask for changes.
- **Added:** For people who build on Dodd: `GET /api/sessions/list` lists and searches the sessions of all agents, as the Sessions page does.
- **Added:** For people who work on Dodd: one command opens a new dashboard page in each of its states, takes pictures and collects its texts — with made-up data and a clock that stands still
- **Added:** System has a new page, Providers: from which folders Dodd reads the sessions of Claude Code, Codex and Antigravity.
- **Added:** In Review you can reject several items with one reason, open an item as a page of its own, and approve a paused set where the page tells you about it.
- **Added:** A project can be added on the Projects page, and what is typed there stays until the project is made or you discard it.
- **Added:** System > Feedback lists the reports kept in your workspace; a row opens the report beside the list.
- **Added:** A record on Inbound becomes a task with one press: Make a task
- **Added:** Every mission has a page of its own, with its numbers, checkpoints, tasks and README.
- **Added:** Dodd on a phone's home screen — its own icon, the name Dodd and a window without the browser's bar.
- **Added:** System > Jobs also lists what Claude Code, Codex and T3 Code on this computer run on a schedule of their own.
- **Added:** Review names the other projects that a knowledge update changes, and offers a way out for one that was interrupted halfway or whose project is gone.
- **Changed:** Job schedules are planned with a newer library — saved schedules keep working and keep their run times.
- **Changed:** A dashboard page shows its frame at once — the counters in the menu follow a moment later.
- **Changed:** For people who work on Dodd: a change to a file that builds HTML from data now needs a full review.
- **Changed:** For people who work on Dodd: the dashboard's self-tests are found by name — a new page brings its self-test as a file, and CI fails on one that no job runs.
- **Changed:** `dodd start` answers at once and says why a start is refused.
- **Changed:** Pages with tasks load faster — an unchanged task file is no longer read and parsed again.
- **Changed:** The menu has its new look and can be collapsed to its icons.
- **Changed:** The phone's top bar and tab bar have their new look, and Back returns to the page you came from.
- **Changed:** The Projects list shows which project needs attention first, and its search, status and order stay in the address.
- **Changed:** The Roadmaps list shows each plan's steps by status, and its search and filters stay in the address.
- **Changed:** The menu has seven destinations: Projects is one of its own, and the number keys 1 to 7 follow the new order.
- **Changed:** On a phone, lists open as sheets, and Back on Android closes what is open instead of leaving the page.
- **Changed:** Tasks opens as one list, with what is overdue first and the open task beside it — the week plan is gone.
- **Changed:** The top bar, the tabs and the way back have their new look, the same on every page.
- **Changed:** For people who work on Dodd: the checks of a pull request finish sooner; on GitHub the browser tests run in six parts and the dashboard's self-tests in two halves.
- **Changed:** Create task opens a dialog with the fields of a task, and what is typed there stays until the task is made or you discard it.
- **Changed:** Dodd's own programs and tests start faster, most of all on Windows.
- **Changed:** The approval guard blocks an agent's call and names the right way instead of asking you; it asks only about a few exact commands.
- **Changed:** The approval guard follows the new addresses of the Review page: an agent's scripted browser stays away from all of it.
- **Changed:** Knowledge > Health is one list of what is structurally wrong, in the groups Needs you, Agents can fix and For information.
- **Changed:** A start opens only the documents that changed — what the lists need of each one is kept in `.dodd/cache/kept/`.
- **Changed:** A search in the Library shows matches in the title first, and no row moves while it looks further.
- **Changed:** Markdown links with brackets, spaces or every title form are read whole, moving content rewrites them safely, and doctor names broken links.
- **Changed:** For people who work on Dodd: the council queue job asks GitHub only once in a minute in which nothing changed — before, it made about 20 calls for each waiting pull request.
- **Changed:** A roadmap has a new page: a card for each stream, one row for each step, a search and a filter for Open, Done or All.
- **Changed:** A task opens in a new panel and at an address of its own: change it in place, tick its checklist, and nothing typed is lost.
- **Changed:** For people who work on Dodd: the type check runs TypeScript 7, and `pnpm -r typecheck` is several times faster.
- **Changed:** Activity > Feed says every event in one sentence with who did it, and its search and filters look through the whole feed.
- **Changed:** The Inbox lists waiting, processed and archived notes, and follows new notes by itself.
- **Changed:** An open job says first what is wrong, shows the whole log of each run, and an agent job names its cost before it runs.
- **Changed:** The Jobs list groups jobs by source and purpose, says in words when each runs, and reads itself again every minute.
- **Changed:** An open lesson shows its whole text, how sessions get it and whether it works, in plain words.
- **Changed:** Lessons is one list that shows which lessons work, which came back and which were never used.
- **Changed:** Lesson candidates are decided in Review only; the second queue on the Lessons page is gone.
- **Changed:** The Library is a new list of every document, with search, filters and a dot at each report you have not read.
- **Changed:** A document in the Library opens with everything that belongs to it, and has a page of its own.
- **Changed:** Missions is a list like the others, and a mission's status can be changed where you read it.
- **Changed:** The open row of a list is filled with a quiet green, and rows, lists and notes no longer have a coloured line at their left edge.
- **Changed:** The start page is Overview: what waits, what is late, what comes up, how jobs and backups are doing, and what was finished since yesterday.
- **Changed:** The lists read the same on every page: filters name what is chosen, projects have their names, and the browser's tab says where a page stands in the menu.
- **Changed:** A project's Context tab shows its sources beside what the project is, and opens a source next to them.
- **Changed:** A project's page has one header with its numbers and repositories, and six tabs: Overview, Tasks, Missions, Roadmaps, Context and Settings.
- **Changed:** A project's Settings tab is one form with one Save, also for a project without a project.yaml.
- **Changed:** The browser's tab says the title of the open record, not its id.
- **Changed:** Review is one list of everything that waits for your decision, and you decide each item in the panel beside it.
- **Changed:** Review says in plain words what each item asks and what a choice does, and takes a suggested wording with one press
- **Changed:** System > Versions and updates lists the core and every pack in one place, in place of Dodd status and Packs.
- **Changed:** For people who work on Dodd: the review tool says which review a pull request needs: two reviewers, one, or none for a small change — a full review with one score is refused, and approving small changes without a review is off by default.
- **Changed:** Capture is one box and "Save"; Ctrl+Enter sends it, Enter is a new line.
- **Changed:** The search (Ctrl K) finds everything by name, grouped by kind.
- **Changed:** Corners of fields, tiles, alerts and forms are a little less round.
- **Changed:** The dashboard's documentation has one file for each page, in docs/dashboard/, and the command line names the button that Review has.
- **Changed:** Every question and notice has the look of the other dialogs and names what it is about.
- **Changed:** Jobs, Inbound and the log of the scheduler say in a sentence what is wrong with a settings, module or job file.
- **Changed:** Inbound is one list of everything your sources report, and a record opens beside it.
- **Changed:** The keys j, k and / work in more lists, and "?" shows all keyboard shortcuts.
- **Changed:** The phone's More is a short sheet: Projects, Knowledge, Activity, System, Task settings, Search and Feedback.
- **Changed:** Saved addresses of 0.65.0 lead to what replaced them — Project context, and two filters of the jobs.
- **Changed:** One name for each thing on the pages: Retry, Planned for, Agent, and "ran, check the result".
- **Changed:** Links in a project's reports and app and in a pack's pages follow one rule.
- **Changed:** Pages of a pack: a new frame with tabs, documents as high as their content, working links, and a clear word when something can't be read.
- **Changed:** A project app that reads a feed is told when the last request failed.
- **Changed:** Restart and Update now ask first when a job is still running, and name it.
- **Changed:** Back leaves a page in one step, however many of its tabs you have looked at
- **Changed:** The board of Tasks is new: a card moves by its handle or with the keys, stays where you dropped it, and says when a move did not go through.
- **Changed:** The error pages and the page for an unknown address say what to do, and look like the rest of the dashboard.
- **Changed:** Health opens in about a second instead of several, and says in words what it couldn't read.
- **Changed:** The ideas of sessions are decided on Review alone: History can mark a sent one as done, and the Proposals page is gone.
- **Changed:** The Inbox opens a note in the new panel — edit, process, archive and delete it there, and undo the last two.
- **Changed:** A project's own reports and app show what is in the file now, take the height they need, and say what is wrong when they can't be shown.
- **Changed:** The History tab of Review lists everything that was decided, and opens each decision beside the list.
- **Changed:** Sessions is one list of the sessions of Claude Code, Codex, T3 Code and the jobs, with yours first, a search in everything that was said, and what agents started behind a filter.
- **Changed:** An open session shows its transcript with the tool calls, the agents it started and the words you searched, and beside it where it ran and what it belongs to.
- **Changed:** Task settings are one page for statuses, priorities, the default project and the trash, and what you typed there is no longer lost.
- **Changed:** Review opens faster in a large workspace, its list and above all a knowledge update.
- **Changed:** Versions and updates: the update history lists every past attempt, and only a release tag on main is offered.
- **Changed:** Versions and updates: an open pack says first why it does not run, then its pages and jobs, with its settings in a fold.
- **Changed:** Project reports and apps have the look of the new dashboard
- **Changed:** A task that can't be saved says why and what to do, a refused delete no longer separates a task from its comments, and the schedule editor names an hourly job as the list of jobs does.
- **Changed:** The documentation and the dodd:triage skill name the pages of the new dashboard
- **Fixed:** The Git guard reads more forms of a GitHub address.
- **Fixed:** Dates written at night are right — a lesson candidate, an exported lesson, a new session folder and a job's default date now use this machine's local day.
- **Fixed:** A page no longer keeps its old content after a refresh — a task set to Doing and closed shows as Doing on its mission at once.
- **Fixed:** On Linux, a rollback or an update no longer hangs after its result is printed — a fault in Node could stop it at its end on a busy machine.
- **Fixed:** A page stays open, with what was typed, while Dodd isn't answering, says so in one sentence, and goes on by itself when Dodd is back.
- **Fixed:** An Inbound archive file that can't be read is no longer written over.
- **Fixed:** Opening a page — a script that arrives at the wrong moment no longer makes the browser report an error and draw the page a second time.
- **Fixed:** A mission shows the same last activity on Missions and on its project's page, and a copy or a fresh checkout of the workspace no longer makes every mission look new.
- **Fixed:** Saving another field of a task no longer puts line breaks into the notes you are typing.
- **Fixed:** A notice that comes up while you type stays — the next space or Enter no longer closes it before you have read it.
- **Fixed:** For people who work on Dodd: the council queue job no longer stops when GitHub shows a status it just posted a few seconds late.
- **Fixed:** For people who work on Dodd: the council queue job is no longer cut off in the middle when many pull requests wait — it ends in time by itself, and the next run goes on where it stopped.
- **Fixed:** “Mark read” shows in the Library at once.
- **Fixed:** A file that can't be read is said, never counted as nothing — projects, the session brief, the question tools and the age of inbox notes.
- **Fixed:** Session titles leave out the note T3 Code puts before a message, and tokens and passwords in them are masked.
- **Fixed:** A damaged task settings file is never saved over, and saving Task settings no longer stops halfway when a task file is in use.
- **Fixed:** For people who work on Dodd: self-tests lose their port less often to a test that runs beside them.
- **Fixed:** Text inside code tags in a note is always shown as text — text after a raw `<code>`, `<kbd>`, `<pre>` or `<script>` is treated like all other text.
- **Fixed:** What you typed is not lost or sent twice — a captured note, a comment on a task and the GitHub issue of an idea.
- **Fixed:** A disk that is nearly full no longer turns a saved file into half a file.
- **Fixed:** Single keys no longer act behind an open dialog, and a screen reader hears more of what the dashboard does.
- **Fixed:** "Mark as read" changes only a Markdown report inside the reports folder.
- **Fixed:** Printing a page, or saving it as a PDF, gives the whole text on white paper.
- **Fixed:** Refresh still reads the page when you type in the search or open something meanwhile
- **Fixed:** What couldn't be checked is said: local changes of an install, session logs, task files, questions, and the days in Review.
- **Fixed:** Very long texts no longer slow a page down
- **Fixed:** Sessions and Feed no longer wait 20 seconds on every visit for a slow transcript folder, and a shell command's output is no longer a title.
- **Fixed:** Saving the task settings keeps the comments, blank lines and key order of a settings.yaml that you edited by hand.
- **Fixed:** Links in a project's report work: to a place in the report, and to Dodd by its full address.
- **Fixed:** Review no longer offers Apply for a knowledge update that can't be applied because the workspace has too many files.
- **Fixed:** Opening Versions and the daily check for new releases no longer get in the way of git in your pack folders.
- **Security:** Pictures from other websites in a note load only after a click — rendered Markdown shows a box with the picture's description, its website and a Load picture button, and asks that website for nothing until the button is pressed. Pictures from the workspace, built-in `data:` pictures and pictures on the dashboard's own host load as before.
- **Removed:** Notices of a pack no longer stand on the start page, and its chips no longer in the lists of tasks.
- **Removed:** The three older pages of Review are gone: lesson changes, knowledge updates and activation are decided in the list of Review, and their old addresses lead there.

### Upgrade notes

See [`changelog/0.66.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.66.0/changelog/0.66.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.65.0 (2026-12-22)

- **Added:** Run Dodd without a terminal: `dodd start --background` and `dodd logs` — works with every launch strategy, a pack's launch adapter included.
- **Added:** `dodd status`: each running component with its pid, port, uptime and health — `--json` for scripts, exit 0 when Dodd runs and 3 when it does not.
- **Added:** A job's schedule can be set in your own time zone.
- **Added:** The brief says which active roadmaps have stalled.
- **Added:** Reset times in the status line — Dodd's short status line shows the time left on the 5-hour and 7-day limits.
- **Added:** Shared UI package: Copy button, Path, Menu and Inline confirm — nothing in an install changes: no host uses @dodd/ui yet.
- **Added:** Shared UI package: Button, Text link and Tooltip — nothing in an install changes: no host uses @dodd/ui yet.
- **Added:** Shared UI package: Run dots, Health strip and Flow chart — nothing in an install changes: no host uses @dodd/ui yet.
- **Added:** Shared UI package: the first input components — Field, Text field, Textarea, Search field, Checkbox, Radio group, Choice chips and Switch. Nothing in an install changes: no host uses @dodd/ui yet.
- **Added:** Shared UI package: number components — Metric, Sparkline, Value widget, Progress bar and Steps. Nothing in an install changes: no host uses @dodd/ui yet.
- **Added:** The @dodd/ui package gains Row with its first presets, Disclosure and Group header. Nothing in an install changes: no host uses the package yet.
- **Added:** Shared UI package: status and label components — status tones, Count badge, Key, Tag, Owner mark, Working now, Risk mark and Time. Nothing in an install changes: no host uses @dodd/ui yet.
- **Added:** Shared UI package: hover, outline and tint colours and one focus style — nothing in an install changes: no host uses @dodd/ui yet.
- **Changed:** Closing a record goes back to the page you opened it from — a task opened from a mission closes onto that mission.
- **Changed:** An approved pull request stays approved when only stage is merged into it
- **Changed:** Dashboard gates can only tighten, and new coloured left edges are refused.
- **Changed:** Dashboard lint gates: new code cannot add raw colors, raw controls or legacy classes.
- **Changed:** Known issues: a refused rollback can hang on Linux, and --allow-stopped fails for a pinned pack — nothing is changed in either case, and both have a way out.
- **Changed:** The dodd plugin is now 0.17.3 — its hooks and its admin agent changed in this release.
- **Changed:** Roadmaps show dropped steps apart from done ones, and done asks for proof.
- **Fixed:** One broken task file no longer hides every task, and comments written at the same moment are all kept.
- **Fixed:** Blank lines before a task's frontmatter no longer let a tool write over it — such a file now shows as a broken task file, and one broken task file no longer stops the lookup of a project by an old label.
- **Fixed:** Status line and hooks work in folders with special characters in their names — Claude Code, Codex and Antigravity receive the paths and the wrapped status line command exactly as they are.
- **Fixed:** The council reporter reads large GitHub answers — the merge queue no longer stands still
- **Fixed:** Ending a background start early leaves no dashboard running on macOS and Linux.
- **Fixed:** The Git guard reads more forms of a GitHub address — its push rules, the release hold and the outward-text check recognise a repo by its address in every usual form.
- **Fixed:** The dashboard's menu and tab icon show the Dōdd logo with the green macron
- **Fixed:** Dates written at night use your local day, and three quiet failures now show or clear up.
- **Fixed:** Refresh on a roadmap page says how many pull requests are left — and only a plain feed name is accepted for the feed cache.
- **Fixed:** Opening a roadmap or project page only reads — a Refresh button fetches pull request states and feed values
- **Fixed:** A second click on a task on the board always opens it — and a roadmap no longer shows a merged pull request as open.
- **Fixed:** Three rare gaps in the shared session log rule are closed — session_log_write reads the caller's id in the whole frontmatter, asks to keep the old text for more forms of broken YAML, and takes back an unreadable old text.
- **Fixed:** Shared summaries and handoffs keep their session list — session_log_write refuses a rewrite that leaves out a session the file names.
- **Fixed:** The staging copy leaves out this PC's remote-access folder — `staging.mjs refresh` no longer copies `.dodd/remote/`, or `.dodd/run/` and `.dodd/services/` (what the running programs write about themselves) into the staging workspace, and `staging-keep.txt` cannot bring them back.
- **Fixed:** Owner actions for closed tasks and work planned for later no longer count as waiting or ready.
- **Fixed:** Timing self-tests stay steady on a busy machine — one stall no longer fails them, and their limits are unchanged.
- **Fixed:** A number shared by two steps no longer updates the wrong one — and a Codex session no longer gets Claude's resume command.
- **Fixed:** Text helpers read their input once — session logs, repo URLs, the instance block and the Related list give the same results in linear time, and Windows line endings and URL endings are understood everywhere.
- **Fixed:** A job in an unknown time zone never keeps the scheduler from starting — and its details on System > Jobs say why it doesn't run.
- **Fixed:** The STAGING badge no longer covers text — on the staging copy it is now a small tab on the top edge, above the page header. The Today page also no longer shows "1 Issue" when the dashboard runs in development mode; it was a harmless warning.
- **Fixed:** Shared UI package: charts say when data is missing or old — Health strip, Flow chart and Run dots. Nothing in an install changes: no host uses @dodd/ui yet.
- **Fixed:** A time zone Dodd doesn't know takes only that job off the schedule.
- **Fixed:** An update or a restart from the dashboard keeps a background start in the background.
- **Fixed:** Update now no longer asks you to close the dashboard's own launcher programs — on Windows, a program the launcher started beside the dashboard (a pack's service) no longer counts as blocking the update, and the updater waits up to about 20 seconds for an agent's Stop-hook verify to end before it refuses. It takes effect from the update after the one that installs it.
- **Fixed:** Clearer upgrade steps and plugin update advice — A release lists a repeated upgrade step once, and doctor says what a plugin update really brings.
- **Fixed:** A repository is read only from an address on GitHub's own host — Dodd compares the host as a whole.
- **Security:** Doctor checks the dashboard's route cache — an entry passes only as a copy of a file the release ships
- **Security:** Secret masks and the leak scan know GitHub's current app token format — one shared, linear-time scan for GitHub tokens and JWTs replaces the separate patterns.

### Upgrade notes

See [`changelog/0.65.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.65.0/changelog/0.65.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.64.1 (2026-12-22)

- **Added:** Doctor spots an outdated dodd plugin — It warns when Claude Code's copy differs from the core's, and shows the update command.
- **Added:** New shared UI package for the dashboard redesign — packages/ui holds the design tokens (Dodd Carbon v2, dark only), a vendored subset of Tabler icons and Dodd's eight status glyphs with a Status component, for the dashboard and the View Kit to share. Nothing in an install changes until the dashboard adopts it.
- **Changed:** Shared UI icons follow the design map — The @dodd/ui icon subset drops the bare arrow icons, and the package's generators refuse unsafe icon names and token values. Nothing in an install changes: no host uses the package yet.
- **Changed:** Known issue on Linux: a refused rollback can hang — dodd rollback prints why it refuses and that nothing was changed, and then sometimes does not end. Ctrl+C is safe.
- **Changed:** The dodd plugin is now 0.17.2 — its session-summary skill changed in this release, so installed copies need the update.
- **Fixed:** pack-batch can release merged packs again — pack-batch --release no longer refuses every merged release PR with "unexpected merge parents or tree".
- **Fixed:** The scheduled content commit skips unfinished files — It leaves files still being written and scratch folders for the next run.
- **Fixed:** The council reporter skips failures for landed merge groups — It no longer posts a failure on a merge group commit that it finds is already in stage.
- **Fixed:** More reliable dashboard checks — the Whole words test ignores hidden search results during navigation while still detecting duplicate visible messages.
- **Fixed:** Editing an idea's text no longer proposes it twice — Proposals intake recognises it by its source and title.
- **Fixed:** More reliable rollback tests — release rehearsals capture nested CLI output without waiting for inherited pipes and identify the failed step before running dependent checks.
- **Fixed:** The council reporter checks the real stage branch — Its landed check compares against the SHA of refs/heads/stage, not the bare name stage, and records why a check failed.
- **Fixed:** No false integrity alarm after running the dashboard — Doctor and the updater no longer report Next's route cache and the launcher's owner records as extra files that are not in the release.
- **Fixed:** PR evidence check ignores replaced runs — a cancelled check no longer fails the pull request once a newer run of the same check on the same commit succeeded.
- **Fixed:** pack-batch tags releases with the owner's login — pack-batch --release creates release tags with the owner's gh login and checks it before it writes anything.
- **Security:** Crafted links, notes and comments slow Dodd down less — Bound regex cost on untrusted content in Markdown and wiki link extraction, task comment and inbox note trimming, and the improvement-bullet backfill reader.
- **Security:** Inbox, lesson and path-picker requests stay in their own folders — Inbox ids, lesson merge targets and path-picker requests are confined on every platform.
- **Security:** GitHub Actions pinned to reviewed versions — A moved tag cannot change what CI and pull request workflows run.
- **Security:** Long paths and links are read in linear time — The slash trims in paths, links and addresses no longer slow down on crafted text.
- **Security:** More text is read in linear time — Tasks, mission titles, email masks, frontmatter and memory links no longer slow down on crafted text.
- **Security:** Session lookups run in linear time — Finding a session id in a log's frontmatter no longer slows down on crafted text.
- **Security:** Session logs stay in the mission they are meant for — session_log_write refuses a named home when the session already has a folder in another mission, and never writes through a link.

### Upgrade notes

See [`changelog/0.64.1.md`](https://github.com/Dodd-Zone/dodd/blob/v0.64.1/changelog/0.64.1.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.64.0 (2026-12-19)

- **Added:** Run path-selected local checks with ci-local --changed
- **Added:** The PR evidence checker (`ops/scripts/evidence.mjs`) now ships in core with its self-test, so PR gates can rely on a tracked copy.
- **Added:** Preview official pack compatibility — inspect core ranges, release assets and manual tags without changing repositories.
- **Added:** Prepare compatibility pull requests — update official pack ranges on review branches and verify the candidate against the hosted matrix.
- **Added:** Publish reviewed official packs — after a maintainer merges the compatibility and Release PRs, tag the Release PR's merge commit with an annotated v<version> (no GitHub Release). A pack counts as released with an annotated tag on main, adopted packs can block ready, and a not-ready run exits 1.
- **Changed:** Source installs now use pnpm 10.33.2 and share the pnpm 10 store across worktrees.
- **Changed:** The merge-queue reporter attests the heavy CI jobs when every group was required, and a PASS lints the head's ci.yml with the base's lint
- **Changed:** A council PASS computes the review tier from the base map and requires the evidence check on the exact head
- **Changed:** CI uses Node 26 by default — The minimum supported version and the native SQLite binary in release artifacts stay on Node 24.
- **Changed:** The CI path map is now a data file, `.github/path-map.json`, read by a new loader — which self-tests a pull request runs does not change.
- **Changed:** A pull request that edits the CI path map, its loader, the selector or the workflow now always runs every self-test group, and the map is linted for dead, shadowed and unused entries.
- **Changed:** The review tier's place rules (which paths are T1, T2 or T3) now live in .github/path-map.json; review-tier.mjs keeps only the invariants, which can only raise a tier.
- **Changed:** A pull request that adds, removes or changes a symlink or submodule, or changes a file's mode, now runs every self-test group, whatever the path (a symlink under docs/ no longer counts as a doc).
- **Changed:** `ci-local --changed` now selects checks with the path map of the base, not the working tree's, and also runs the changelog check and the PR text scan; a lint keeps `ci.yml` and the path map in agreement (`ci-summary` must run with exactly `if: always()` and be the only job displayed as `ci-summary`, a gated job's `if:` must be in the canonical form with `!cancelled()` and the success result, its step gates may name only the groups its own gate names, and `CI_GROUPS` may not be overridden).
- **Fixed:** Recognize an exited updater during recovery
- **Fixed:** A protected path written in another case or with a dot segment is T1, and the workflow lint refuses more ways around the group gates
- **Fixed:** Check selected paths for links and junctions — content commits stage a private snapshot and recheck selections before committing. A commit never reverts a commit made meanwhile, and a failed index update keeps the commit and exits 3. Commit hooks run on the scanned tree (index entries a pre-commit hook adds are not committed; Git 2.36+ or Linux/macOS), and commit signing no longer applies. Setup rejects Windows device names and colons in the folders it creates on every platform, and in parent folders on Windows.
- **Fixed:** Safer scratch cleanup on mounted volumes — The sweep leaves volume metadata and incompletely inspected folders alone, reports why and continues with readable folders.
- **Fixed:** A stalled command in the release-artifact acceptance run now fails its row by name, and a timed-out CI suite lists the processes still running, instead of the job hanging for 15 minutes with no sign of where.

### Upgrade notes

See [`changelog/0.64.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.64.0/changelog/0.64.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.63.0 (2026-12-18)

- **Added:** A scheduled council-queue-reporter job posts the required dodd/council status on merge-queue commits as the council GitHub App, outside any workflow.
- **Added:** The council verdict is recorded as a dodd/council commit status on the reviewed head, bound to its PR, branch and base (ops/scripts/council-status.mjs).
- **Added:** node ops/scripts/entry-smoke.mjs runs every CLI, hook and MCP entry point a change can reach, for real, in a temporary workspace, and fails on a crash, a silent exit, a missing import or a registry action without a backend.
- **Added:** ops/scripts/review-tier.mjs classifies a diff or pull request into a review tier (T1, T2 or T3) from its changed paths: code is never T3, an unknown path is T2, and any read error exits 2.
- **Added:** One scratch root in the temp folder (dodd-scratch) that cleans up after a run, and a scratch-sweep job, off by default, for what a hard kill leaves behind.
- **Changed:** Typecheck and build run 2 turbo tasks at a time, so several agents no longer start about 10 tsc processes each — turbo.json sets concurrency 2 (override with TURBO_CONCURRENCY or --concurrency), and package tsconfigs keep an incremental cache under node_modules/.cache/tsc.
- **Changed:** Merge-queue machinery for PRs into stage (ci.yml merge_group, ci-summary, the train's council check); the ruleset stays unapplied and landing stays on the merge train until the council reporter is live.
- **Changed:** Single-process PreToolUse hook for Bash and PowerShell — runs lesson matching and the git guard in one Node process
- **Changed:** update-acceptance.mjs keeps its disposable install under the scratch root and deletes it when the run ends, after copying the reports and logs out.
- **Fixed:** move-content no longer follows a junction or symlink inside content/ out of the workspace, and a new hostile-input harness (node ops/scripts/hostile-harness.mjs) exercises the path and configuration commands with awkward names, junctions and secret-shaped values.
- **Fixed:** A delegated child no longer ends its run with the Dodd session-log reminder on Codex or Antigravity: the Stop hook skips it for a Codex rollout whose session_meta says thread_source is subagent, and for a T3 delegated-task thread on Antigravity, so the child's last message stays its result.
- **Fixed:** update-acceptance.mjs --faults rehearses the update and rollback transaction under injected disk faults, and a rollback whose journal cannot be written now ends in a sentence instead of a stack trace.

### Upgrade notes

See [`changelog/0.63.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.63.0/changelog/0.63.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.62.1 (2026-12-17)

- **Changed:** Release files publish without macOS when its build fails or gets no GitHub runner — Windows and Linux are no longer held back.

### Upgrade notes

None.

## 0.62.0 (2026-12-17)

- **Added:** Pack maintainers can build and verify platform-neutral release archives from tagged Git objects
- **Added:** Release preparation previews enabled pack compatibility with the proposed core before a tag exists.
- **Changed:** Content search read-only freshness cache and shared-index commit witness — avoid repeat walks and cross-process rebuild storms
- **Changed:** Parallelize CI selftest groups and reuse the dashboard build during control-plane selftests
- **Changed:** Faster cold content-index rebuilds — skip clean-reset temp visibility bookkeeping, add deterministic tie-broken ranking and a byte-bounded concurrent async rebuild/search path (`rebuildContentIndexAsync`, `searchContentAsync`) wired into MCP `content_search`.
- **Fixed:** Restore Claude hooks after plugin installation — Cached commands load from the registered local core, and delegated T3 sessions skip the duplicate log reminder.
- **Security:** Dependency security updates — Next.js 15.5.31, js-yaml, and patched transitive packages
- **Security:** drizzle-orm 0.45.4 — the run-history store moves from drizzle-orm 0.38.4, which escapes SQL identifiers correctly
- **Security:** Zod 4 — schema validation moves from Zod 3.25 to 4.6.7, which bounds memory on oversized arrays
- **Removed:** Dodd stops recognizing Jarvis settings and filenames — JARVIS_HOME and other JARVIS_* aliases, jarvis.config.yaml, .jarvis/ and jarvis.module.yaml no longer configure the runtime.

### Upgrade notes

See [`changelog/0.62.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.62.0/changelog/0.62.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.61.2 (2026-12-17)

- **Changed:** macOS CI checks a running dashboard — the release and manual job now tests setup, launchers, staging, native SQLite and the content index, then serves the production build and checks its HTTP responses.
- **Fixed:** Rollback recovers an unrecorded SQLite repair — When an older core repaired only better-sqlite3 for a different Node ABI, rollback can reinstall it from the verified cache and record the fresh repair.
- **Fixed:** Staging reports missing pack directories through linked paths — When a selected worktree lacks a module directory, staging names the missing path and keeps the current dashboard running.
- **Removed:** The meta area, initiatives, labs, intel and investigations are gone — work on Dodd is a normal mission, and unfiled session logs go to the general mission.

### Upgrade notes

See [`changelog/0.61.2.md`](https://github.com/Dodd-Zone/dodd/blob/v0.61.2/changelog/0.61.2.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.61.1 (2026-12-16)

- **Added:** dodd stop, a printed dodd update outcome, no leftover window after an update on Windows, an MCP port that moves with dodd start --port, pack installs on a fresh org, and native SQLite repaired at setup
- **Changed:** The README is a landing page — banner, dashboard screenshots, install, update and workflow diagrams, live status badges.
- **Fixed:** Updates and rollbacks of release-artifact installs no longer race dodd setup, roll back to a changed folder, or trip over Windows locking the new folder.

### Upgrade notes

See [`changelog/0.61.1.md`](https://github.com/Dodd-Zone/dodd/blob/v0.61.1/changelog/0.61.1.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.61.0 (2026-12-16)

- **Added:** A release artifact starts without pnpm install, with next start on its shipped build; doctor checks it against its manifest.
- **Added:** dodd update and dodd rollback work for a core installed from a release artifact, and a git core can move to release artifacts at its next release.
- **Added:** `dodd setup` creates the org folder and a ready workspace, offers packs and the harness sync, and starts the dashboard.
- **Added:** Release artifact builder — build-artifact.mjs packs a tag into a reproducible per-platform tarball with a dodd-release.json manifest
- **Added:** Each published core release gets tested, attested artifacts for win32-x64, linux-x64 and darwin-arm64, with a combined SHA256SUMS.
- **Added:** fetch-release.mjs downloads and verifies a release artifact from GitHub Releases or a local folder: tag on main, SHA-256 against SHA256SUMS, the manifest asset against the tarball's copy, an advisory attestation check, and a receipt.
- **Changed:** Task writes refuse dates that are not on the calendar, such as 30 February, and the task inspector, date picker, Quick add, Inbox times and Sessions day groups use the workspace's day and time zone.
- **Changed:** Single-key shortcuts can be turned off in System > Status, and Today's j and k act only inside the agenda.
- **Changed:** The docs describe one install story: npx @dodd-zone/dodd@latest setup, then dodd start, dodd update and dodd rollback; a git clone is the contributors' install.
- **Changed:** Speed up core test suites, CI jobs, Windows port/stop inspection, Doctor probes, and pack provenance checks
- **Fixed:** Capturing a note no longer clears the next one; Inbound's archive says what it does and offers Undo; Review's first-run notice and Today's Review link match what they open.
- **Fixed:** The Library register shows the Process and Delete buttons, whole status tags and times at every desktop width, and its filters and reader actions take fewer rows.
- **Fixed:** Each dashboard page has its own browser tab title and an icon, and Inbox and Review titles show keyboard focus.
- **Fixed:** On laptop screens Activation shows the added command first, Inbox and Projects keep their inspector buttons on screen, and a new lesson gets the reading width.
- **Fixed:** Status names each pack beside its switch and says when releases were never checked; Jobs says when the scheduler is off and offers Try again when it cannot load.
- **Fixed:** The task editor no longer loses typing during a slow save, never overwrites notes saved elsewhere without asking, closes on one Done press, and refuses an empty title.
- **Fixed:** Task editor: an old stored notes draft equal to the saved notes is dropped, a repeated save of saved notes is skipped, and a dropped Waiting on edit is announced.
- **Fixed:** The Tasks views take two control rows instead of four, keep the due dates beside an open task, and Week and the board fit at laptop widths.
- **Fixed:** Tasks keeps a typed search when you switch view and the List's Finished choice across a reload, says only true things when empty, and shows a worktree's branch once.
- **Fixed:** Today and Roadmaps counts now match what they name: every planned task, the Tasks page's open count, waiting and blocked apart, and release decisions as waiting on you.
- **Fixed:** Bring dashboard tags, fields, page widths and action colors into line with Carbon
- **Fixed:** One status vocabulary across pages: late is amber, Active is blue, Pending waits, and the Library title gets its width back.
- **Fixed:** Pack pages: filter chips filter, the identity column stays beside the inspector, and the phone header fits.
- **Fixed:** Phone navigation, filters and screen reader labels — Selected tabs and keyboard focus stay visible, Activity, Missions and Sessions have compact filters, and stacked tables keep their column labels. Lessons and Status fit at 320px.
- **Fixed:** Projects, Missions, Investigations and Roadmaps: one open-task count, no cut columns, clearer progress bars.
- **Fixed:** A dashboard built in one folder now runs from another: core files are found where the server runs, not where it was built.
- **Fixed:** Self-test runners: Ctrl-C exits 130, failed scripts are named, and the stock launch port test no longer flakes
- **Fixed:** Sessions: transcript search finds short conversations and ignores slow older answers, the conversation starts above the fold, and the tabs work with the arrow keys.
- **Fixed:** Keep overdue actions and job history in view, clarify previews and search, and improve keyboard and screen reader access.
- **Fixed:** Dashboard: plain problem sentences with raw text folded away, count-only context lines, one Sessions time format, and phone sheets that keep focus
- **Fixed:** Dashboard cleanup: honest counts and release state, partial source reads shown, one shortcut switch, and phone and keyboard fixes

### Upgrade notes

None.

## 0.60.0 (2026-12-15)

- **Changed:** First public release: the core moves to the Dodd-Zone GitHub org and starts its public history at 0.60.0
- **Changed:** CI runs only on GitHub-hosted runners: the LINUX_RUNNER and LIGHT_RUNNER variables are gone
- **Changed:** The core's own jobs now run in UTC instead of a fixed local timezone.
- **Changed:** ci-parallel-selftests.mjs stops a suite after 15 minutes — a hung self-test fails by name instead of holding CI
- **Fixed:** A Stop-hook check with no command no longer shows as New again after each approval.
- **Security:** Opening a GitHub issue from a proposal is an owner click — agents get 403 browser-only
- **Removed:** The workspace migrations 0001 to 0020 are gone: a 0.60.0 workspace needs none, and the runner stays for the next one (0021)

### Upgrade notes

See [`changelog/0.60.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.60.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.53.0 (2026-12-15)

- **Added:** Register + inspector v2 components for list pages — a full-height split with the first row selected on a desktop, a sheet on a tablet and a detail page with Back on a phone.
- **Changed:** New app shell: a six-item rail, one top bar with search and Quick capture on every page, destination tabs, and a fixed phone tab bar
- **Changed:** Quick capture has a project picker and "Save to Inbox"; one emerald action per screen on Today; flatter Health; calmer empty states.
- **Changed:** Knowledge pages rework: the Library is a document register (the feed is a view), Lessons has one switch, Health is one page, and Knowledge links are 44px targets on a phone
- **Changed:** Inbound is drawn around source tabs and Projects follows its frames: directory with a persistent inspector, project heading with Project config, Configuration tab, custom workspace strip
- **Changed:** Activity reworked: Sessions as one register with the session as its inspector, and the Feed as a table grouped by day
- **Changed:** Dodd status says when the core is not on a release, Jobs keeps its tools on one row, pack pages are titled with the pack, and the Library selects a linked document
- **Changed:** System reworked: a jobs register whose inspector lists each earlier run with its log, Dodd status as one Versions table, and Packs as a register with each pack's About
- **Changed:** Dashboard text follows the Carbon type scale (30/18/16/14/13/12px), with JetBrains Mono for keys, times, counts, field names and column headers.
- **Changed:** Dashboard component kit v2: square status tags, emerald commit and platinum open buttons, joined segmented controls, square filter chips with counts, register rows and segmented progress; no pills.
- **Changed:** Tasks: the List view is the register of frame 0113 (column headers, first task inspected beside it), and a phone shows one control row before the first task.
- **Changed:** Work › Tasks and Task settings follow the v0.53 frames: register rows, one board grid with project lanes, quick add with tokens, a save bar that names the changes.
- **Changed:** Inbox rebuilt on the Stitch frames: capture field, register, and in-page processing with an idempotent result; the list now follows the dates it shows
- **Changed:** Missions, Roadmaps and Investigations are rebuilt as registers: a mission's title opens its inspector, and the old investigation addresses redirect before anything streams.
- **Changed:** Lesson approval and the knowledge-update review (with its technical workstation) move from the Library to Review; the old addresses redirect.
- **Changed:** Review gets one set of tabs (Needs decision, Activation, History) with a kind filter and a register, and the Activation inspector keeps Approve in view.
- **Changed:** Today follows frame 0111: Needs you, an Open agenda with Now and the week folded in, Session continuity and a Workspace block; one-tap answers now have a 5-second Undo.
- **Changed:** Missions is a register with the inspector beside it; roadmap status tags, flat roadmap page and stacked answer options; project page fixes.
- **Fixed:** The updater no longer moves a pack whose lock pin is adopted, and a scratch folder it cannot delete no longer blocks an update.
- **Fixed:** An update can move the pack that provides the launch adapter when the workspace has a pack lock — the launch preflight reads the lock the update will write.
- **Fixed:** Fewer unnecessary interruptions during review and testing — Literal approval route searches and pack switch labels in design prompts no longer ask. The guard checks relative state cleanup after a directory change, and the model advisor leaves delegated T3 assignments to the parent.
- **Fixed:** Phone Jobs and Library show one control row before the list, phone Dodd status rows no longer overlap, and inspector sheets dim the page behind them
- **Fixed:** Review pages follow the kit: the knowledge-update page's headings, buttons and file row, short status tags, on-scale headings and 44px review checkboxes on a phone.

### Upgrade notes

See [`changelog/0.53.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.53.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.52.1 (2026-12-14)

- **Added:** A dashboard end-to-end suite: 15 flow cases on a phone and a desktop viewport, shared layout assertions and a CI job.
- **Changed:** docs/widget.md points to the widget pack's README for what the widget shows, instead of describing the old pill and rows.
- **Fixed:** Details open in the shared inspector everywhere, and Back closes them: System jobs, tasks opened from Today or a roadmap, and Sessions.
- **Fixed:** Lessons intake no longer shows as Broken when one session log is invalid — it warns, reads the rest, and Today names the logs to fix.
- **Fixed:** Release notes list the PRs a merge train landed — no more "Direct release commits" for a train-only release.
- **Fixed:** Task settings no longer offer edits Save refuses, phone capture writes the same note as the desktop box, and missing links say so.
- **Fixed:** staging.mjs setup finds a pack's dev clone when git spells the org folder by its real path (macOS /private/var).
- **Fixed:** Stopping the dashboard also stops its health widget — no widget left watching a dead port after stop-running, Ctrl+C or the supervisor's stop.
- **Fixed:** Long answer options and paths wrap instead of being cut off, and the phone page height follows Android Chrome's address bar.

### Upgrade notes

See [`changelog/0.52.1.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.52.1.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.52.0 (2026-12-14)

- **Added:** Agent-integration loader — sync can run through the agent-integration pack, with the built-in code as the fallback and a shared fixture that proves it.
- **Added:** Update transaction library — a journal, an update lock and crash recovery for moving core, packs and the pack lock together (no caller yet).
- **Added:** /review/activation: review every file of a skill, check or app that waits for approval, then approve it with one click.
- **Added:** The activation store (@dodd/activation): approved revisions of workspace skills, pinned checks and project app code, with owner approval, restore and delivery copies. Nothing calls it yet.
- **Added:** Migration runs can be undone — every --apply is a journaled run that is reverted when a migration fails, and migrate.mjs --revert <run> undoes one by hand.
- **Added:** dodd packs status and dodd packs lock --preview: see each installed pack's release provenance and the pack lock a write would produce
- **Added:** dodd packs lock --write writes the previewed pack lock, with per-pack adoption and put-back on failure, plus a pack author guide
- **Added:** A project's Access tab shows what its approved app asks for and what you granted, and lets you grant each capability or revoke it with your own click.
- **Added:** Project apps are activation groups, and what an approved app may do is a separate owner grant bound to its approved revision.
- **Added:** Work has a Projects page: a directory of every project and a native overview for each, plus a comment-preserving project metadata writer.
- **Added:** Project widgets, machine-configured feeds and triggers, and the save, feed-read and trigger actions a project view can be granted.
- **Added:** Project pages show the project's reports and its approved app in sandboxed frames, with Overview widgets, a bridge to granted actions and an owner confirm for outward calls.
- **Added:** A project's Settings tab edits its identity, status, branding and landing tab in place, and a project's accent, fonts and logo style its own pages.
- **Added:** ops/scripts/update-acceptance.mjs rehearses the v0.52 updater end to end on disposable installs; Update now no longer reports a verified update as failed because a doctor row failed.
- **Added:** Update now prepares before it stops the dashboard and rolls back a release that does not start; versions.mjs rollback returns to the previous release set; dodd packs add and install move packs into the versions layout.
- **Added:** The View Kit: the plain script and stylesheet that project reports and apps will use, with nine elements and the link and navigate bridge.
- **Added:** Work > Inbox: the unprocessed brain-dump notes get their own page, with the open note beside the list; the old Library link redirects.
- **Changed:** Library: the heading and tabs use the shared page frame; on a phone the views are a row of links, and the reader has a Back link.
- **Changed:** Missions opens as a register (table on a desktop, cards on a phone); the territory map is a second view at /missions?view=map.
- **Changed:** Attached homes get only the skill revisions you approved, and the Stop-hook verify runs only an approved command list: approve the current set once on /review/activation after upgrading.
- **Changed:** Built-in agent sync deprecated — the agent-integration pack owns dodd sync; the core copy stays as the fallback, and doctor says which runs.
- **Changed:** The brain-dump bar, Capture new item and File inbox item follow the Carbon frames: a Save button in the bar, calmer dialog layout, and a bottom sheet on phones.
- **Changed:** Inbound: the page frame, a search box, an inspector with Archive and Open Review, returned records, and a phone card layout.
- **Changed:** Lessons waiting for approval show what is live beside what is proposed, how it reaches sessions and where it applies; a knowledge update opens in a technical workstation.
- **Changed:** The lessons queue offers at most 5 new candidates a week and keeps the rest held back; one claim from many sources is one candidate with evidence.
- **Changed:** Missions get an inspector with checkpoints from roadmap steps, a roadmap folds into streams on a phone, and Project context reads as a source list beside a reader.
- **Changed:** The git guard now protects every installed pack folder in packages/; the leak scan and the rename migration drop a legacy pack-folder name.
- **Changed:** Sessions, System, Dodd status, pack pages, Task settings and the Library check pages use the shared page frame and state blocks, and read correctly at 390px.
- **Changed:** Review's two lists (Needs decision and History) use the new page frame: a heading row, page tabs with counts, and register rows that open as a whole.
- **Changed:** Roadmaps and a roadmap's page use the shared page frame: heading with Back on a phone, a summary card with progress counts, and streams as panels.
- **Changed:** A task opens in an inspector beside the Tasks register, the weekly plan moves from Today to Tasks, and processing a brain-dump note into a task reports its counts and never repeats.
- **Changed:** Tasks moves onto the shared page frame: heading row with the counts, view tabs, a register-style list and a phone layout for the filter bar and rows.
- **Changed:** Today's header, This week strip and Now section follow the Carbon Today frame.
- **Changed:** Today's side panel is restyled, gains session continuity with copy-only resume commands, and has a one-column phone layout.
- **Changed:** Updates pick each pack's newest release that supports the new core and run as one journaled transaction: everything is installed and checked before the dashboard stops, and a failed switch, migration or check rolls back by itself.
- **Fixed:** Dashboard polish from the final v0.52 UI review: Escape closes every Inspector, one bad inbox note no longer blanks Tasks and Inbox, one frame for every page, one palette trigger, Sessions detail as a sheet on a phone.
- **Fixed:** Missions inspector, roadmap folds and Project context: five follow-ups from the review (open group, keyboard focus, phone alignment, phone reader, search clears folds).
- **Fixed:** The leak scan no longer turns commas inside denylist comments into false terms.
- **Fixed:** One invalid project.yaml no longer blocks other projects' reports and apps, and a document that cannot be shown is an error state in its frame instead of raw JSON.
- **Fixed:** Doctor probes the dashboard on the install's own port, a repeated legacy answer adds no second note, and Sessions treats a missing transcript folder as empty.
- **Fixed:** Doctor no longer calls workspace skills an old layout — `.claude/skills` is where activation reads the workspace skills it approves (docs/activation.md), so doctor stops warning about it; `.claude/agents` still warns.
- **Security:** The state guard no longer asks about temp or worktree copies of a workspace, and now asks before an agent grants or revokes a pack permission
- **Security:** The state guard also asks when a command names the .dodd folder by a glob or its 8.3 name, or hides a browser opener in git grep -O
- **Security:** A link outside every project root now counts as the project it points into, and project views gain task.update and knowledge.propose actions.
- **Security:** A project frame's bridge runs over a per-document channel, so a page the frame is sent to cannot act for the app or receive its replies.

### Upgrade notes

See [`changelog/0.52.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.52.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.51.0 (2026-12-14)

- **Added:** Private storage for installed-pack task grants — The core can persist and revoke scoped task read grants without carrying them in current private backups.
- **Added:** Scoped task reads for installed packs — The core can bind a read handle to an installed pack's identity, workspace and granted projects. The handle rechecks authority on every call.
- **Added:** Numbered answer storage foundation — Add explicit job/session claim and acknowledgment APIs while keeping existing answering behavior unchanged.
- **Added:** Stock launcher carries one selected port through start, open and update
- **Added:** Numbered answers from the dashboard — The answer and withdraw routes accept the precondition a form saw and a request id, and deliver task answers at once.
- **Added:** Task answer identity — Bind a task's question to the task its ref names when asked, and record that target in numbered task claims.
- **Added:** Codex sessions get Dodd's lessons, guards, notices, model advice and verify on Stop — codex-sync's hooks piece now writes four more handlers into <codex home>/hooks.json (SessionStart, UserPromptSubmit, PreToolUse for Bash, apply_patch and MCP tools, and a 600 s Stop for verify), all through the Codex adapter codex-hook.mjs, and the Stop log reminder counts a Codex rollout's calls. Codex hooks cannot ask, so a guard that would ask denies there with its reason.
- **Added:** Dashboard acceptance runner — an opt-in script that serves a synthetic workspace and checks routes for axe findings, overflow at three widths, dialog focus and screenshots.
- **Added:** The dashboard has one set of loading, empty, error and partial blocks, and its own error page: a page that throws no longer falls back to Next's default screen.
- **Added:** Decision outcomes — an answered or withdrawn job or session question leaves one short tracked record.
- **Added:** Attach: Claude Code and Codex sessions in any folder get Dodd, while the full workspace rules stay in the workspace — claude-sync --attach and codex-sync --only attach write a short everywhere text (plus the workspace's optional CLAUDE.attach.md), the workspace's plugins, marketplaces and environment, and links to its skills into a user or profile home, checked by doctor and removed by --detach.
- **Added:** Inbound has a written identity contract: stable row and decision IDs, cache ownership, saved links and the outward-action recheck
- **Added:** Knowledge update outcomes — an applied or reconciled project knowledge update leaves one short tracked record.
- **Added:** Lesson rejection outcomes — a rejected candidate leaves one short tracked record, on every file system.
- **Added:** Merge train: ops/scripts/train.mjs lands several reviewed PRs into stage after one full CI run.
- **Added:** License the core under MIT (LICENSE file and license fields).
- **Added:** Shareable outcome contract — one short, redacted, tracked record per settled effect, written by the owning store.
- **Added:** State outcomes acceptance — a git clone sees the shareable outcomes, a private restore brings back the receipts.
- **Added:** Outward GitHub actions can be run through a recheck of the acting account and repository right before they send
- **Added:** dodd pack-grant — The owner lists, previews, grants and revokes installed-pack grants: task.get projects and each MCP tool.
- **Added:** Pack MCP tool descriptors — A pack's `tool` contribution can declare one MCP tool in a bounded, versioned `dodd.tool/1` descriptor, which the installed identity covers.
- **Added:** Pack MCP tools — The Dodd MCP server serves each pack tool the owner has granted over stdio, HTTP and the loopback bridge. Every call rechecks the pack's state and the tool's grant.
- **Added:** Per-tool grants for pack MCP tools — The private grant store records an explicit owner grant for each pack tool, bound to the pack's version, artifact and workspace.
- **Added:** Dashboard page frame primitives: heading row, page tabs, register and inspector layout, phone title with Back.
- **Added:** Review lists Inbound decision requests, such as a pull request awaiting your review, as the same item as its Inbound row
- **Added:** Sessions page: read more than one Claude config dir or Codex home — list them under agentHomes in the private .dodd/machine.yaml (for tools such as T3 Code that keep one config dir per profile); sessions merge, a repeated id shows once, and each row names its folder.
- **Added:** staging.mjs setup can copy a pack installed without git, or says exactly how to provide it
- **Added:** Task answer delivery — A numbered task answer reaches its task once, as an immutable comment record, and only its current revision.
- **Changed:** Retryable lesson rejections — New candidate rejections keep a private receipt so retries reuse the same decision.
- **Changed:** Shared Library content model — Core and the dashboard can read the same workspace content model.
- **Changed:** Needs you and Roadmap answers — Answer buttons send the state they showed, so a double click or a stale page never replaces an answer, and task answers arrive as comments.
- **Changed:** A run the busy run lock refuses now leaves one distinct `refused: run lock busy` record per scheduled slot, instead of nothing. The slot is still retried, and the record does not count as a failure.
- **Changed:** PR CI runs Node 24 only and only the self-tests its changed paths select; pushes to stage, main and train branches still run everything.
- **Changed:** Inbound rows carry a host-set ID, and a provider can mark a row as a request for your decision
- **Changed:** Pack lock schema 2: dodd.packs.lock.json can now record where a pinned pack came from (a trusted Dodd-Zone release with its repo and commit, or a pack the owner adopted by hash), and an entry with no modules no longer holds unrelated folders.
- **Changed:** Docs are ready for a public reader — a fresh-clone path, a platform and harness support table (macOS unverified), no dead links to private packs, and a trimmed .env.example.
- **Changed:** State inventory tells absent from empty — and counts the tracked outcomes a fresh clone has.
- **Changed:** The supervised start (start.bat, dodd start) now owns the shared MCP server as its own role: reported ready in the supervisor status, kept running through a web restart, and stopped with Ctrl-C or a stop. A server already running, or a foreign listener, is left alone.
- **Changed:** A merge-train landing on stage reuses the train's full CI run instead of running the self-tests again, and release.mjs --prepare reuses it too.
- **Changed:** docs/widget.md describes the widget starting at any dashboard port, bound to its exact workspace and port, one widget per workspace and address.
- **Fixed:** Complete release previews — Fresh release prepares include all folded changelog fragments and legacy entries in the release PR and GitHub release-notes preview, matching resumed prepares.
- **Fixed:** Stock launcher fallback stop verifies workspace and current process ownership
- **Fixed:** Keep replacement answers pending — A successful job run, decision read or task-note handoff acknowledges the answer it received.
- **Fixed:** Missing staging pack roots are reported — Setup names unavailable package directories, and refresh and start refuse before replacing a staging copy or stopping its dashboard.
- **Fixed:** Fresh dashboard types during typecheck — Standalone typechecking validates current routes even when an earlier Next.js build left stale generated types.
- **Fixed:** Check the target launch adapter before stopping Dodd — updates refuse an incompatible, held or mismatched adapter while the running release is still available.
- **Fixed:** Answer delivery follow-ups — Older questions answered the legacy way reach only a task that already existed, edited answer records are republished, and reading a task no longer waits on the decision lock.
- **Fixed:** Check every pack's tested core range before an update stops Dodd — an update to a core that a pack's host.core excludes is refused instead of leaving that pack held after the restart.
- **Removed:** The dead TeamCity Overview tile and `/api/ci` are gone — a module that still declares the `ci-health` tile gets one error line on Today instead of a card.
- **Removed:** The dead TeamCity Inbound reader and table are gone — a module that still declares the `teamcity-builds` reader or `ci-tree` renderer gets one error line instead of a tab.

### Upgrade notes

See [`changelog/0.51.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.51.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.50.1 (2026-12-11)

- **Fixed:** Pack pages and job freshness — Unknown packs return HTTP 404, installed packs retain their pages when held, and source freshness accounts for a stopped scheduler.
- **Fixed:** Staging port ownership — Refresh can proceed while a dashboard serves a different workspace, and start identifies the listener before allowing replacement.
- **Fixed:** Upgrade preflight and pack launch — Upgrade previews show checkout and layout blockers, Windows extension stop scripts receive the workspace path, and launch refuses adapters from held packs.

### Upgrade notes

See [`changelog/0.50.1.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.50.1.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.50.0 (2026-12-10)

Summary: A Review destination for your decisions, protected changes that only your click applies, and packs that are checked, switchable and supervised; Worktrees becomes its own pack.

Highlights:
- **Review:** one page (key 3, and a phone tab) lists the knowledge updates and lesson changes waiting for you, with a count on the rail.
- **You approve, agents propose:** a lesson or knowledge-update change applies only from a click on the dashboard; an agent's attempt is refused or asks you first.
- **Packs:** a pack loads only the parts its manifest declares, a locked pack is fingerprinted with the scripts it runs, pack services run under the supervisor, and Dodd status turns each pack off and on.
- **Worktrees pack 0.2.0:** `dodd wt`, the Worktrees page, Today rows and task chips now come from the pack. Install pack 0.2.0 before updating the core.
- **Carbon look:** the dashboard has a new rail, a phone tab bar and bundled fonts; the dashboard and the scheduler run as separate supervised processes.
- **Removed:** comm and the exchange. Node 24 is now the minimum.

- **Changed:** Review decision panel in the Carbon look — the apply action says what it writes and, when disabled, shows why beside it; the confirmation, requests and engine are unchanged
- **Changed:** The hook guard asks before an agent applies a knowledge update — in Claude Code and Antigravity, the lessons hook's built-in guard asks before a tool call that writes under `.dodd/knowledge-updates/`, calls the apply code, posts an `apply` to `/api/knowledge-updates`, uses the old `knowledge_apply_update` MCP tool, or drives a browser on the review page. It is a speed bump, as for lessons. Only a proposal's apply is protected: a direct edit of a knowledge source is an ordinary content change, reviewed like any other git change.
- **Changed:** Only you apply a knowledge update — agents propose and you apply on the dashboard review page. The MCP tool `knowledge_apply_update` is gone, and `POST /api/knowledge-updates` with `action: apply` refuses with 403 `browser-only` anything but the page's own click (a same-origin browser request on a trusted host), single files and related sets alike. Proposing, reviewing, restoring and reconciling are unchanged.
- **Changed:** A contract pack runs only the parts its manifest declares — in a `dodd.pack/1` pack, the scheduler, the dashboard (pages, provider, startup) and `pack-services.mjs` load a module's jobs, pages, services, provider and startup only when `dodd.pack.yaml` declares each as an active contribution; an undeclared part, or one whose optional dependency is missing, is left out and reported. Packs without a contract manifest are unchanged.
- **Added:** Contract packs declare their jobs, pages, services, provider and startup as contributions — `@dodd/core-lib/pack-contributions` maps a `dodd.pack/1` manifest's `provider`, `startup` (new type), `job`, `page` and `service` contributions onto the parts of the pack's modules, so an undeclared part, or one whose optional dependency is missing, can be left out. A fixture pack exercises each type.
- **Changed:** Knowledge-update review in the Carbon look — the review page (`/library/project-context/updates`) shows the proposal's state as a word with a glyph, each file's outcome, every diff with the file's own line numbers, and the digests in a details panel; no route, API or engine change
- **Fixed:** Upgrades no longer wait 90 seconds after the MCP smoke test — `upgrade` and `versions adopt` continue as soon as the new release's MCP server answers, instead of when the smoke test's timeout runs out.
- **Fixed:** The upgrade's MCP smoke test reads the whole tool list — an answer delivered over several pipe reads (Dodd's is about 54 KB) no longer fails the smoke test as "no tools/list answer", and a server that crashes fails it at once instead of after 90 seconds.

- **Added:** Lessons need your approval on each machine — after this upgrade lessons are paused (none is injected) until you approve the current set once on the dashboard (Lessons > Pending, "Approve current lessons", as committed in git HEAD); after that a new lesson or a change to a lesson's title, summary, category, status, severity, always, guard or triggers waits on the Pending tab while sessions keep the last approved version. Losing the approval state (a deleted `.dodd`, `git clean -fdx`) pauses lessons again; nothing approves by itself. Accept and escalate on the page approve at once; from the CLI or an agent they wait. `lessons.mjs approve --print` gives the link; Needs you, session start and `doctor` say what waits; a hook guard asks before an agent touches the approval state or opens the browser. Body, source and date edits need no approval.

- **Fixed:** Refuse `.` and `..` as mission and initiative slugs — `POST /api/missions/move` accepted them and rewrote the frontmatter of `content/README.md` or `content/meta/README.md`; it now requires the slug to resolve to a direct child folder of `missions/` or `meta/initiatives/` (HTTP 400 otherwise). New-item capture and lesson memory sources refuse the same names. The capability catalog is back in sorted ID order and its self-test now runs in CI.

- **Changed:** Recover from interrupted state backups and restores — `state-backup.mjs abandon-restore` gives up a restore whose backup is lost, a rerun removes the restore's temp files, `status` reports a partial backup and the next `create` removes it (only folders a create recorded and marked itself), a database with no rows (a dashboard's first start) no longer counts as private state and restore replaces it unless it is open in another process, unknown paths are summarised by folder, and a nested workspace copy under `.dodd/` needs `--include-nested-copies` or `--exclude-nested-copies`.

- **Added:** Back up and restore private workspace state — `ops/scripts/state-backup.mjs` copies `.dodd/` by the layout map's directory rules (unknown paths kept for review, caches and locks skipped, databases through SQLite's online backup), verifies the copy, and restores it into an empty state folder (or adds missing files with `--merge`) without overwriting or writing through links, so an interrupted restore can be rerun. `create` and `restore` need an explicit `--ws` and reject unknown options. `status` and a Doctor row report private state as absent on a fresh clone instead of empty.

- **Changed:** Carbon look and navigation for the dashboard — the rail shows five destinations: Today, Work (Tasks, Missions, Roadmaps and Inbound), Knowledge (the Library), Activity (Sessions) and System (Jobs, the activity feed and Dodd status). Number keys 1-5 select them; `display.pages` still hides workspace pages. On a phone a bottom tab bar (Today, Work, Capture, More) replaces the top strip and the dock. Colours, corners and type follow the Carbon design system: emerald for interactive and selected, platinum for the one primary action, coral, amber, emerald and blue for status, and Space Grotesk, Inter and JetBrains Mono bundled with the dashboard (SIL OFL 1.1), so nothing is fetched and rendering no longer depends on installed fonts. New shared components (button, field, tabs, inspector, toast, line diff) for the pages that follow.

- **Changed:** Investigations open under Missions — the workbench moved to `/missions/investigations`, and `/library/investigations` and `/investigations` redirect there with every query parameter. Missions shows each investigation with its triage state on the mission lifecycle (open is Draft, resolved is Complete) without rewriting files. A numbered "Candidate causes" list now counts.

- **Added:** Protected knowledge updates for a related set of files — one proposal covers two to twenty project-context files, the review page shows every file's change, and approval applies the exact set once with per-file receipts, reconciliation after an interruption and a reviewed restore. New pending lesson candidates expire after 30 days.
- **Added:** Module discovery resolves contract packs through the pack host — modules in a folder whose `dodd.pack.yaml` declares `schema: dodd.pack/1` load only while the pack resolves active. The gate covers the scheduler, the dashboard's contributions and providers, dashboard startup, install status (which lists held packs), the MCP exchange tools in every transport, the `validate` CLI, pack services (`list`, `prepare`, `start`) and the Antigravity plugin sync. Inputs are the core version and platform, an optional `dodd.packs.lock.json` (its entries may record a pack's `modules`, matched by folder or manifest name, ignoring case), and the private `.dodd/machine.yaml` `packOverrides.<id>.enabled`. A disabled pack keeps its configuration, caches, pack state and history. The gate runs before module-name de-duplication and holds any folder whose pack identity is uncertain: a damaged `dodd.pack.yaml` (directory, link, empty, unparseable, contract keys without a valid `schema`, or any `schema` value on a naming file), duplicate pack ids, a lost or conflicting manifest, a module root too far below its manifest and, while the lock or an override names a pack no folder declares, the folders that could be it. Packs with a valid naming-only `dodd.pack.yaml` or none load as before in a workspace with no lock and no `packOverrides`. Launch adapters, the `upstream-watch` command and migrations are not gated yet, and nothing writes the lock. Before rolling back to an earlier core, remove `packOverrides` from `.dodd/machine.yaml`.
- **Changed:** The dashboard and the scheduler start as separate supervised processes — `start.bat` and `start.sh` run web (`next dev` on 38472) and the scheduler as sibling roles. A web crash, or `service-supervisor.mjs restart web`, restarts only the dashboard and leaves a running job alone; stopping or restarting Dodd (`start.bat`, `start.sh`, `stop-running`, Ctrl-C, `dodd update`) still stops the scheduler and cancels a running job. Role output stays in the window and in `.dodd/logs/`. `DODD_SUPERVISOR=0` keeps the single process, and the launcher falls back to it when web cannot start supervised. `stop-running` stops the supervisor first. The shared MCP server and bridge still run inside the dashboard.
- **Changed:** A scheduled run cut short by stopping the scheduler is not run again — a graceful stop, Ctrl-C, `stop-running` or `dodd update` now records it as interrupted, like a crash, on every platform; the next start no longer runs it a second time. Re-run it from System > Jobs. If the process cleanup after that cancel cannot be verified, the run is still interrupted and not re-run, with a "cleanup not verified" warning in System > Jobs, `jobs list` and `/api/health`. A standalone `jobs start` and manual runs keep the old behaviour.
- **Added:** Run outcomes — System > Jobs and `jobs list` tell completed, failed, interrupted, refused (nothing spawned), missed and skipped runs apart. A run whose preparation refuses is recorded with a `refused:` reason. A Run now left unfinished by a dashboard restart or crash is recorded as interrupted when the dashboard starts again, and a scheduler restart no longer marks a Run now that is still going as failed.
- **Fixed:** A supervised scheduler is ready once it owns dispatch, so a long boot catch-up run is no longer stopped by the readiness timeout and then left interrupted.

- **Changed:** CI self-tests run as three parallel jobs — `checks`, `checks-scripts` and `checks-dashboard` run at the same time on the self-hosted runners, each keeping pnpm and temp files in its own runner folder, and the short leak-scan, changelog, change-classification and PR-text jobs run on GitHub-hosted runners (`vars.LIGHT_RUNNER` overrides). `release.mjs --prepare` reuses a stage push whose jobs together ran every replayed command.

- **Added:** Look up saved session handoffs from MCP — find a workspace session log by id, optionally scoped by harness and logical provider instance. Summaries can record a dated next action and workspace evidence pointers.
- **Fixed:** Workspace-scoped session discovery can read disposable native Claude Code, Codex and Antigravity homes without inheriting the dashboard host's provider homes. Native local discovery remains the default; custom home routing is deferred.

- **Fixed:** Cancel job descendants before scheduler handover — Windows Job Object timeouts and cancellation are bounded after acknowledgement. Direct launches verify process identities and warn when cleanup cannot be verified. A successor accounts for the exact interrupted slot and can still catch up the next one.
- **Fixed:** Report scheduler standby failures and keep pause errors local — doctor warns when no live scheduler can dispatch, and the pause endpoint keeps workspace paths in the local log.

- **Fixed:** Isolate invalid project manifests during task writes — tasks for healthy projects and without a project remain writable, and ambiguous project writes report the invalid manifest.
- **Added:** Discover bounded knowledge from registered project roots — resolve aliases, linked tasks and local paths, report incomplete discovery, and check current grants and source revisions when resuming a read. Search retains Markdown backlinks through content moves.
- **Added:** The brief names what a session left to do next — a session's `presence_set` `next` line (with its task and session) shows under "Next actions" in `dodd_brief`, from the dashboard and from the files-only fallback; no new schema. The MCP server uses the dashboard's brief only when its `x-dodd-workspace` header names the server's own workspace, so a server for a second workspace no longer shows the default dashboard's tasks and next actions; a presence note whose `next` is not text is skipped.
- **Fixed:** Every displayed work count equals the records its link opens — one selector module (`@dodd/tasks/selectors`) now defines overdue, due today, due this week, in progress, waiting, blocked, planned, ready and open-per-project for Today, Tasks, Settings, the brief and the MCP (`task_list` takes `scope`); the brief counts in-progress tasks that are late or due today, and the project table links to the open count it shows; tasks filed under an alias a project absorbed count, filter and group under that project, and tasks with no project have their own `?unfiled=1` filter (MCP `unfiled`) instead of `project=none`; Today's Agents panel previews and links the `ready` scope, and Tasks counts against the workspace's date rather than the browser's.
- **Added:** A blocked roadmap step reports ready when what it waited on closes — `blocked_by` and `depends_on` entries (tasks by id or key, steps by id or number) are resolved on every read, so the roadmap page, `roadmap_get`, `roadmap_list` and the brief (dashboard and files-only) show the step as ready without rewriting any stream file; an unquoted number (`1.2`, `1.10`) is read as written, a step's `task:` takes an id or key in any case, and an invalid, self-naming or ambiguous entry keeps the step blocked with a reason; a roadmap whose blocked steps are released stays active.
- **Changed:** One scheduler per workspace, with a health endpoint — the dashboard's scheduler takes the same scheduler lease as the supervised one before it dispatches and otherwise waits on standby, so two dashboards or a dashboard and a supervised scheduler never both dispatch; the new read-only `GET /api/health` reports each role's pid, uptime, version and the scheduler lease state.
- **Changed:** Run the pack host contract self-test in CI — it was only run by hand; pack manifests and `.dodd/packs/<id>/` state folders now share one pack id rule.
- **Added:** Read-only workspace conversion preview — reconcile project identity and machine bindings across legacy and current files, with owner questions and a local state inventory.
- **Fixed:** Repair the SQLite native binary without touching other checkouts — pnpm hard-links one binary into every checkout, so the repair now detaches this checkout's copy before downloading instead of overwriting the file that other checkouts and a running dashboard use.
- **Fixed:** Portable project identity — preserve branding fields on partial edits, diagnose unmatched machine bindings and recheck the repository destination after Worktrees verification.
- **Fixed:** Hooks read only the top-level worktree root and keep machine paths out of errors — the verify hook ignores a project's nested `packs.worktrees.wtRoot` in `.dodd/machine.yaml`, and the git guard no longer echoes that file's parser message, which could quote private paths.
- **Fixed:** Allow read-only tag listings in protected checkouts — tag writes and release publication still require the existing workflows.
- **Fixed:** Daily dashboard capture, task counts and keyboard controls — derive Capture slugs from titles, ask where to file inbox items, and open the records behind task counts.
- **Added:** Run web, MCP and the scheduler under an isolated supervisor — a preview of separate service lifecycles (restarting web keeps the others running, one scheduler owner, bounded restarts and logs); it is not wired into startup yet.
- **Fixed:** Keep the isolated supervisor lock exclusive through stalls and partial writes — lock publication is atomic, unreadable state fails closed, and takeover requires a confirmed dead owner.
- **Fixed:** Stop pack services safely — verify process creation times before stopping services, start Windows services without a visible console, and roll back services launched by a failed startup.
- **Changed:** Build the production dashboard in CI — code changes must compile and generate their Next.js artifacts.
- **Added:** Share task reads across the CLI, dashboard and MCP — the task-get command and pack adapter use the same scope and revision checks.
- **Added:** Reproduce SQLite driver qualification — compare packaged search, run history, concurrent access and online restore on disposable databases.
- **Fixed:** Repair an outdated SQLite native binary on Windows — changing Node versions no longer leaves the probe holding the old binary open during repair.
- **Added:** Pack host contract — a versioned portable pack manifest, the tracked `dodd.packs.lock.json`, artifact identity checks, host-range compatibility and dependency resolution, proven on a synthetic fixture; no loader or activation changes yet.
- **Changed:** Start Linux CI checks directly on pushes and manual runs — only pull requests use the separate documentation classifier, and a failed diff fails the gate.
- **Fixed:** Daily brief stays readable on a busy day — the brief is budgeted by section inside 3000 characters, so jobs, sessions and active missions are no longer cut off after a long task list, and unread sources are named unknown.
- **Changed:** Run two independent release self-tests together in Linux CI and local replay — they share a checkout and install on one runner.
- **Added:** Portable project identity and private machine bindings — Tasks, project context and Worktrees read versioned manifests, preserve pack settings and refuse conflicting write targets.
- **Changed:** Save workspace content locally by default — use `--push` to request publication and `--push --dry-run` to preview outgoing history. An unavailable or refused push reports a separate notice while the snapshot stays in local Git.
- **Added:** Layout map for the `.dodd/` state folder, with a read-only inventory (`node ops/scripts/state-inventory.mjs`) — each location records its owner, lifetime, sensitivity, backup rule and restore need, pack state gets one folder per pack under `.dodd/packs/<id>/`, and unknown and legacy paths are reported without moving anything.

- **Added:** Cross-project proposal listing — listAllUpdates reads every project's knowledge-update proposals with one snapshot (about 1 s for 21 records over 14 projects, where listing each project took about 18 s)
- **Added:** Packs can add a CLI command, a row inspector, several Today rows and task chips — a `command` contribution (`dodd wt` now runs the Worktrees pack's), a provider table `detail` drawn in the Inspector, `attention` lists capped at 20 with an "N more" row, and an optional `taskChips` callback on task detail and Work rows.
- **Added:** Turn a contract pack on or off on Dodd status — the new Pack state section lists each contract pack with its state and reason, and its switch writes packOverrides in .dodd/machine.yaml; a pack that is off keeps its settings, caches and history.
- **Added:** Review destination — a Review page and rail entry list what waits for your decision (knowledge updates, paused lessons, lesson approvals) with a count; number keys now run 1-6
- **Added:** Propose a change from the source reader — a selected source lists its open proposals and offers a text editor that prepares a proposal; nothing is applied from there
- **Changed:** Changelog fragments, the release — `release.mjs --prepare` assembles CHANGELOG.md and changelog/<version>.md from changelog/unreleased/ and the release page maps PRs from the commit that added each fragment.
- **Changed:** Changelog fragments, the PR gate — a PR adds changelog/unreleased/<date>-<slug>.md instead of editing CHANGELOG.md, so parallel PRs stop conflicting.
- **Changed:** A pack lock now covers each job's whole folder and the paths a contribution lists in files: — a changed job script, a file in its node_modules, or a listed service program holds a locked pack; code loaded from outside the job folder is covered only when files: lists it.
- **Changed:** Pack services run under the supervisor — in a supervised start each service of an active pack runs as its own pack-<id> role: started once the dashboard is ready, restarted with back-off if it crashes and stopped with Dodd. pack-services.mjs start leaves them to a running supervisor.
- **Changed:** The machine registry ignores top-level keys it does not know — .dodd/machine.yaml no longer fails to read or write because a newer or older core, or a pack, added a key; the key is kept on write and doctor warns about it.
- **Changed:** Dodd now targets Node 24 or newer — CI runs 24 and 26, and doctor.mjs and upgrade.mjs warn on an older Node.
- **Fixed:** The stop-running self-test no longer fails at random in CI — it now waits for each test listener to exit before the next step; the product script is unchanged.
- **Fixed:** An update no longer runs a held pack's dashboard extension stop script — dashboardStartup.stopEntry runs only while the pack loads and declares its startup.
- **Fixed:** After Turn off or Turn on, the pack's row on Dodd status shows the new state as soon as the switch answers, and a pack that is turned off says so on its own page instead of 'not found'.
- **Fixed:** Release readiness: ci-local skips the leak scan where there is no org denylist, doctor shows each pack's state and an unbuilt pack's commands, a fresh workspace's start.bat no longer trips migration 0004, and docs/setup.md warns that the launchers stop the dashboard on 38472.
- **Fixed:** Review follow-ups to the seed and stale-override fixes: the seed's record is no longer counted as a missed run or shown in the activity feed, it is written before the due time, and the stale-override note stays quiet when a held folder carries the id.
- **Fixed:** A job seeded on a first start no longer runs as a catch-up on the next start; the seed records the fire that had already passed as skipped.
- **Fixed:** `staging.mjs refresh` builds the new copy beside the old one and swaps it in when it is complete, so a failure no longer leaves a partial staging copy; it copes with database paths of 255+ characters, rewrites the prod workspace paths in task settings and project.yaml (and refuses to finish while any config file still names prod), and doctor probes the copy's own port.
- **Fixed:** A leftover "off" override for a pack you removed is a warning that names the key, not an invalid job config; docs/modules-and-packs.md gains a Remove a pack procedure.
- **Removed:** The exchange (messages between installs through a shared comm folder) is gone — the dodd:comm skill, the five exchange_* MCP tools, the dashboard message count, DODD_COMM_DIR and DODD_EXCHANGE_GH_USER.
- **Removed:** `dodd wt` is now the Worktrees pack's — the core's own copy (`services/wt`), the five `wt_*` MCP tools, the brief's worktree line and the Today "worktrees merged and safe to remove" row are gone; install the Worktrees pack 0.2.0 before this update.

### Upgrade notes

See [`changelog/0.50.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.50.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.41.1 (2026-12-04)

- **Fixed:** Redact comm-folder paths in release evidence — the release PR keeps the staging Doctor failure reason with the configured path replaced by a placeholder.

- **Fixed:** Wait for the dashboard build during an adapter upgrade — the Status page uses the configured module and starts the dashboard after its build completes.

- **Fixed:** Stop reminders respect logs from resumed sessions — a matching summary or handoff counts even when it predates the workspace's session state.

### Upgrade notes

See [`changelog/0.41.1.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.41.1.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.41.0 (2026-12-03)

- **Fixed:** Run the snapshot publisher through junctions and symlinks — the CLI now resolves the physical path before checking whether it was run directly.
- **Fixed:** Return the task version after linking a session — clients can protect the next edit with the returned timestamp.

- **Fixed:** Keep release PR finish commands portable — the PR shows a command that uses local account settings.

- **Added:** Preview all outgoing Content Commit history — dry runs list each commit's publication status alongside pending local changes.

- **Fixed:** Release checks use the current main reference — a stale tracking ref can no longer authorize an excluded tag, and upgrade bundles must contain main.

- **Added:** Filter proposals by source — distinguish structured ideas from older summary imports without changing the queue.

- **Changed:** Clarify pull request handoffs — check repository binding and connector access before publication.

- **Fixed:** Isolate release publication tests — the self-test no longer inherits a caller's denylist file.

- **Added:** Status-only MCP bridge diagnostics — check initialization and an explicitly selected tool without printing responses or credentials.

- **Changed:** Content Commit includes workspace content and profiles — scheduled runs select both trees and can publish checked in-scope commits already on local main.

### Upgrade notes

See [`changelog/0.41.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.41.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.40.1 (2026-12-03)

- **Fixed:** Restore release history and upgrade guidance — preserve the 0.39.0 changelog section and point the 0.40.0 section to its own upgrade notes.

- **Changed:** Project and reference profile layout — project information and repository configuration can share a folder, with workspace migrations for existing content.

- **Changed:** Retire Intel capture — existing research can be moved into the knowledge vault with links preserved.

- **Changed:** Dodd Improve agent settings — workspaces can choose the harness, model, reasoning effort and prompt.

- **Changed:** Optional workspace workflows ship in packs — briefing, notifications, exchange Inbound, worktree monitoring, auto-commit and the Windows widget are independently installable. Upstream watch ships with the GitHub pack.

- **Changed:** Jira, Slack, and Calendar are separately installable Inbound packs — existing cache paths, source IDs and workspace settings carry over.

- **Changed:** Optional dashboard providers can publish validated JSON table models; GitHub now owns its Inbound filters, columns, groups and cells while core retains shared interactions and safe rendering.

- **Changed:** GitHub installs as an independent pack — existing workspaces can register its built release while preserving settings, task links and archive state. Migration diagnostics explain how to install the pack if it is missing.

- **Added:** Shared `ops/scripts/dodd.mjs` action entry point — compatibility shims dispatch lifecycle, sync, hook, staging and worktree actions with explicit workspace/core resolution, read-only plans and a validated pack launch-adapter seam.
- **Changed:** Workspace launchers and update helpers use the shared action dispatcher while preserving existing lifecycle behavior and explicit pack adapter boundaries.

### Upgrade notes

See [`changelog/0.40.1.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.40.1.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.40.0 (2026-12-02)

- **Changed:** Project and reference profile layout — project information and repository configuration can share a folder, with workspace migrations for existing content.

- **Changed:** Retire Intel capture — existing research can be moved into the knowledge vault with links preserved.

- **Changed:** Dodd Improve agent settings — workspaces can choose the harness, model, reasoning effort and prompt.

- **Changed:** Optional workspace workflows ship in packs — briefing, notifications, exchange Inbound, worktree monitoring, auto-commit and the Windows widget are independently installable. Upstream watch ships with the GitHub pack.

- **Changed:** Jira, Slack, and Calendar are separately installable Inbound packs — existing cache paths, source IDs and workspace settings carry over.

- **Changed:** Optional dashboard providers can publish validated JSON table models; GitHub now owns its Inbound filters, columns, groups and cells while core retains shared interactions and safe rendering.

- **Changed:** GitHub installs as an independent pack — existing workspaces can register its built release while preserving settings, task links and archive state. Migration diagnostics explain how to install the pack if it is missing.

- **Added:** Shared `ops/scripts/dodd.mjs` action entry point — compatibility shims dispatch lifecycle, sync, hook, staging and worktree actions with explicit workspace/core resolution, read-only plans and a validated pack launch-adapter seam.
- **Changed:** Workspace launchers and update helpers use the shared action dispatcher while preserving existing lifecycle behavior and explicit pack adapter boundaries.

### Upgrade notes

See [`changelog/0.40.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.40.0.md) for the steps (Before, Automatic, After, Optional, Verify). Version 0.40.0 was prepared but not released; its changes ship in 0.40.1.

## 0.39.0 (2026-11-28)

- **Fixed:** Recover Windows worktree folders left behind by Git — preview and remove one deregistered folder when cleanup saved its repository and filesystem identity before removal.
- **Added:** Release phase timings — prepare and finish report elapsed time and outcomes for their gates, evidence and publication, including reuse, skips and failures.
- **Fixed:** Doctor distinguishes Claude plugin installation, statusline configuration and observed quotas — checks the effective Claude home and gives terminal telemetry guidance only where it applies.
- **Fixed:** Doctor and Antigravity sync use the provider home — honor explicit `--agy-home` and recognize `GEMINI_HOME` in isolated sessions.
- **Fixed:** Versioned Windows upgrades allow the esbuild service belonging to a leased legacy stdio MCP server to keep running — unrelated processes still block preflight.
- **Fixed:** Workspace acceptance guidance resolves the core project-context guide — generated instructions qualify its sibling-core location, native Codex workers verify their effective MCP home, and task/handoff templates retain optional observed and pending acceptance evidence.
- **Fixed:** Fresh release installs keep the Git checkout clean — workspace package executables carry their executable bits in the snapshot. The setup guide documents pnpm 9.15.0 on Node without Corepack and lists the default scheduled jobs.
- **Changed:** Dodd changes declare platform and harness support before implementation — core PRs cite the pre-work record and report configuration, observed evidence and pending checks at the final head.

### Upgrade notes

See [`changelog/0.39.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.39.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.38.0 (2026-11-28)

- **Changed:** Knowledge health moves into the monthly maintenance review — the standalone weekly report and the obsolete Claude inbound job are removed. A workspace migration clears their job overrides.
- **Added:** Ranked workspace Markdown search — the derived index powers bounded MCP search and read, accelerates scoped knowledge search, honors owner-private folders, and reports full rebuild time in doctor.
- **Changed:** Stage release preparation reuses completed push checks for the exact checkout — prepare runs the local suite when the stage push evidence is unavailable and always runs the denylist leak scan.
- **Changed:** Shared Markdown frontmatter handling — dashboard, tasks, lessons and scripts recognize a closing `---` on its own line and preserve unterminated blocks as body text.
- **Fixed:** JSON metadata edits preserve unrelated values — reviewing a report or verifying a lesson retains large integer IDs, legal JSON whitespace and original formatting; empty JSON headers remain readable.
- **Fixed:** Unicode separators inside JSON headers remain data — closing Markdown fences require LF/CRLF line boundaries.
- **Added:** Dashboard-managed authenticated external MCP bridge — An opt-in loopback listener forwards native MCP requests to a configured HTTPS endpoint with separate upstream authentication, preserves session and stream headers, and follows the dashboard lifecycle with bounded crash recovery.
- **Fixed:** Isolate MCP bridge credentials and reserve the built-in MCP port — Dashboard children and scheduled jobs receive no bridge credentials, and blank built-in port settings reserve the default port consistently.
- **Fixed:** Keep startup helpers free of MCP bridge credentials — Dependency installation and native binding repair run with filtered environments before the dashboard restores current and legacy bridge aliases for instrumentation.

### Upgrade notes

See [`changelog/0.38.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.38.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.37.0 (2026-11-24)

- **Added:** Top-level Roadmaps page, `@dodd/roadmaps` package, and `roadmap_*` MCP tools — `content/roadmaps/<slug>/` tracks multi-mission, multi-stream programs (`README.md`, `roadmap.yaml`, `streams/*.{yaml,json}`) joined live with Dodd tasks, agent presence, open decisions, and PR states, served at `/roadmaps` and `/roadmaps/[slug]` with SSE updates, an inline task drawer, `/library/health` checks, and `roadmap_list` / `roadmap_get` / `roadmap_step_update` / `roadmap_sync` MCP tools.

### Upgrade notes

See [`changelog/0.37.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.37.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.36.0 (2026-11-24)

- **Changed:** Shared Streamable HTTP Dodd MCP server replaces per-session stdio by default — one stateless loopback daemon (`http://127.0.0.1:38474/mcp`) supervised by the prod dashboard serves Claude Code, Codex, and Antigravity sessions with per-request actor isolation, async `wt_*` worker execution, in-process leak scanning, and seamless survival across upgrades (`claude-sync`, `codex-sync`, `agy-sync`, and `doctor` updated; `--stdio` kept as opt-in).

### Upgrade notes

See [`changelog/0.36.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.36.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.35.0 (2026-11-21)

- **Fixed:** Intake preserves reviews and reports skipped inputs — lesson and proposal collectors retain valid candidates while reporting invalid sources, preserve decisions across source reordering and revisions, serialize queue writes, refuse corrupt state, show similar-title hints instead of merging automatically, and retain stale issue hints during lookup failure.
- **Fixed:** PR drift asks about remaining acceptance work — Groups linked PR states and waiting context per task, preserves manual task decisions, supports seven-day snooze, detects later terminal state changes, and bounds lookups with visible partial failures.
- **Fixed:** Content commits recover failed pushes without publishing unrelated work — pending publication is recorded before pushing and retried on clean-tree runs; unpublished history must match the invocation's paths and ledger, and divergent remotes rebase only with a clean index/worktree.
- **Fixed:** Schedule changes no longer leave false late alerts — the scheduler refreshes saved next due times for already-handled periods at startup, registration and the periodic sweep, while keeping missed and failed fires eligible for recovery.
- **Added:** Modules and packs can register background services in `dodd.module.yaml` — `contributes.services` (`packages/job-config`, `ops/scripts/pack-services.mjs`) lets a pack declare `check`, `prepare`, and `start` commands; `ops/scripts/update.mjs` and `stop-running` prepare, start, track PIDs in `.dodd/services/<id>.json`, and cleanly stop/restart them alongside the dashboard (`docs/modules-and-packs.md`).
- **Fixed:** Health widget stays visible and logs errors instead of silently disappearing — `ops/widget/dodd-health.ps1` wraps timer and paint callbacks in `try/catch` (logging to `.dodd/widget/widget.log`), re-clamps its bounds to `Screen::AllScreens` on display/resume changes, and re-asserts `HWND_TOPMOST` without stealing focus.
- **Added:** Updater retries dashboard start 3 times and Dodd status adds Restart, Retry restart, and Clear message — `ops/scripts/update.mjs` retries `start.bat` / `start.sh` up to 3 times (stopping any half-started listener between attempts) before marking a restart failed, and `/status` adds a **Restart** button (restarts the dashboard via `start.bat` / `start.sh`) plus **Retry restart** and **Clear message** (`DELETE /api/install/update`) when a previous update failed or was blocked.
- **Changed:** Session logs use one session-id key, and older logs stop showing as untracked — every harness's session-start line now says `session_id: <id> with harness: <harness>`; tracking, the Stop reminder and the lesson intake still read `claude_session`, `codex_session` and `antigravity_session`, and tracking also reads `interaction-log.md`.
- **Fixed:** The session-log reminder is no longer silenced by another session's log — with parallel sessions, the Stop reminder now counts only a `summary.md` or `handoff.md` that records this session's id.
- **Added:** A session's summary.md can be its whole log (schema 3) — a `summary.md` with `schema: 3` and one YAML friction block is read by the lesson and proposal intakes, `lessons.mjs logs` and content health like an `interaction-log.md`; content health no longer flags sessions without `learnings.md` or `interaction-log.md`.
- **Added:** Session facts: what each session did, extracted without an LLM — `packages/lessons/src/facts.mjs` turns a transcript into tool, skill, agent, failure, denial, retry, compaction and lesson counts in `.dodd/sessions/<id>/facts.jsonl`; `lessons.mjs facts` adds them up for `dodd:improve`, and `lessons-intake` offers a failure seen in 3+ sessions as a lesson candidate (the hooks that write facts ship in later slices).
- **Added:** Sessions in worktrees, Codex and Antigravity can write their own log — the `session_log_write` MCP tool writes a session's summary, handoff or full log into the right session folder of the workspace (found from the session's existing folder, its task's linked mission or initiative, or its parent session), refuses text holding a credential, and puts a pre-compaction checkpoint in the session's local `.dodd/sessions/<id>/`.
- **Fixed:** Model advisor keeps working with a bad author alias, and the publish-release test no longer reads your workspace — a workspace alias that is not a valid regex is skipped instead of throwing (`doctor` names it under "model catalog"), `advisor.models` accepts `authorVendors` and a workspace override no longer drops the built-in ones, the exported `FAMILY_RANK` is removed and task sizing uses the workspace catalog, and `publish-release.selftest.mjs` runs with a clean env (it failed 41/42 with `DODD_HOME` set).
- **Changed:** Session logs are one short file by default — `dodd:session-summary` writes a single `summary.md` (schema 3, about 2.5 KB, with at most five friction signals) through `session_log_write`, and writes `learnings.md` and `interaction-log.md` only when the user asks for a full log; the skill shrinks from 28 KB to 7 KB.
- **Added:** Long Claude Code sessions keep their decisions through a compaction — before each compaction the Dodd hooks steer the summary to keep decisions, changes, open items and ids, save a local checkpoint (`.dodd/sessions/<id>/checkpoint.md`, redacted, never committed) and record the session facts; the session-summary skill reads the checkpoint when logging the session.
- **Added:** Antigravity sessions record their facts and a periodic checkpoint — after model calls (at most every 10 minutes) and at Stop, the Dodd hooks save what the session did and the files and ids it touched to the session's local `.dodd/sessions/<id>/`, since Antigravity has no compaction event; run `agy-sync` to install the new hook.
- **Added:** Codex sessions record their facts and a checkpoint at compaction — `codex-sync` now installs Dodd's PreCompact, PostCompact and Stop hooks into Codex's `hooks.json` (keeping your own), which save what the session did and a local checkpoint to `.dodd/sessions/<id>/`; trust them once in Codex with `/hooks`.

### Upgrade notes

See [`changelog/0.35.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.35.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.34.1 (2026-11-19)

- **Changed:** Gate macOS CI behind `MACOS_CI` — `.github/workflows/ci.yml` skips the hosted `macos-latest` job unless repository variable `MACOS_CI` is set to `1`.

### Upgrade notes

None.

## 0.34.0 (2026-11-19)

- **Changed:** CI spends far fewer hosted minutes — the macOS job runs only for the release PR, pushes to main and manual runs; docs-only PRs skip the full checks; a newer push cancels a PR's older run (never a push to stage or main); the Linux jobs read their runner from the `LINUX_RUNNER` repository variable and fall back to ubuntu-latest, so a self-hosted runner is a variable change. See docs/maintenance.md, "CI cost and the runner".
- **Fixed:** Doctor on a staging copy checks the staging dashboard, not prod's — `doctor.mjs` probes the staging port (`STAGING_PORT`, 38473) for a staging workspace and skips with a line naming that port when nothing answers there, instead of reporting a false `FAIL running` against the prod dashboard on 38472 (seen in the release PR evidence). Prod and dev behavior is unchanged.
- **Fixed:** Dashboard hardening: Markdown-only render routes, a restricted path picker and a Content-Security-Policy — `/api/items/render` and `/api/reports/render` refuse non-`.md` files and links that leave the roots; `POST /api/fs` lists only the workspace, org folder, core and repos beside it (S-24; `DODD_FS_ROOTS` adds more); pages carry a nonce-based CSP in report-only mode by default (`DODD_CSP`, `DODD_CSP_EXTRA`); `doctor` warns about non-YAML/JSON frontmatter; `DODD_TRUSTED_HOSTS` is documented in detail.
- **Added:** Model advice works in Claude Code and Antigravity and knows your quota — `model-advisor.mjs` now runs in both Claude Code (`UserPromptSubmit`) and Antigravity (`PreInvocation` via `agy-hook.mjs`), reads active models and 5-hour/7-day usage limits via `quotas.mjs` and a cross-platform `statusline.mjs` writer (`claude-sync.mjs`), loads model tiers and targets from a data file (`models.json`, overridable in `dodd.config.yaml` `advisor.models`), enriches classification with Dodd task (`T-xxxx`), path risk (`T0`/`T4`) and review-author context, fixes `S-23` and `T-0114`, and stays silent on unknown models with a `doctor` warning.

### Upgrade notes

See [`changelog/0.34.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.34.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.33.0 (2026-11-19)

- **Added:** Dodd runs on macOS — the dashboard launchers `start.sh` and `open.sh` (core and workspace template) and `stop-running.mjs` (stops the running dashboard through `lsof`) are the macOS and Linux twins of `start.bat`, `open.bat` and `stop-running.ps1`; Update now stops and restarts the dashboard on a Mac too, `doctor.mjs` looks for `start.sh` there, and CI runs the install, typecheck and the main self-tests on a macOS runner (`docs/setup.md`, "Prerequisites" and step 5). `*.sh` files are kept with LF line endings.

### Upgrade notes

See [`changelog/0.33.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.33.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.32.0 (2026-11-18)

- **Added:** Publish each core release to a history-free release repo — `ops/scripts/publish-release.mjs <version>` exports the tree of a release tag (without `.github/workflows`), leak-scans it with the denylist, and pushes it as one commit with a neutral author on top of the previous snapshot, plus an annotated tag, to the repos in the new `release.publishRepos` workspace config key (or `--repo`, or `DODD_RELEASE_PUBLISH_REPOS`). `release.mjs --finish` runs it after the tag when the key is set, and reports a failure at the end without undoing the tag (`--no-publish` skips it). Readers cloning the release repo get the release check, Update now and `upgrade.mjs` unchanged (`docs/shipping.md`, "Publishing to a release repo"; `docs/setup.md`, "Install from a release repo"). An older core rejects the new config key.

### Upgrade notes

See [`changelog/0.32.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.32.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.31.0 (2026-11-18)

- **Fixed:** A wrong-typed job setting can no longer break the config and switch jobs back on — `POST /api/jobs/<name>/enabled` wrote any `enabled` value it was given (for example the string `"false"`) into `dodd.config.yaml`; the next strict read failed, which un-paused the scheduler, switched jobs the owner had disabled back on and turned Claude jobs off. The route now answers 400 unless `enabled` is `true`, `false` or `null`, and `editWorkspaceConfig` (every config writer: cron, note, pause, enabled) validates the edited document against `WorkspaceConfigSchema` before writing and leaves the file untouched on a failure. First self-test for `@dodd/job-config` (`pnpm --filter @dodd/job-config selftest`, in CI).
- **Fixed:** A version tag pushed to the repository is no longer installed as a release unless it is on main — any `vX.Y.Z` tag counted as a release, so a tag on a side branch plus one click on Update now ran unreviewed code on the owner's machine (S-15). `lib/releases.mjs` now offers a tag only when its commit is reachable from origin's main, and `upgrade.mjs`, the release check, the status page and doctor all read it from there; a rejected tag is listed as ignored with the reason. The git guard also denies pushing a `v<X.Y.Z>` tag to Dodd-Zone/dodd by hand (only `release.mjs --finish` does), and the release bundle carries main for `upgrade.mjs --from`.
- **Added:** Profiles available to every project, and primary sources per project — a `project-context.yaml` source can be marked `availability: global` (with an optional `kind` and `exceptProjects`), so a durable profile such as equipment or a person's preferences is reachable from every registered project without listing each one in `sharedWith`. Available is not loaded: `project_get` lists such profiles as `availableProfiles` (metadata only), search and read reach them, and the overview leaves them out unless the project names them in its new `primary` list, which the overview loads first. Proposals on a global source report every project they reach. Registries without the new keys answer exactly as before; an older core rejects them (`docs/project-context.md`, "Profiles").
- **Fixed:** Moving a mission or editing an investigation can no longer run code from the item's body — the frontmatter write path (`stringifyFrontmatter`) re-parsed the body with gray-matter's default engines, so a body whose first line is `---js` or `---javascript` was evaluated when the file was saved, which left the earlier parse fix open on the write side. The body is now written without being parsed (same output bytes); `frontmatter-safety.selftest.ts` covers `---js`, `---javascript`, CRLF, no closing fence and a byte order mark for both read and write.
- **Fixed:** Entity-encoded `javascript:` links no longer pass the markdown sanitiser — `[x](javascript&colon;alert(1))`, `&#58;`, `&#x3a;`, entity or literal tabs and newlines inside the scheme were accepted as relative paths and written into `href`/`src` with `&` unescaped, so one click ran script in the dashboard's origin. `lib/marked-safe.ts` now decodes entities (named, decimal, hex, with or without `;`) and strips whitespace, control and invisible characters before testing the scheme, and escapes `&` in every link and image address; `render-safety.selftest.ts` covers 18 hostile forms, reference-style links and images.
- **Fixed:** The dashboard checks the Host header on every request, not only writes — `middleware.ts` skipped GET/HEAD/OPTIONS and covered only `/api`, so a DNS-rebinding page could read session transcripts, tasks, job logs and any file under `content/`. The check now runs for every method on every path except `/_next/static`, `/_next/image` and the favicon (loopback names, `DODD_TRUSTED_HOSTS`; a remote-access pack's gateway already forwards `127.0.0.1:<port>`). New `middleware.selftest.ts`.
- **Fixed:** A markdown file can no longer run code in the dashboard — frontmatter was parsed with gray-matter's default engines, so a file whose first line is `---js` or `---javascript` was passed to `eval` by the dashboard (item scan, render routes, link index, investigations, mission moves) and by `migrate-investigation-triage.mjs`. All ten files that called gray-matter now go through `apps/control-plane/lib/frontmatter.mjs`, which accepts only YAML and JSON frontmatter (a file declaring any other language, `js`, `javascript`, `coffee`, `cson`, `toml`, is refused with `UnsafeFrontmatterError`, the same way malformed YAML already is) and replaces gray-matter's code engines with ones that throw. New `frontmatter-safety.selftest.ts` proves a `---js` payload runs nothing (it checks a file and a global the payload would set) and that YAML and JSON frontmatter parse like gray-matter's defaults; it also fails if another file loads gray-matter directly.
- **Fixed:** Release PRs, release notes and PRs opened by wt land no longer carry local paths or the machine's name — the release PR's evidence quoted doctor and the prod upgrade plan verbatim, with absolute paths under the user's home folder, and every release PR since 0.22.0 had them; `wt land` wrote the worktree's absolute path into each body. Both now turn local paths into placeholders (`<org>`, `<checkout>`, `<worktree>`, `<home>`, `<host>`) through one shared redactor, `release.mjs` refuses to post a PR body, release notes or tag text the leak scan's text rules flag, a new `pr-text` CI workflow leak-scans every PR's title and body, the leak scan's text mode flags any absolute path (relative and placeholder-led ones such as `<workspace>/.dodd/x` pass) and this machine's home folder, account name in a path and host name, its user-path rule catches git-bash, 8.3 and leading `/home/` forms and no longer prints the name, and the git guard asks before a `gh` PR, issue, release or API call or a commit message to Dodd-Zone/dodd carries any of these.
- **Added:** Token use per session, and a MEMORY.md budget — `ops/scripts/session-usage.mjs` reads Claude Code's transcripts and reports calls, cache reads and writes, output and a weighted total per session, plus what Stop-hook continuations cost; `doctor.mjs` warns when the workspace's `MEMORY.md` grows past 6,000 chars (`DODD_MEMORY_BUDGET`), since it loads into every session and subagent. The Stop self-check now logs whether its follow-up corrected a claim (`stop:self-check:corrected` or `:confirmed` in `lessons.mjs stats`). No upgrade steps.
- **Fixed:** Plain tool lessons fired on prose — a tool lesson's `input` regex matched anywhere in the command, so `git commit -m "... push ..."` or an echoed string fired git lessons. Plain lessons now match the command without heredoc bodies and without the quoted text of `-m`, `--message`, `--body`, `--title`, `--notes`, `echo` and `printf`; guards still see the full command. No upgrade steps.
- **Fixed:** More scripts run through the core junction exited silently — `upstream-watch.mjs`, the remote-heads watch, `verify-hook.mjs` and `model-advisor.mjs` compared `process.argv[1]` with the module's real path, so run through `<org>/dodd-core` (a junction into `versions/`) they did nothing and exited 0. They now compare real paths (`packages/core-lib/src/is-main.mjs`); 0.30.1 already fixed `codex-sync.mjs`, `agy-sync.mjs` and `agy-hook.mjs`. No upgrade steps.
- **Changed:** Shorter skill descriptions — seven dodd skill descriptions (handoff, session-summary, maintain, triage, meeting-ingest, gha-quoting-audit, branch-protection-audit) lose their paths and explanations and keep their trigger phrases; the plugin's skill listing goes from about 10.1K to 7.0K chars in every session. No upgrade steps.

### Upgrade notes

See [`changelog/0.31.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.31.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.30.1 (2026-11-16)

- **Fixed:** Windows junction path resolution in `agy-hook.mjs`, `codex-sync.mjs` and `agy-sync.mjs` — resolves `fs.realpathSync.native` in the CLI entry guards so scripts invoked through the `dodd-core` junction execute `main()`, and uses `installPath()` so both sync tools write the stable `dodd-core` junction path into `hooks.json`, `config.toml` and `AGENTS.md`.

### Upgrade notes

See [`changelog/0.30.1.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.30.1.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.30.0 (2026-11-15)

- **Fixed:** Windows post-copy scanner race in `versions.selftest.mjs` — retries `removeVersionDir` while Windows Defender releases the directory handle on a newly copied executable before checking the loaded-exe refusal.
- **Added:** First-class Google Antigravity support (`agy-sync`, hook adapter and Sessions tab) — `ops/scripts/agy-sync.mjs` installs the native `dodd` plugin under `~/.gemini/config/plugins/dodd/` (Dodd MCP server with `DODD_HARNESS=antigravity`, `hooks.json` wired to `plugins/dodd/hooks/agy-hook.mjs`, all core and pack skills, the `dodd-admin` subagent, and the path-scoped `content.md` rule) and syncs `<workspace>/AGENTS.md` within Antigravity's 24 KB rule cap; `agy-hook.mjs` adapts `SessionStart`, `PreInvocation`, `PreToolUse` and `Stop` to Dodd's lessons, presence, notices, git-guard, verify-on-stop and session-log reminder; `apps/control-plane/scripts/agy-sessions.cjs` adds an Antigravity tab (`/sessions/antigravity`) to the Sessions page; `doctor.mjs` checks the Antigravity setup. Optional: run `node <core>/ops/scripts/agy-sync.mjs --ws <workspace>` to enable.

### Upgrade notes

See [`changelog/0.30.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.30.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.29.0 (2026-11-12)

- **Changed:** Inbound GitHub lists only reviews requested from you, and shows each pull request's state — "Awaiting my review" searched `review-requested:@me`, which also matches teams you belong to, so Today said "42 pull requests awaiting review" when 4 were addressed to you. It now searches `user-review-requested:@me` (the "Requested from me" filter and column are gone), and every PR row, yours or one you review, shows CI, draft, review decision, unresolved review threads and comment count, with a "Needs work" filter. No upgrade steps.
- **Changed:** Today shows what to work on now, next and later — the page ranked only the Needs-you items and showed none of your tasks, so a 13-day-late p1 task was nowhere on it. It now opens with a week strip (overdue and today pinned, the following days scrolling), the task to start with and the Claude sessions running on tasks, then Overdue, In progress and Can work on, ordered deadline first and plan second (a deadline within 7 days outranks a plan). Rows start, reschedule, finish or answer the question waiting on a task in place, and open the task in a dialog. A side panel replaces the always-open inspector: Needs you (questions, reviews, investigations, broken jobs; no task reminders), Agents and Dodd (a release ready, worktree cleanup, the learning loop, FYI). Due-date and priority badges are shared with Tasks, the task view and Missions. No upgrade steps.
- **Fixed:** On a narrow window the pack links sit in the top bar's row — under 760px the rail becomes a bar across the top, but a pack's group (its name, About, its pages) stayed a column, so the bar grew to 116px. The group now lays out in the bar's row. No upgrade steps.
- **Fixed:** An upgrade on a versions-layout install records the release it installed — its receipt read the "after" state in the release folder the upgrade started from, so Dodd status showed "CLI upgrade: completed" with the old version, and a later successful upgrade could not hide an earlier failed update because the receipt never matched the installed code. It now reads each moved repo in its new release folder, from the moment its junction moves. The receipt is written by the core being replaced, so this shows from the first upgrade after the one that installs it.

### Upgrade notes

See [`changelog/0.29.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.29.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.28.0 (2026-11-12)

- **Fixed:** A content move that fails part-way puts files back with their exact times on Windows — the rollback copied each file back from its backup (which keeps the exact mtime there) and then set the time again with `utimes`, which moved it by up to a microsecond; the lesson and proposal intakes compare mtimes exactly, so they would read a rolled-back log again. It now leaves the time the copy restored and calls `utimes` only where the copy did not keep it. This also ends a `move-content.selftest.mjs` check failing about one run in 400 on Windows, which could stop `release.mjs --prepare`.
- **Fixed:** The versions-layout self-test no longer fails on a busy Windows machine — its folder-removal check waited a fixed 400 ms after stopping the process that held the folder, which the full CI sequence outlasted; it now waits for the process to exit and retries for up to 10 s, and a failure names what still holds the folder.
- **Fixed:** The Today inspector's recent-runs strip no longer overflows the panel — a long failure streak's "N failed in a row" label now wraps under the run bars instead of overlapping them.
- **Fixed:** Staging finds the dev pack clones on a versions-layout install — `staging.mjs` named a pack by the release folder git reports behind its junction, so `status` listed `versions\dodd-acme@0.8.0` as "not cloned" under `dev\versions\` and `setup` would have cloned the pack there; it now names each pack by its junction (`packages\<pack>`, dev clone `dev\packages\<pack>`), and runs from the prod core too, which stopped with "cannot find the org folder".
- **Fixed:** The release PR's prod upgrade plan no longer fails on a versions-layout install — a prod core behind the versions junction is a release folder detached at its tag, which is its normal state, so `release.mjs --prepare` now accepts a detached HEAD there when it sits exactly on `v<its package.json version>`. Uncommitted changes and a HEAD the release does not contain still block it, and a single checkout must still be on `main`.
- **Fixed:** The health widget and Dodd status no longer report problems that are not there — the widget showed "Last update failed" for 24 hours even after a later up-to-date CLI upgrade had verified the installed code (Dodd status already treated that failure as history), and on a versions-layout install Dodd status warned about a detached HEAD, a missing `origin/main` and a pack release check that "did not cover" the pack, all normal for a release folder. The widget now asks the new read-only `ops/scripts/update-status.mjs`, which applies the same rule as Dodd status, and the status page checks a release folder for what matters there: detached exactly at its tag and no local edits.
- **Added:** Dodd status shows what is merged on stage and waiting for a release — a "Waiting for a release" tile lists, for the core and each pack, the PRs on the release branch (`stage`, else the default branch) since the newest release tag, a release prepared but not finished, or nothing waiting; each row opens to the PR titles, the branch tip and the GitHub compare page. The `release-check` job now also fetches that branch into a private ref (`refs/dodd/release-check/<branch>`) and records it in `release-check.json`; informational only, no badge or Needs you row.

### Upgrade notes

See [`changelog/0.28.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.28.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.27.0 (2026-11-11)

- **Added:** Done status, sources and suggestions on the Lessons and Proposals pages — a proposal can be marked done (also after its issue or task), every candidate, idea and lesson shows where it came from with copy-path and show-in-Explorer buttons, ideas carry an optional `detail`, and `dodd:improve` leaves a suggested action with a reason on each queued item (`lessons.mjs suggest`, `proposals.mjs suggest`, Apply / Use the suggested draft on the pages); it also checks project knowledge and the shared sources and drafts corrections as knowledge updates.
- **Added:** The monthly maintenance review — a free `maintenance-review` job (module `dodd-improve`, the 1st of each month, on) and `lessons.mjs review` report dead and broad lesson triggers, covered and duplicate candidates, proposals whose task or issue is finished, project knowledge gaps, stale phrases and dead paths, and cleanup candidates. The new `dodd:maintain` skill audits what it flags, leaves suggestions and applies changes only with your yes; `lessons.mjs validate` warns on triggers that can never fire; dodd plugin 0.15.0.

### Upgrade notes

See [`changelog/0.27.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.27.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.26.2 (2026-11-10)

- **Fixed:** The leak scan finds the org denylist under the versions layout — it looked in `versions/packages/` and skipped the pack's junction in `packages/`, so a work install's doctor failed "comm folder leak scan" and the comm folder refused to send without `LEAK_SCAN_DENYLIST_FILE`.
- **Fixed:** A failed update says why — the Updates card showed the last line of output (a Node DeprecationWarning) instead of the cause; `upgrade.mjs` now ends with an `Upgrade problem:` line that names the failed doctor rows, and the updater shows that.

### Upgrade notes

See [`changelog/0.26.2.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.26.2.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.26.1 (2026-11-10)

- **Changed:** Messages between installs go only through the comm folder — `exchange_send` and `exchange_reply` refuse without a comm folder instead of opening a GitHub issue; old GitHub-issue messages can still be read and closed; `accept_findings` is gone; dodd plugin 0.13.3 (`dodd:comm` 1.1.0).
- **Fixed:** The Dodd band no longer floods the dashboard — each open session asked for the whole day's session list every minute; it now asks for its own row (`/api/sessions?id=`, a filter on the shared cached list) every 5 minutes and never runs two intervals in one session. dodd plugin 0.13.3.

### Upgrade notes

See [`changelog/0.26.1.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.26.1.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.26.0 (2026-11-10)

- **Added:** Upgrade steps per release — every release has `changelog/<version>.md` with what another install must do (Before, Automatic, After, Optional, Verify, or `None.`); `release.mjs --prepare` refuses without them, `upgrade.mjs` prints them for the core and every pack, and 0.23.0 to 0.25.0 are backfilled.
- **Changed:** Shorter CHANGELOG — the sections 0.18.0 to 0.25.0 keep one tagged line per change with its PR; the full entries moved, unchanged, to `changelog/<version>.md`.
- **Changed:** dodd plugin 0.13.1 — the `dodd:ship` skill has the release step "Write the upgrade notes for other installs", the new `dodd:comm` skill and model advice that asks first.
- **Added:** Updates without closing sessions (the versions layout) — each core and pack release goes into its own folder behind a junction at today's path; an update installs beside the running release, smoke-tests it, then moves the junctions, so only the dashboard restarts and open Claude sessions keep their release until restarted. `versions.mjs` adopts it (with `undo`), rolls back and cleans up; doctor shows it (docs/shipping.md, "Updating without closing sessions").
- **Added:** Messages between your installs through a shared comm folder — a synced Google Drive folder (`modules.exchange.config.dir`) replaces GitHub issues as the exchange; every write is leak-scanned and a finding refuses it on every install, and a work install also refuses without its org denylist.
- **Added:** Dashboard line for messages waiting from other installs — the status strip shows `N unread messages (M open)` for this install's own `to-<instance.name>/` folder, with the senders on hover and `messages ?` when the folder is unreachable.
- **Added:** `dodd:comm` skill — checks and posts messages through the comm folder under hard rules (Dodd core topics only) and walks a PC through setup.
- **Changed:** The GitHub-issue exchange is the fallback — used only while no comm folder is set, and removed two minor versions after this release.
- **Changed:** Model advice asks before it works — on a clear model or effort mismatch the agent first asks "Continue as is" or "Switch first", names the picker choice and the commands to paste, and on "Switch first" waits for a short "go" and resumes the same request (plugin 0.13.1).

### Upgrade notes

See [`changelog/0.26.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.26.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.25.0 (2026-11-09)

- **Added:** Dodd status update details and System > Jobs grouping by source and group — version dots show health with the reason, Updates rows open in place, and System > Jobs groups jobs by source, then `display.group` or module.
- **Added:** MCP notice_send — an agent sends a one-line note to a session, a repo or every session, shown once at the recipient's next prompt or push.
- **Added:** wt create and wt land update the presence feed — the session's worktree, branch and landed PRs appear in its presence record.
- **Added:** Doctor checks the presence hook — a `presence` row says whether any session wrote presence in the last day.

### Upgrade notes

See [`changelog/0.25.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.25.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.24.0 (2026-11-09)

Summary: Agents coordinate and verify more: who is working now, notices between sessions, a release guard, deeper verify and shorter always-loaded instructions.

Highlights:
- **Presence and notices:** sessions see who else works on the same repo, and get told when `stage` moves or a release holds merges.
- **Release guard:** `--prepare` refuses while another version's release PR is open, and a local lock gives one release at a time.
- **Deeper verify:** `ci-local.mjs` runs exactly what CI runs, and `wt land` asks for full-verify evidence on T3/T4 changes.
- **Shorter instructions:** the always-loaded core instructions are about half the size; content rules load only under `content/`.

- **Changed:** Slimmer always-loaded instructions — `CLAUDE.core.md` keeps what every session needs and points to the docs for the rest.
- **Added:** Content rules load only under content/ — the new workspace file `.claude/rules/content.md`, written by migration `0008-content-rules`.
- **Changed:** worktree-health uses the stale-PR rule — an open PR needs attention only after 7 days without activity.
- **Added:** Codex setup and check — `codex-sync` writes the Dodd MCP server into Codex's config and generates `AGENTS.md`.
- **Changed:** Guard lessons gate file edits — guard lessons now ask or deny on Edit, Write and MultiEdit too.
- **Added:** Run exactly what CI runs — `ops/scripts/ci-local.mjs` runs the CI commands and the leak scan in a checkout.
- **Added:** Deep verify in dodd wt — `wt land` asks for full (or deep) verify evidence on T3 and T4 changes.
- **Added:** Short GitHub release pages — `release.mjs --finish` builds the notes as a summary, one-liners with their PRs, upgrade notes and the PR list.
- **Changed:** Shipping instructions say to merge PRs with a merge commit, not squash — `docs/shipping.md` and the `dodd:ship` skill match the repo settings.
- **Fixed:** Release guard — `release.mjs --prepare` refuses while another version's release PR is open, and a local lock allows one release at a time.
- **Added:** Notices between sessions — sessions are told when `stage` moves or a release holds merges (plugin 0.12.0).
- **Added:** Presence feed — sessions see who else works on the same repo now, with MCP `presence_list` and `presence_set` (plugin 0.12.0).

### Upgrade notes

See [`changelog/0.24.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.24.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.23.0 (2026-11-08)

- **Changed:** Brief: the worktree sections become one line — `dodd_brief` ends with one `Worktrees:` line before its footer.
- **Changed:** Stale-PR attention — an open PR needs attention only after `STALE_PR_DAYS` (7) days without activity.
- **Fixed:** Proposals page runs as the configured gh account — without its token it fails with an error naming the account instead of posting as another.
- **Added:** Model and effort advisor — a hook suggests a better-fitting model or effort and never switches; off with `DODD_MODEL_ADVICE=0` (plugin 0.11.0).

### Upgrade notes

See [`changelog/0.23.0.md`](https://github.com/Dodd-Zone/dodd/blob/v0.60.0/changelog/0.23.0.md) for the steps (Before, Automatic, After, Optional, Verify).

## 0.22.0 (2026-11-08)

- **Fixed:** Update now no longer blocks on the health widget — the upgrade stops it and the dashboard starts the new copy.
- **Changed:** Releases go through stage — every change is a PR into `stage`, and `release.mjs --prepare` / `--finish` release through a reviewed `stage` -> `main` PR.
- **Changed:** CI gates release PRs — `release-pr.yml` fails every PR into `main` that is not `stage` titled `Release x.y.z`, and CI runs on pushes to `stage`.
- **Changed:** Git guard denies pushes to main — a `git push` that would update the core repo's `main` is denied from any checkout.
- **Changed:** wt lands into stage — a profile with `baseRef: origin/stage` creates from and lands into `stage`, now with a self-test.
- **Changed:** Docs for the stage flow — `docs/shipping.md`, `docs/worktrees.md`, `CLAUDE.core.md` and the `dodd:ship` skill describe it (plugin 0.10.0).

### Upgrade notes

- Workspaces with a dodd-core profile set `baseRef: origin/stage` for that repo in `profiles/*.yaml`, so `wt create` branches from `stage` and `wt land` targets it. A profile `verify` command that runs `changelog-check.mjs --base origin/main` changes to `--base origin/stage`.

## 0.21.0 (2026-11-08)

- **Fixed:** The health widget starts on Windows — the dashboard's launch of the widget now actually runs it.
- **Fixed:** Leak scan finds the denylist from a worktree — run in a `.wt` worktree it loads the org denylist beside the main checkout.
- **Added:** wt create says how to add the worktree to the session — it prints the way to do it for each harness.
- **Added:** release.mjs makes the GitHub release — after pushing the tag it creates or edits the release, marked Latest.
- **Added:** release.mjs --gh-user — every gh call of the release runs as the named account, which must have a token.

## 0.20.0 (2026-11-08)

- **Added:** worktree-health job — a weekly report of the removable worktrees and those that need attention (off by default).
- **Changed:** Staging serves a worktree of the dev clone — `staging.mjs` works from `.wt` worktrees, so parallel agents never switch the dev clone.
- **Added:** The exchange can be pinned to one GitHub account — `modules.exchange.config.ghUser`, or `DODD_EXCHANGE_GH_USER`.
- **Added:** MCP tools for dodd wt — `wt_list`, `wt_status`, `wt_create` and `wt_cleanup`.
- **Added:** Per-repo gh account and PR assignee in wt profiles — `ghUser` and `prAssignee` in `profiles/*.yaml`.
- **Added:** Review routing — `wt review-tier` picks a review tier T0-T4 for a worktree's change.
- **Added:** wt verify — runs a worktree's profile verify commands and records the evidence.
- **Added:** Verify on Stop — a plugin Stop hook runs `wt verify --quick` on a changed worktree and blocks the stop on a failure (plugin 0.8.0).

## 0.19.0 (2026-11-07)

- **Added:** Dash mode widget — an always-on-top Windows widget with Dodd's health (`ops/widget/`).
- **Added:** The Dodd band — a row above the Claude prompt showing whether the session is documented, with summary, handoff and status buttons (plugin 0.7.0).
- **Changed:** Doctor warns about the old dash-mode plugin — when `dodd-dash-mode@dodd-mods` is still enabled beside the core band.
- **Changed:** Self-tests for the widget and its launch — `ops/widget/selftest.mjs` and `widget-launch.selftest.ts`.

### Upgrade notes

- On Windows the first dashboard start after upgrading starts the widget. To keep it off, set `DODD_WIDGET=0` where the dashboard is launched (shell or `start.bat`).
- Set `DASHBOARD_PUBLIC_URL` once in the workspace `.env` if you open the dashboard on a local name or a public domain (for example `http://dash.dodd`): the widget's links use it. Without it they use `DODD_URL`, the workspace `open.bat`, then `http://127.0.0.1:38472`.
- If you tried the standalone dash mode plugin, uninstall it or you get two bands: `claude plugin uninstall dodd-dash-mode@dodd-mods`, then `claude plugin marketplace remove dodd-mods`. `doctor.mjs` warns about it. Reload plugins (`/reload-plugins`) after the `dodd` plugin updates.
- No workspace migration: nothing in a workspace has to change.

## 0.18.0 (2026-11-07)

- **Changed:** One rule for core and pack changes — a worktree of the dev clone on `feat/` or `fix/`, never the prod checkouts (`dodd:ship` 1.2.0).
- **Fixed:** The session-readers self-test no longer expires — its `--since` window no longer depends on the fixture's age.
- **Fixed:** Marking a report reviewed edits only two lines — the dashboard changes only `reviewed` and `reviewed_at` in the frontmatter.
- **Added:** dodd wt — per-project repo profiles and one worktree tool for every harness (`node ops/scripts/wt.mjs`).
- **Added:** Git guard — a plugin hook denies mutating git commands in protected checkouts and base clones.
- **Added:** commit-content.mjs — commits named workspace paths only, with a secret scan and `Task:` / `Session:` trailers.
- **Added:** Code-work fields on tasks — `repo`, `branch`, `worktree`, `pr` and `worker`.
- **Added:** task-pr-drift job — asks whether to mark a task done when its PR is merged or closed (off by default).
- **Changed:** The task panel opens in read mode — notes render and links open, with an Edit button.

## 0.17.1 (2026-11-04)

- `DODD_TRUSTED_HOSTS` (comma-separated hostnames) lets the dashboard accept API writes on a local name such as `dash.dodd`, which a hosts-file entry points at this machine. The Host and Origin checks stay on, unlike `DODD_ALLOW_REMOTE_WRITES=1`. Unset, nothing changes.

## 0.17.0 (2026-10-31)

- Align standalone pack shipping with versioned releases and add delivery contracts plus actual-workflow acceptance evidence to shipping/session templates.
- Add optional friction-coverage declarations to session logs, with warnings for incomplete reconciliation or known omitted events while retaining legacy compatibility.
- Reconcile independent CLI upgrade receipts with dashboard update history while preserving outer updater ownership and restart failures.
- Check present Codex and Claude instruction entry points recursively, including missing bridges and cycles, without executing instruction content.

## 0.16.0 (2026-10-31)

- Sessions has a tab per agent harness that has sessions on the machine: Claude Code (`/sessions`, as before) and Codex (`/sessions/codex`, from `~/.codex/sessions`, or `CODEX_HOME`). Each tab has its own list, search, filters and detail; the Codex tab splits your sessions from the tasks Claude Code handed over, and copies `codex resume <id>`. Codex sessions are not linked to tasks yet, so they stay out of Untracked and Needs you. The readers only read; `apps/control-plane/scripts/session-readers.selftest.mjs` covers both.

## 0.15.0 (2026-10-31)

- `DODD_GH_ACCOUNTS` (`owner=account` pairs) routes Dodd's own `gh` calls per target owner on a machine signed in to `gh` with several accounts: a call whose `--repo`, `-R` or `repos/<owner>/` names a mapped owner runs with that account's token (`gh auth token --user`), every other call as the active account. Covers the exchange tools and job, proposal issues, the CI check in `release.mjs`, `doctor.mjs` and `upstream-watch`. Unset, nothing changes.
- The core's GitHub repo is read from an ssh host-alias remote too (`git@<alias>:owner/name.git`, what a `url.<x>.insteadOf` rewrite makes `git remote get-url` return). Before, `release.mjs` stopped with "origin is not a GitHub repo" and the exchange and proposals found no repo.

## 0.14.2 (2026-10-31)

- Render the dashboard shell for each request so client-rendered pages use the running workspace's staging state, navigation, packs and counts instead of retaining values from the production build.

## 0.14.1 (2026-10-31)

- Migration `0007-content-line-endings` no longer touches `evidence/` folders (data kept as received) or a folder holding a checksum file (`SHA256SUMS`, `*.sha256`, ...; the shared rule in `ops/scripts/lib/managed.mjs`, which `move-content.mjs` uses too). 0.13.0 and 0.14.0 converted them, which broke an imported bundle's SHA256SUMS on one install.

### Upgrade notes

- If 0007 already ran on your workspace and a bundle under `evidence/` no longer verifies (`sha256sum -c SHA256SUMS.txt`), copy its files back from `.dodd/migrations/backups/<time>/0007-content-line-endings/` after upgrading. Before 0.14.1, a later `migrate` would convert them again.

## 0.14.0 (2026-10-31)

- `update.mjs` and `upgrade.mjs` take `--stop-mcp`: when the only processes holding the checkouts are Dodd MCP servers (open Claude sessions, idle or not), they stop them instead of refusing. Update now on Dodd status offers it as an explicit choice; the sessions keep running without the Dodd tools until restarted. The preflight names Dodd MCP servers as such (`mcpServers`, `mcpOnly`).
- `staging.mjs refresh` no longer loses what exists only on staging: the files listed in the copy's `staging-keep.txt` come back, and other staging-only top-level files are saved to `.staging-dropped/`.
- Folders another tool checksums (one holding `.operating-brain/`) are one shared rule, `ops/scripts/lib/managed.mjs`: migration 0007 and the link rewriting of `move-content.mjs` both leave them alone, wherever they are in `content/`.

## 0.13.0 (2026-10-31)

- Knowledge updates work on shared sources: any project a source is shared with can propose and apply a change. The proposal lists every project it reaches, the review page says so before apply, and a duplicate-path entry that does not grant the project still blocks it.
- Discovery also finds session summaries tagged with their own `project:`, including `content/meta/sessions/` where no README is tagged; a summary's own tag wins over its folder's. Discovered sources, session summaries included, stay correctable through knowledge updates.
- Project knowledge search takes `wholeWord` (MCP), `word=1` (HTTP) and a **W** switch on the Project context page: "dst" then finds "DST" but not "midst". Off by default.
- Migration `0007-content-line-endings`: the workspace `.gitattributes` keeps text LF (`.bat`/`.cmd` CRLF), and CRLF or mixed text files under `content/` become LF, with backups. Dot folders and the Operating Brain's folder are left alone. A file that drifts back makes it pending again. The workspace template ships the same `.gitattributes`.
- A source opened on the Project context page shows in full, formatted like the Library reader, with a Raw text view in 8,000-character parts (Previous, Next, Show all) instead of stopping at 8,000 characters. Overview excerpts that the shared budget cut say so ("The first 400 of 1,279 characters") and link to the full source.
- The Project context page is easier to work from: each project lists its knowledge-update proposals (open ones first, linked to their review; also `knowledge_update_list` and `GET /api/knowledge-updates?project=`), sources are grouped by mission with their sessions, the overview shows a title and first line per source (listed sources first, then newest), a setup line says where sources come from, and badges appear only for shared sources, problems and review dates. CRLF source text no longer breaks the page's hydration.
- Project knowledge works on a real workspace, not only the fixture. Opt-in `discover.frontmatter` makes every README tagged `project: <KEY>` (and its session summaries) a source of that project, so tagged content need not be listed again. `areas` names the readable content folders instead of a fixed list. The overview shares its budget across sources and lists what it omitted. Search ranks by matched words. A proposal keeps the source's line endings (LF text for a CRLF file, or the reverse), and a pending proposal is found by its path if a discovered source's ID changes. A session folder whose name mentions credentials is no longer refused.
- Add deliberate project knowledge proposals, diff review, explicit apply, stale-revision conflicts and recoverable original text. MCP and HTTP share the update service; the Library provides review and separate restore proposals. Shared guidance is protected, and no task-agent launch or automated workflow is added.
- Add a read-only Library project-context inspector with explicit project selection, search, owned/shared evidence and source revisions. Extend the fixture walkthrough to a real MCP stdio process and inspector states.
- Add optional purpose-aware project knowledge configuration, scoped read/search/context tools for an existing agent, and a matching read-only HTTP API. Task capture does not launch agents; existing project keys and workspaces remain compatible without enabling the optional configuration.

### Upgrade notes

- Migration `0007-content-line-endings` runs on its own: it adds the LF rules to
  the workspace `.gitattributes` and converts CRLF and mixed text under
  `content/` to LF (backups under `.dodd/migrations/backups/`). Afterwards
  `git status` shows `.gitattributes` and only files with real uncommitted
  edits; commit `.gitattributes`.
- Project knowledge stays off until the workspace has a `project-context.yaml`
  (`docs/project-context.md`); `discover: { frontmatter: true }` makes content
  tagged `project: <KEY>` its sources.
- Restart open Claude sessions so the Dodd MCP server offers the knowledge tools.

## 0.12.1 (2026-10-28)

### Changes

- **A pack's About page, redesigned** in the dashboard's tiles: a summary strip
  (version with its release state, modules, jobs on, pages), then a tile for its
  pages, one for the checkout, and one per module with its jobs as rows (status
  dot from the last run, on or off), its config as key and value, and its
  secrets as name chips. The pack pages share its spacing.

## 0.12.0 (2026-10-28)

### Changes

- **Packs in the rail.** A pack (a checkout outside the core holding module
  roots) gets a group in a new Packs section: an About page (`/packs/<id>`: its
  version and release, modules, their jobs with the last run, config values, and
  the secrets they name, by name only) and the pages its modules declare in the
  new `contributes.pages` (`/packs/<id>/<page>`), each showing module sources it
  lists, which then leave Inbound and System. An optional `dodd.pack.yaml` sets
  the pack's `id`, `label` and `description`. A core without `pages` reports it
  and keeps those sources where they were, so packs need no `requires.core` bump.

## 0.11.0 (2026-10-28)

### Changes

- **The Library's tabs, one level.** Browse, Investigations, Next steps | Lessons,
  Proposals, Knowledge | Health: the content, the learning loop and the checks.
  The Health page's own tabs became Library tabs: Next steps (`/library/next`)
  and Knowledge (`/library/knowledge`); Health (`/library/health`) is the content
  checks only.
- **Dodd status** (`/status`), in the rail after Sessions: what the Install tab
  was (the core and pack versions and releases, Update now, migrations, the last
  update), with a badge while a release is waiting. Needs you's release row links
  here. `display.pages` takes `status`.
- Old links keep working: `/library/health?tab=next`, `?tab=knowledge` and
  `?tab=install` redirect to the new pages.

## 0.10.0 (2026-10-28)

### Changes

- **A default project for tasks.** `defaultProject` in `content/tasks/settings.yaml`
  (Tasks, Settings: "New tasks that name no project go to") files every task
  created without a project there, from the MCP, the dashboard, session tracking
  and inbox triage, so it gets a key. `project_list` returns it.
- **Mission cards find tasks through their links.** A task filed under a task
  project (`CSA-12`) shows on the card of each mission or initiative its `links`
  name (`[[<slug>]]`), not only when its `project` is the mission's folder name;
  one that names no mission shows on the mission or initiative its project's
  `link` is about. Its Needs-you flags follow. Before this, moving a task from a mission slug to a
  project sent it to "Open ground".
- **Projects on content.** `project: <KEY>` in a mission's or initiative's README
  frontmatter shows on its Missions card and tile, and the Missions filter
  matches it.

## 0.9.0 (2026-10-27)

### Changes

- **Dev, staging and prod on one machine** (`docs/shipping.md`). Prod (the
  checkouts the dashboard runs from) takes only releases; changes are made in dev
  clones under `<org>/dev/` and tried on a staging copy of the workspace.
  `ops/scripts/staging.mjs`:
  - `setup` clones the core and the packs into `dev/`, mirroring the org layout;
  - `refresh` copies the workspace into `dev/dodd`: no `.git`, databases by online
    backup, prod paths made dev paths, its own launchers, `instance.staging: true`,
    jobs paused;
  - `start` runs the dev core's dashboard on it on port 38473, without the
    scheduler;
  - `status` shows the branches, the copy's age and what is running.

  The staging dashboard shows a STAGING badge. It refuses opening issues and
  memory-sourced lesson accepts, and asks before Run now.
- **upgrade.mjs upgrades the packs** with the core: each pack checkout behind
  `moduleRoots` goes to its newest release tag. `--check --json` gives the plan as
  data. `doctor` checks that prod's core and packs sit exactly on a release tag,
  and reports a pack's newer release.
- **Update now** on the Install tab:
  - A preflight lists what blocks the update (open Claude sessions run the Dodd
    MCP server from the core) and stops nothing.
  - `ops/scripts/update.mjs`, started outside the dashboard's process tree, stops
    the dashboard, runs `upgrade.mjs --yes` (automatic migrations only), puts the
    code back if an install fails, and starts the dashboard again.
  - The Install tab shows pack versions, the last release check and the last
    update.
- **release-check** (new `updates` module, node, on by default, daily 08:05)
  fetches the release tags of the core and packs. Needs you then shows a waiting
  release.
- `workspace-config`: `instance.staging`. The `dodd:ship` skill and
  `CLAUDE.core.md` send core and pack edits to the dev clones (plugin 0.5.0).

### Upgrade notes

- After upgrading, restart the dashboard: the new `release-check` job is read at
  start.
- To start working the new way: `node ops/scripts/staging.mjs setup` from the prod
  core makes the dev clones; from then on, edit there, not in the prod checkouts.

## 0.8.0 (2026-10-27)

### Changes

- **Task projects with keys, and task settings.** `content/tasks/settings.yaml`
  holds the projects tasks are filed under (each with a key, so a task reads
  `CSA-12`; `id` stays the file's stable name), the statuses (each with a category:
  open, active, waiting, blocked, closed, which Today, the board, the counts and
  the brief follow) and the priorities. The new Tasks, Settings page
  (`/tasks/settings`) edits them, moves the tasks of a removed one, and lists the
  trash. Without the file a workspace keeps the built-in statuses and priorities.
  The MCP tools accept a key wherever they take a task id, and `project_list`
  returns the projects with keys plus the statuses and priorities.
- **Filter and group every task view.** One filter bar above Today, Board and List
  (project, label, owner, text; in the URL) and grouping by project, status,
  priority or owner: sections on Today and List, lanes on the board (dragging a
  card to another lane moves it there).
- **Pickers in the task panel.** Labels are chips with an x and suggest the labels
  in use; the Project field finds a project by name or key and offers "Add
  project", a dialog with the key suggested from the name.
- **Delete tasks and brain-dump notes** (with a confirmation). They move to
  `content/.trash/` and can be restored from Tasks, Settings, Trash.
- **File and folder references on tasks** (`refs`: paths on this machine,
  nothing copied), picked in a path picker that browses through the dashboard
  (`POST /api/fs`, names only) and opens in the project's working directory.
  **Projects have a working directory and other directories** (`dir`, `dirs` in
  the task settings).
- **Full-screen task view** (`?full=1`, the expand button): the task panel in a
  dialog. Long project names and labels no longer widen the panel.
- **Job categories.** `display.category` on a job definition (every core job has
  one), overridable with `jobs.<name>.category` in `dodd.config.yaml`. System > Jobs
  filters by category, state, runner and text and groups by state or category.
- The task settings page scrolls, and the project field's list opens again after
  the new-project dialog was closed.
- `doctor` checks `content/tasks/settings.yaml` and no longer lists dot folders in
  `content/` as "not in the Library".
- A dialog that mounts open (the new-project dialog) no longer hands focus back to
  its opener during React's development double effect run (`use-modal-focus`).
- **Why a job is off**: `jobs.<name>.note` in `dodd.config.yaml`, edited in
  the job's detail panel on System > Jobs and shown on its row.
- **Job parity**: `jobs snapshot --out <file>` and `jobs parity <before>
  [<after>]` list every change to a job's invocation, allowed tools, rendered
  prompt or schedule, the refactor checks that used to be scratch scripts.
- **Upgrade log**: `upgrade.mjs` keeps everything the migrations printed in
  `.dodd/upgrades/`, while they still ask on the terminal.
- **doctor checks the exchange**: `instance.name` set, and the exchange repo
  readable with `gh` (read-only; skipped with `--quick`).
- **Proposals merge picker**: a search field over the other ideas, and the
  list sent to the page once instead of inside every card.
- **One markdown renderer**: every HTML render goes through
  `renderMarkdown` (`lib/markdown.ts`), which always registers the safe-HTML
  extension; `api/reports/render` rendered without it when it loaded first. A new
  dashboard self-test checks the sanitiser and that nothing else imports `marked`.
- **Lessons coverage**: `lessons.mjs migrate coverage` lists the known-issues
  rows and gotchas no lesson covers yet, the condition for generating those
  READMEs from lessons.
- `CLAUDE.core.md` says what needs a dashboard restart and what does not.
- **Jira markdown helper**: `ops/scripts/jira-markdown.mjs` makes markdown
  survive Jira's import (link labels, numbered cells, SHAs, optional code blocks)
  and checks the ~31K description budget.

## 0.7.0 (2026-10-27)

### Changes

- **The org layout.** The core, the workspace and the packs live in one org folder:
  `<org>/dodd-core` (the core), `<org>/dodd` (the workspace) and
  `<org>/packages/<pack>`. The workspace template's `start.bat`, `open.bat` and
  `CLAUDE.md` default to `..\dodd-core`, and the pack example in `dodd.config.yaml`
  to `../packages/my-pack/modules`. `docs/setup.md` and `docs/modules-and-packs.md`
  describe it. `doctor` gains a "folder layout" row that says when an install is in
  another layout and how to move it.
- **`move-workspace.mjs` moves an install into it in one run** (`docs/maintenance.md`,
  "Into the org layout"):
  - moves may chain: a folder may move into the path another one leaves, and the
    session folders under `~/.claude/projects` follow in the same order. A swap is
    refused. Missing parents of a new path (`packages\`) are made, and a rollback
    removes them;
  - relative paths in the moved folders' files are worked out again from where each
    file is now (`%~dp0..\dodd_org\dodd` becomes `%~dp0..\dodd-core`, and a folder
    outside the move becomes `..\..\x`), instead of only renaming the folder part.
    Only paths to something that exists change;
  - `package.json` and `pnpm-lock.yaml` files in a moved checkout are rewritten too
    (a pack's `link:` to the core's packages, relative to each lockfile importer);
  - git's linked worktrees of a moved repository (the desktop app's
    `.claude\worktrees\<name>`) are repaired with `git worktree repair`;
  - `--install` runs `pnpm install` in every moved checkout afterwards, the core
    first with `ensure-native`;
  - each spot in a record is rewritten once, by the longest moved folder it names,
    so a path one move has just written is never moved again by another.
- **The leak scan** also reads `leak-denylist.txt` from every pack in the org
  folder's `packages/`.
- **`CLAUDE.core.md`** names the other repos as `../../<repo>/` (beside the org
  folder) instead of `../<repo>/`.

### Upgrade notes

- Nothing to do: an install in the old layout keeps working. To move it into the
  org layout, follow `docs/maintenance.md`, "Into the org layout", with every app
  closed.

## 0.6.0 (2026-10-27)

### Changes

- **The dashboard is redesigned (Atlas / Coral).** A visual and structural change;
  the Needs-you ranking, the quick-add grammar, version-checked saves, the local-only
  write guard, the HTTP API and every write path are unchanged.
  - **Navigation is a rail.** Today, Missions and System come first and are always
    there, then the workspace entries from `display.pages`. Keys `1`-`9` are the nth
    rail entry. The top bar is gone; the brain-dump box and "Ask or jump" sit in each
    page's heading row and the dock stays at the bottom.
  - **Overview is now Today** (`/`): headline and counts, a banner for the most severe
    item, the ranked route with an inspector (`j` / `k` move, Enter runs the primary
    action), and a Sources band for module tiles, today's reports and activity.
  - **New: Missions** (`/missions`), every mission as a territory with flags and open
    tasks, quiet ones collapsed, a filter, a status switch and a list view.
  - **New: System** (`/system`), with Jobs and Activity tabs. `/pulse` and `/activity`
    redirect to it, keeping their query.
  - **Library has tabs** (Browse, Lessons, Proposals, Investigations, Health) above
    every page; Tasks, Library, Inbound and Sessions are restyled.
  - **Dark only, coral as the one brand color, system fonts, no remote assets.** The
    Google Fonts links are gone and the light theme is removed.
  - **Custom date and time pickers** replace the browser's, beside the existing custom
    dropdown, and a custom combobox replaces the `<datalist>` suggestions; no native
    select, date or time input is left.
  - **Status reads without color:** severity chips and run strips carry an icon and a
    word, and a failed run is taller as well as red.
- **`display.pages` lists the workspace entries only** (`tasks`, `library`, `inbound`,
  `sessions`). The core entries are not listed; `overview`, `pulse`, `today`,
  `missions`, `system` and `investigations` in an older config are accepted and ignored.
  `identity.initials` is no longer shown.
- **Missions shows Dodd's own work.** Initiatives (`meta/initiatives/`) and the meta
  index get a "Dodd itself" region below the missions, with the same status switch
  and list view; tasks filed under an initiative or `meta` belong there instead of
  Open ground.
- **The dashboard's own dialogs** replace every browser `confirm()` and `alert()`
  (`askConfirm` / `showNotice` in `components/shell/AppDialog.tsx`). The palette,
  Capture, Process and these dialogs keep Tab inside, close on Escape and give focus
  back to the control that opened them.
- **Pages and messages say System and Today**, not Pulse and Overview: the job hints
  ("Run the ci-sync job (System, Jobs, Run now)"), the scheduler's paused-skip
  reason, `doctor`, and the module and template comments. The `page: pulse` value
  for module sources is unchanged.
- **Dead code removed:** the unused `Board`, `Kpi`, `Ticks`, `Spark` and `Progress`
  primitives and about 230 CSS rules no component uses (the old Overview, Inbound,
  Sessions, Pulse and sidebar styles).

### Fixes

- **No page scrolls sideways.** Inbound's Jira and GitHub tables ran past the page at
  1440px: titles now end in an ellipsis (the full text is the hover title). Under 760px
  tables drop their secondary columns and wrap long titles, and Inbound's Done button
  is icon-only. The TeamCity build tree's long status lines ("Snapshot dependency
  failed: …") wrap to two lines, so build names keep their room; project rows span the
  row, and the branch column drops out on a phone. Long project chips on the task board
  end in an ellipsis inside their card. On Missions, a mission with many flags lists
  them above its tasks instead of over them.
- **The rail fits.** Inbound's badge shows "99+" above 99 and no longer covers the
  label under 1000px; long labels end in an ellipsis. Under 760px the rail strip has no
  scrollbar and the duplicate "Ask or jump" button is gone (the dock's search opens the
  palette).
- **The brain dump fits its row** on desktop: the placeholder no longer shows a
  scrollbar, and it has the same 2px focus ring as every other control.
- **Contrast:** the faintest text color (`--fg-faint`) now passes AA on every surface;
  `--fg-4`, which failed even 3:1, is kept for lines and fills.
- **Color means status only.** Stale-data notes are amber (attention), not red; the
  "review" and "in progress" chips, a lesson's source chip, a proposal's layer chip,
  the Doing group and active missions on Health are no longer coral.
- **Today has one `<main>`** (the inner one is a section).
- **A confirmation opens on Cancel**, so a stray Enter does not reject, post or write
  anything.
- **Long identifiers in rendered markdown** (inline code such as config keys and file
  paths) break instead of pushing an investigation or document sideways on a phone.
- **Inbound's "Updated" ages** ("3d ago") no longer fail hydration when the server
  render and the browser fall on either side of a unit boundary.
- **Schedules read in words:** `10,40 * * * *` is "twice an hour at :10, :40". The task
  panel's due-date hint sits under the field instead of being cut off.
- **Sessions:** errored and blocked tool calls past the first 400 are listed, so the
  errors filter matches the error count; choosing a filter scrolls to its list, which
  says how many of the calls it shows. Sessions whose first message was an app status
  note are titled by the first real message.

- **Hydration mismatch on dates.** The task board's due labels, the Library's day
  headings and details panel, and the task facts printed locale-formatted dates, which
  differ between the server and the browser, so React rebuilt the page. They use fixed
  English names now.

### Upgrade notes

- Nothing to do. A `display.pages` that names the old ids still works. Bookmarks and
  stored links to `/pulse` and `/activity` redirect to System.

## 0.5.1 (2026-10-26)

### Fixes

- **The lesson intake reads `dodd:improve`'s reviews.** The `lesson-candidates:`
  in a review's `report.md` (any session folder's, normally
  `meta/reviews/<s>/report.md`) are queued like a log's, as `report:` items; before,
  only `ops-runs/dodd-improve-weekly/` reports were read, so they never reached the
  Lessons page. The proposals intake reads the same list (`listSessionReports`).
- **Wiki-links resolve by frontmatter `aliases:`** (a list or one string), the
  names `dodd:session-summary` tells sessions to link by; before they showed as
  broken. An item's own slug, file name or title still wins over an alias, and an
  alias wins over a session indexed under its mission's name.
- **A Library link with `?item=` opens the item on a full page load.** The Reader
  started out "not loading", so the server HTML said "Failed to load item." until
  the browser had fetched it; it now says "Loading…". The list's "3m ago" labels
  and day groups are measured from the server's render time for the first render,
  so they no longer fail hydration and make React rebuild the page in the browser;
  after that they follow the browser's clock. A link to an item outside the
  current view still opens blank (not new; it needs the view that lists it).

## 0.5.0 (2026-10-26)

### Changes

- **One rule for where sessions live** (`packages/lessons/src/session-roots.mjs`,
  also `@dodd/lessons/session-roots`). A session folder is
  `missions/<m>/sessions/<s>/`, `meta/initiatives/<i>/sessions/<s>/`,
  `meta/sessions/<s>/` or `meta/reviews/<s>/`; `_template` folders never count.
  Everything that walks sessions uses it: the lesson and proposal intakes
  (`listLogs`, the summaries and the `report.md` reviews), the Stop hook's "a log
  was written" check, session tracking (Sessions, Needs you, the brief),
  `doctor.mjs`, and the dashboard (the Reader, content health, next steps, the
  Library). Before, each walked `missions/*/sessions/*` its own way, so a session
  anywhere else was silently skipped, and the Reader failed on one. On a workspace
  without `content/meta/` nothing changes.
- **Initiatives:** `content/meta/initiatives/<slug>/README.md` is a new Library
  kind, `initiative`, with the mission statuses; `meta/reviews/<s>/report.md` is
  kind `review`. Task pickers (`project_list`) offer active initiatives and
  `meta`; the brief lists active initiatives with the missions. The Library has a
  "Meta" view, shown once `content/meta/` has items: `views.yaml` gains a view
  filter `under: <folder>` and a view option `hideEmpty: true`.
- `sources:` citations may point into `meta/` (before, such a path was taken for
  free text and never checked).
- **`content/meta/`, a home for Dodd's own work.** Setup, ops, reviews and
  changes to Dodd were the sessions of one mission chosen by `metaMission`, mixed
  with whatever else landed there. They now have their own area:
  - `meta/README.md`, the index;
  - `meta/sessions/<s>/`, a Dodd session with no initiative;
  - `meta/reviews/<s>/`, an improvement review (`report.md` and the session's log);
  - `meta/initiatives/<i>/README.md` with `sessions/`, a piece of Dodd work with a
    goal (status, `layer:`, `release:`).

  Each has a `_template/` (shipped in `templates/workspace/content/meta/`). The
  skills (`session-summary`, `handoff`, `improve`), the admin agent, the job
  prompts and the docs file Dodd's own work there.
- **`ops/scripts/move-content.mjs`** moves folders inside `content/` and keeps
  every reference working:
  - relative links, including the depth change;
  - content paths written in other files (not in `brain/` or `ops-runs/`);
  - the lesson and proposal queues (seen keys, cids, source paths, recurrences);
  - task `source:`s and next-step keys;
  - `type: initiative` for a mission moved under `meta/initiatives/`.

  It runs as a dry run unless given `--apply`, refuses while the dashboard runs,
  and keeps a backup and a manifest for `--rollback`. Folder names stay the same,
  so wiki-links and session ids keep working. Moves that need a person's judgement
  (which mission a session belongs to) use it; `docs/maintenance.md`, "Moving
  content".
- **`doctor.mjs`:** a "meta area" row replaces "meta mission". It also counts
  initiatives, and lists missions about Dodd as initiative candidates.

### Removed

- **`metaMission`.** The config schema refuses it and says to run migration 0006.
  Migration 0001, which added it, now does nothing.

### Upgrade notes

- **Migration `0006-meta-area` needs your yes** (it moves content):
  - It moves the meta mission's sessions: reviews to `meta/reviews/`, the rest to
    `meta/sessions/`.
  - It puts the mission README's text into `meta/README.md` and removes the
    mission folder and the `metaMission` key.
  - It adds the meta rules and kinds to `content.yaml`, copies the templates, and
    rewrites the references.

  Close the dashboard first. Read its plan, then run
  `node ops/scripts/migrate.mjs --ws <workspace> --apply 0006-meta-area`
  (`upgrade.mjs` asks). It prints the `move-content.mjs --rollback` command that
  undoes it.
- **Until 0006 runs, the config is invalid** if it sets `metaMission`. The jobs
  stay off, and the dashboard and `doctor` say why.
- **Afterwards, sort what 0006 could not know:**
  - move sessions that are not about Dodd to their mission;
  - move missions that are about Dodd to `meta/initiatives/`.

  Use `move-content.mjs --move "<from>=<to>"`, as a dry run first.

## 0.4.2 (2026-10-26)

### Fixes

- **`move-workspace.mjs` no longer stops halfway:**
  - **The default backup goes outside every moved folder.** Before, it went next
    to the first folder in the list. When a moved parent held it (`Lab\Jarvis_org`
    for `Lab\Jarvis_org\jarvis`), it left with that folder, and the next write
    failed after the first renames. A `--backup` inside a moved folder is refused.
  - **It checks every folder can be renamed before the first one moves.** A folder
    a program holds open (EBUSY or EPERM) stops the move with nothing changed, and
    names the folder.
  - **If a rename still fails halfway, it puts back the folders already moved.**
- **No `DEP0190` warning on Node 24+:** `doctor.mjs`'s `claude --version` check and
  the `pnpm.cmd` fallback (`lib/pnpm.mjs`) pass one command string to the shell,
  not an argument list.

- **The lessons intake's memory baseline compares whole milliseconds.** File times
  can be finer than `Date.now()`, so a memory written in the same millisecond as
  the first intake was offered as new. This made the lessons self-test fail now
  and then on Linux CI. The test now gives existing memories an older time, and
  checks the same-millisecond case directly.

## 0.4.1 (2026-10-26)

### Fixes

- **`move-workspace.mjs` finds the Claude desktop app wherever it keeps its data:**
  `%APPDATA%\Claude` (the regular installer) as well as
  `%LOCALAPPDATA%\Claude-Data\<package>` (the Store build). Before, a move on an
  installer-based PC left every desktop Code session pointing at the old folder.
  It also rewrites the app's shadow-git links (`git-shadow\`).
- **`move-workspace.mjs` and Codex:**
  - the working folder is now rewritten on every line of a session file
    (`turn_context`), not only the first;
  - each line keeps its byte length, padded with spaces, because Codex's
    `thread_history_*.sqlite` indexes the files by byte offset. The old rewrite
    shortened the first line and misaligned that index;
  - the thread history's own `cwd` and changed-file `path` fields follow the move.
- **`ops/scripts/move-workspace.selftest.mjs`** covers both desktop layouts, Codex,
  `--already-moved` and `--rollback`. It runs on Windows (`release.mjs` runs it)
  and reports a skip elsewhere.

### Upgrade notes

1. **An install whose folders were moved with an older core** (the work laptop,
   2026-10-25): rerun the same `--move` list with `--already-moved`, from a plain
   terminal with Claude Code, the desktop app, Codex and the dashboard closed.
   - First the dry run, then `--apply` (`docs/maintenance.md`, "Moving folders").
   - It finishes the desktop and Codex records, and gives back the bytes the old
     rewrite took from Codex session files.
   - Do this before removing a junction left at an old path.

## 0.4.0 (2026-10-26)

### Shipping becomes the default path

- **The `dodd:ship` skill** walks a change from idea to every install:
  - which layer it belongs to;
  - starting current, the proposal, the branch;
  - the definition of done, the PR, the release;
  - telling the other installs.

  The `dodd:admin` agent follows it. The plugin is now 0.4.0.
- **A Proposal issue template** (`.github/ISSUE_TEMPLATE/proposal.md`) for core
  changes.
- **`leak-scan.mjs --text <file|->`** scans one piece of text before it leaves the
  install (an issue body, a message). The rules moved to `ops/scripts/lib/leak-rules.mjs`,
  shared by every caller.
- **CI checks the changelog on pull requests** (`changelog-check.mjs`): a change to
  shipped code must add a line under `## Unreleased`; the `skip-changelog` label
  passes one that no install needs to hear about.

### Ideas from sessions

- **Session logs may carry `improvement-candidates`** (`title`, `summary`, `layer`,
  `evidence`): changes to Dodd a session suggests. `dodd:session-summary`,
  `dodd:improve` and the weekly `dodd-improve-weekly` job write them, and
  `lessons.mjs logs` validates them. No schema bump: older logs are unaffected.
- **The `proposals-intake` job** (node, daily, on by default, free) queues them in
  `<state>/proposals/queue.json`.
  - The same idea from another session counts as a mention.
  - An idea that is already an open issue in the core repo is marked.
- **The Proposals page** (`/library/proposals`) and `ops/scripts/proposals.mjs`
  decide each idea: a core proposal issue (leak-scanned first, refused on a work
  install when the scan finds anything), a task, a lesson candidate, merge or
  reject.
  - `proposals.mjs intake --backfill` imports the "Improvements" bullets of older
    summaries, once.
- **The `dodd-improve` module** gains an optional `proposalsRepo` setting. By
  default proposals go to the core's `origin`.

### The exchange between installs

- **Five new tools in the Dodd MCP server,** for handoffs and investigation notes
  between one person's installs: `exchange_send`, `exchange_list`, `exchange_get`,
  `exchange_reply` and `exchange_close`.
  - Messages are GitHub issues in a shared repo: `modules.exchange.config.repo`,
    or by default the core's `origin`.
  - Sending previews first and posts only with `send: true`, after the user has
    approved the text.
  - The text is leak-scanned. On a `work` install a finding refuses the send;
    elsewhere it needs `accept_findings`.
  - A message read from the exchange is marked as data from another install.
- **The `exchange` module:** the `exchange-fetch` job (node, every 30 minutes,
  free, read-only) fills a new Inbound tab, "From other installs".
- **Needs `instance.name`** in `dodd.config.yaml`. Both the tools and the job do
  nothing without it.

### Fixes

- `release.mjs` dates a release by this PC's calendar day, not UTC. 0.2.0 and
  0.3.0 carry the UTC date; 0.3.0 was released on 2026-10-26 local time.
  `upgrade.mjs` names its log and its suggested branch the same way.
- `release.mjs` keeps the blank line between a new version heading and its first
  subheading.

### Old names

The Jarvis names (`JARVIS_*`, `jarvis.config.yaml`, `.jarvis/`, `jarvis.module.yaml`,
the `jarvis-mcp.mjs` launcher) now keep working until 0.5.0, not 0.4.0. An install
that has not run its rename yet (migrations 0004 and 0005) is not broken by this
release.

### Upgrade notes

1. From 0.3.0, `upgrade.mjs` does everything: it installs, runs the migrations (none
   are new) and `doctor.mjs`. From 0.2.0, also do the 0.3.0 upgrade notes
   (`upgrade.mjs` prints them; they are also in `CHANGELOG.md`): run
   `node ops/scripts/migrate.mjs --ws <workspace>` once, then `doctor.mjs`.
2. Start new Claude sessions afterwards. Running ones keep the old MCP server, so
   they have no `exchange_*` tools and no `dodd:ship` skill (plugin 0.4.0).
3. The exchange and the Proposals page's issue rules read `instance` in
   `dodd.config.yaml`. Set `instance: { name, kind }` if it is missing
   (`doctor.mjs` shows it). Messages go to the core repo unless
   `modules.exchange.config.repo` names another.
4. Once per install, import older session summaries into the Proposals page:
   `node ops/scripts/proposals.mjs --ws <workspace> intake --backfill`.

## 0.3.0 (2026-10-25)

### Workspace migrations and doctor

- **`ops/scripts/migrate.mjs`** brings a workspace up to date with the core:
  - it shows each migration's state (`done`, pending, needs your yes, needs a
    decision);
  - `--apply` applies the automatic ones, and `--apply <id>` applies one that needs
    your yes; `--skip <id>` declines one;
  - each changed file is backed up first, and what ran is recorded in
    `<state>/migrations.json`.
- **`migrations/0001` to `0005`** are the workspace steps of the hand-copied
  update packages:
  - `metaMission` for a dated meta mission;
  - the lesson kind and the `sources` field in a workspace `content.yaml`;
  - the 0.2.0 rename, in the workspace (0004) and in the user settings (0005).

  A workspace that already has them needs nothing, and nothing is written.
- **`ops/scripts/doctor.mjs`** checks an install, read-only:
  - the tools, the core checkout, the workspace config and files;
  - the content layout, Claude Code's registration and the lessons;
  - pending migrations, the packs' core versions and the dashboard.

  It replaces the hand-run validation guide.
- **`upgrade.mjs`** runs the new release's migrations and `doctor.mjs` after
  installing, in place of its own job and lesson checks.
- **The Install tab on `/library/health`** shows this core's version against the
  remote and the latest release, the workspace migrations still to do, and packs
  outside their `requires.core`. It reads local git refs only, never the network.
- **Module manifests** may declare `requires.core` (for example `">=0.3.0"`). A
  core outside the range skips that module and reports why.
- `docs/shipping.md` has "Workspace migrations", "Checking an install" and "Packs
  and core versions"; `docs/maintenance.md` has "Checking an install".

### Upgrade notes

1. The 0.2.0 `upgrade.mjs` that installs this release has no migration step, so
   after it finishes, run once, in the core checkout:
   `node ops/scripts/migrate.mjs --ws <workspace>`, then `--apply` if it lists
   pending ones, then `node ops/scripts/doctor.mjs --ws <workspace>`. Later
   upgrades do this themselves.
2. Add `requires: { core: ... }` to a pack's module manifests only after every
   install that loads the pack is on 0.3.0: older cores reject the key and drop the
   module.

### Fixes

- `release.mjs --bundle`: `UPGRADE.md` names the bundle relative to its own
  folder (`<this folder>\dodd-core-<version>.bundle`), not by the absolute path
  it was written to, which is wrong on the PC the folder is copied to.

## 0.2.0 (2026-10-25)

### Jarvis is now Dodd

Every name changes. Old names keep working until 0.4.0, so an install can update
the code first and migrate its workspace and settings afterwards. Nothing ever
creates a new name next to an existing old one: a workspace runs on `.jarvis/` and
`jarvis.config.yaml` until the migration moves them.

| What | Old | New | Until 0.4.0 |
| --- | --- | --- | --- |
| Environment variables | `JARVIS_*` (`JARVIS_HOME`, `JARVIS_SCHEDULER`, ...) | `DODD_*` | Old names are read when the new one is unset; scheduled node jobs get both |
| Workspace config | `jarvis.config.yaml` | `dodd.config.yaml` | The old file is read and written while it is the only one |
| Workspace state | `.jarvis/` | `.dodd/` | The old folder is used while it is the only one |
| Module manifest | `jarvis.module.yaml` | `dodd.module.yaml` | Either is read; both in one folder is an error |
| Packages | `@jarvis/*` | `@dodd/*` | No fallback (internal) |
| Claude plugin and marketplace | `jarvis`, enabled as `jarvis@jarvis` | `dodd`, `dodd@dodd` | No fallback: the migration updates the enable keys |
| Skills and agent | `jarvis:session-summary`, `jarvis:admin`, ... | `dodd:session-summary`, `dodd:admin`, ... | No fallback |
| MCP server | registered as `jarvis`, tools `mcp__jarvis__*`, `jarvis_brief` | `dodd`, `mcp__dodd__*`, `dodd_brief` | `services/mcp/bin/jarvis-mcp.mjs` still launches the server |
| Self-improvement module and job | `jarvis-improve`, `jarvis-improve-weekly` | `dodd-improve`, `dodd-improve-weekly` | The migration carries the job's enabled switch and run history |
| Launcher | the workspace's `run-jarvis.bat` (work install only) | `<core>/apps/control-plane/open.bat`, called by the workspace's `open.bat` | |
| Pack folder | `jarvis-acme` | `dodd-acme` | The leak scan reads the denylist from either |

Unchanged on purpose: content history (session logs, missions, reports), and the
default meta mission id `jarvis-workspace` (an id; `metaMission` overrides it).

### start.bat restarts a running dashboard

`start.bat` stops a running dashboard (its process tree and window) and starts a
fresh one in a window that stays open. When pnpm's Windows shim is broken, it
runs pnpm's Node entry point. `open.bat` opens the dashboard in the browser,
starting it when it is not running.

### Releases, upgrades, and where a change goes

- **`docs/shipping.md`:**
  - where a change goes (core, pack, workspace, lesson);
  - the life of a core change (branch, PR with CI, release, upgrade);
  - versions, the changelog and its upgrade notes.
- **`ops/scripts/release.mjs <version>`:**
  - refuses unless the checkout is clean and level with `origin/main`, the
    changelog has unreleased entries, and CI passed;
  - runs the CI commands and the leak scan;
  - sets the version, dates the changelog, tags, and pushes;
  - `--bundle <dir>` writes an offline bundle.
- **`ops/scripts/upgrade.mjs`:**
  - `--check` shows what is new;
  - refuses over local changes, local commits, and processes running from the
    core (the dashboard, Claude sessions' MCP server);
  - fast-forwards to the release tag, installs, checks the workspace and prints
    the upgrade notes;
  - `--from <bundle>` for a PC without the remote.
- **`instance:` in `dodd.config.yaml`** (`name`, `kind: work | personal | shared`)
  names the install.
- **`leak-scan.mjs`:**
  - `--untracked` also reads new files;
  - `--history` reads every version in every commit, before a first push.
- **`move-workspace.mjs`:**
  - also carries Claude Code's session overview records;
  - `--already-moved` finishes the records of folders moved earlier.
- **The `claude-runner` self-test** passes on machines without the Claude CLI
  (CI).

### Upgrade notes

1. Update the code (`git pull`, or the bundle), then `pnpm install` and
   `node ops/scripts/ensure-native.mjs`. The renamed code runs against the
   unmigrated workspace, so nothing breaks at this step. From 0.2.0 on, later
   updates are `node ops/scripts/upgrade.mjs` (`docs/shipping.md`).
2. Optional: move the folders (core, pack, workspace) to their new names with
   `node ops/scripts/move-workspace.mjs --move "<old>=<new>" ...`. It carries
   Claude Code, desktop app and Codex sessions along (`docs/maintenance.md`,
   "Moving folders").
3. Run `node ops/scripts/migrate-dodd-rename.mjs --ws <workspace> --user`, read
   its dry run, then add `--apply`. Close Claude Code, the Claude desktop app,
   Codex and the dashboard first. With `--keep <text>`, a string is never renamed,
   for example a GitHub repo called `jarvis`.

   **In the workspace,** it renames:
   - `jarvis.config.yaml` and `.jarvis/`, and adds `.dodd/` to `.gitignore`;
   - the `jarvis-improve-weekly` job: its config key, run history, logs and
     reports;
   - the names in `CLAUDE.md`, launchers, `content.yaml` and `.claude/*.json`.

   It also replaces `run-jarvis.bat` with `open.bat`.

   **With `--user`,** it updates the user-level Claude settings: `DODD_HOME`, and
   the `dodd` marketplace and plugin. It also re-registers the MCP server as
   `dodd`.

   Both tools back up what they change and print a `--rollback` command.
4. Optional, after the core is at 0.2.0: add `instance:` (`name`, `kind`) to
   `dodd.config.yaml`. An older core rejects the key, so never add it first.
5. To get later releases from the remote instead of bundles, point the core
   checkout at the core repo:
   - `git remote add origin <url>`, then `git fetch origin`;
   - check that `git log origin/main..HEAD` is empty: local commits would be left
     out of every release, so push them as a branch first.
