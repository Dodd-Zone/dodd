# Sessions `/sessions`

Activity's Sessions tab (frame 0171): the top bar's context line counts the sessions
and the untracked ones; one tools row holds the search, the project, the kinds (All,
Interactive, Scheduled, Untracked) and the agent switch (Claude Code, Codex), the last
two as joined controls with counts. A strip says how many sessions of the last 7 days
no task or session log records, with Show them. The sessions are one register with a
header row (session, project, kind, model, started, length, cost, tracking):
interactive sessions grouped by the day they started, on the workspace's clock ("Today · 15 Dec",
"Yesterday · 14 Dec", a weekday and date within the week, then the month; a session resumed today stays
under the day it started), then the scheduled runs grouped by job with their cost; each row names the session id and, with several transcript folders, the folder.
On a phone each is a stacked row. The agent switch shows the number of visible sessions.
**Filters** opens the project and kind controls. When every visible session is untracked,
the count in the header replaces the notice. A list that cannot be read, is still loading, or is
empty uses the state kit's error, loading and empty blocks. The detail of a session
opens in the shared Inspector: beside the list above 1240px, a sheet below that, and a
full page with Back on a phone. Escape closes it.

One tab per agent harness that has at least one session on this machine. A
transcript folder that does not exist (the agent never ran here) counts as no
sessions, not as an error:

| Tab | Address | Transcripts |
| --- | --- | --- |
| Claude Code | `/sessions` (or `/sessions/claude`) | `~/.claude/projects/` (or `CLAUDE_CONFIG_DIR`) |
| Codex | `/sessions/codex` | `~/.codex/sessions/` (or `CODEX_HOME`), named from Codex's `session_index.jsonl` |

**More than one transcript folder.** A tool that keeps a separate Claude config
dir or Codex home per profile (T3 Code does) writes its sessions outside the
folder above. List those folders under `agentHomes` in the private
`.dodd/machine.yaml` ([project-context.md](../project-context.md)):

```yaml
version: 1
agentHomes:
  claude:
    extraHomes: ['<absolute path of a Claude config dir, the one that holds projects/>']
  codex:
    extraHomes: ['<absolute path of a Codex home, the one that holds sessions/>']
```

The tabs, the search and Untracked then read every folder. A session id found
in more than one folder shows once, from the first (the default folder before
the extra ones). Rows and the detail name the folder they came from. Only
absolute folders that hold `projects/` (Claude) or `sessions/` (Codex) count, up to
10 per agent; a repeat of the default folder is skipped. With the key unset, a
workspace-scoped dashboard or an unreadable registry, nothing changes. Session logs
link by session id, so `session_log_write` marks a session from any folder as tracked.
Resume a session from an extra folder with that folder as `CLAUDE_CONFIG_DIR` (or
`CODEX_HOME`) in the shell.

With only one agent there are no tabs. Each tab has its own list, filters,
search and detail. The rest of this section is the Claude Code tab; the Codex
tab follows.

**Kinds:**
- All;
- Interactive;
- Scheduled (job runs, grouped by job, with their cost);
- Untracked: interactive sessions from the last 7 days that no task, session log
  or dismissal covers. A session log is any session folder's `summary.md`, `handoff.md` or
  `interaction-log.md` with the session's id as `session_id` or an older `claude_session`, `codex_session` or `antigravity_session` key, under a mission.

**Filtering.** Type to filter by label, project, id and model. Press Enter to
search the full text of every transcript: your messages, Claude's replies, tool
inputs and outputs. A conversation of any length is searched (a short one is not
hidden), and only the newest search's results are shown: a slower earlier answer is
dropped.

**Detail:**
- the conversation (Conversation and Tool calls are a tablist: one Tab stop, the
  arrow keys, Home and End move between them);
- tool calls, with errors and blocked calls in full;
- one compact line of stats (turns, errors, blocked, tokens with the output share,
  compactions) between the tracking panel and the tabs, and topics;
- a copy-resume button (`cd "<folder>"; claude --resume <id>`, for PowerShell or
  bash).

Tracking buttons link the session to a task, make a task from it, or dismiss it.

Secret-looking values are masked in search snippets and tool summaries. The text
of the conversation itself is shown as written.

**The Codex tab** has the same list, search and detail, with these differences:
- **Kinds:** All; Yours (started from the Codex CLI, app or IDE extension); From
  Claude Code (tasks the codex plugin handed over).
- **What a session shows:** what you typed, without the context Codex adds as
  user messages (environment, `AGENTS.md`, IDE context); Codex's replies; tool
  calls (a non-zero exit code is an error); tokens, with cached input apart.
  Codex records no cost and no refused calls, so there is no cost or "blocked".
- **Hidden:** subagent threads and sessions with nothing typed, as on the Claude
  Code tab.
- **Resume:** `cd "<folder>"; codex resume <id>`.
- **Not tracked:** Codex sessions are not linked to tasks or session logs, and
  are not in Untracked or Needs you.

<!-- WAVE: to be merged into the text above -->

# Sessions `/sessions`

It replaces the part "Sessions" of [dashboard.md](../dashboard.md).

The sessions of every agent on this computer in one list, newest first, built with the page kit (frame `0056`,
`components/sessions/SessionsList.tsx`, `lib/pages/sessions.ts`). The rows come from the same list as `GET /api/sessions/list`.

**Whose sessions.** The list begins with your own: the ones you started, in Claude Code, Codex or T3 Code. A session that an agent or a
job started stands only under **Started by**: Agents, or All. An agent started it when its first message says so (T3 Code marks a
message that no person typed), and a job's run always counts as an agent's.

**A row** is where the session ran (Claude Code, Codex, T3 Code, Job), its project and the key of its task, its title, its last
activity, how long it was worked on (pauses over 30 minutes left out) and "Working now" while something was written in the last 10
minutes. A job's run is called by its job, and says "Failed" when it did. The project is the task's, else the one of the mission that its session log lies under.
"2 subagents" unfolds the agents that a session started, below it; the count of the list doesn't include them.

**Search and filters** are all in the address: `q`, `where` (`claude-code`, `codex`, `t3`, `job`), `project` (keys, or `none`), `status`
(`active`, `past`), `by` (`agents`, `all`; without it: Me), `limit` (50, up to 500 with Show more) and `session`, the open one
(`<where>:<id>`; the id alone decides, so an older link still finds a session). A value that a filter doesn't have finds nothing, and the
page says which one it is. The search reads what was said, by you, the agent and its subagents, and shows the newest place under the title. Its index
is built by itself in `.dodd/cache/sessions-index/` when somebody first looks; until it is whole, a line says "Searched 120 of 200
sessions". Secret-looking values are masked in it.

No event says that a session began or went on, so the page reads the list again every minute while it is in view.

**A session** opens beside the list (`components/sessions/SessionRecord.tsx`, `lib/pages/session.ts`, route `GET /api/sessions/record?id=`): in
the middle what was said and done, on the right its details. From 1500px on these are three panes that scroll by themselves; in a narrower
window the details are a fold above the transcript, and on a phone the session is the page.

- **The transcript** shows the text as written. Who wrote what the agent was asked stands above it: Me, Another agent, Schedule, Job, or the
  Main agent of a subagent. The tool calls between two answers are one line that unfolds, with the failed and the refused ones counted and
  what came back from them: the first 100, and up to 100 later ones that failed or were refused. A subagent stands where it was started and leads to its own session. Of a very long session the middle is
  left out, and the place says how many messages that are; the search finds nothing there.
- **Search.** The words that the list was searched for are marked in the transcript, too, with previous and next; other words can be typed there.
- **The details** are where it ran, its model, its start, how long it was worked on, its tokens and, for a job's run, its cost; then the links that
  exist: project, task, mission, the roadmaps that the task is a step of, the session that started it, its session log in the Library.
- An open session is read again when its row in the list says that something happened, so one that goes on stays in step. With three
  panes its end stays in sight while you are there; in a narrower window it opens at its beginning.
- A session without a transcript on this computer says so. Where a folder of sessions can't be read, it says that instead. A damaged file
  of another session is named, too, because it may be a subagent or the session that started this one. What it belongs to
  can miss a part: the session logs, the task files, the history of the job runs, the mission or the roadmaps that can't be read are named, and
  the rest stays.

**What can't be read is named** above the list, and the rest stays: a transcript folder, a file in one, the history of job runs, a task file,
the session logs. A folder that takes longer than 20 seconds to read is named, too, with its sessions as they were read last; it is waited for
once, then read again in the background, at most twice a minute, so that no page waits for it each time.
A folder that does not exist (the agent never ran here) is no error. Sessions of Antigravity are not in this list.

Old addresses lead here: `/sessions/codex` and `/sessions/claude` to the filter Where, `?id=` to the open session.

| Agent | Transcripts |
| --- | --- |
| Claude Code | `~/.claude/projects/` (or `CLAUDE_CONFIG_DIR`) |
| Codex | `~/.codex/sessions/` (or `CODEX_HOME`), named from Codex's `session_index.jsonl` |

**More than one transcript folder.** A tool that keeps a separate Claude config
dir or Codex home per profile (T3 Code does) writes its sessions outside the
folder above. List those folders under `agentHomes` in the private
`.dodd/machine.yaml` ([project-context.md](../project-context.md)):

```yaml
version: 1
agentHomes:
  claude:
    extraHomes: ['<absolute path of a Claude config dir, the one that holds projects/>']
  codex:
    extraHomes: ['<absolute path of a Codex home, the one that holds sessions/>']
```

The list, the search and the count of untracked sessions then read every folder. A session id found
in more than one folder shows once, from the file written last. Only
absolute folders that hold `projects/` (Claude) or `sessions/` (Codex) count, up to
10 per agent; a repeat of the default folder is skipped. With the key unset, a
workspace-scoped dashboard or an unreadable registry, nothing changes. Session logs
link by session id, so `session_log_write` marks a session from any folder as tracked.
Resume a session from an extra folder with that folder as `CLAUDE_CONFIG_DIR` (or
`CODEX_HOME`) in the shell.

**Untracked** sessions, which `dodd_brief` counts and no page lists, are sessions of Claude Code that you started in the last 7 days and that no task, session log
or dismissal covers. A session log is any session folder's `summary.md`, `handoff.md` or
`interaction-log.md` with the session's id as `session_id` or an older `claude_session`, `codex_session` or `antigravity_session` key, under a mission.
