# Sessions `/sessions`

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
sessions". When it stopped before that, the line says why and has Retry (not where a press can't help: another version of Node, or a letter to search for), and while it is tried again it says that, too; a stopped index is tried again at most once a minute. Secret-looking values are masked in it.

No event says that a session began or went on, so the page reads the list again every minute while it is in view.

**A session** opens beside the list (`components/sessions/SessionRecord.tsx`, `lib/pages/session.ts`, route `GET /api/sessions/record?id=`): in
the middle what was said and done, on the right its details. From 1500px on these are three panes that scroll by themselves; in a narrower
window the details are a fold above the transcript, and on a phone the session is the page.

- **The transcript** shows the text as written, but secret-looking values are masked: in what was said, in the tool calls and in what came back from them. Who wrote what the agent was asked stands above it: Me, Another agent, Schedule, Job, or the
  Main agent of a subagent. The tool calls between two answers are one line that unfolds ("Ran 3 tools: read 2 files, searched": only what was done, and numbers only where every call is known), with the failed and the refused ones counted and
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
A tool's own folder that does not exist (the agent never ran here) is no error. A further folder that you listed and that is not there
is named. Sessions of Antigravity are not in this list.

Old addresses lead here: `/sessions/codex` and `/sessions/claude` to the filter Where, `?id=` to the open session.

| Agent | Transcripts |
| --- | --- |
| Claude Code | `~/.claude/projects/` (or `CLAUDE_CONFIG_DIR`) |
| Codex | `~/.codex/sessions/` (or `CODEX_HOME`), named from Codex's `session_index.jsonl` |

**More than one transcript folder.** A tool that keeps a separate Claude config
dir or Codex home per profile (T3 Code does) writes its sessions outside the
folder above. Add those folders on System > Providers ([providers.md](providers.md)), or list them under `agentHomes` in the private
`.dodd/machine.yaml` ([project-context.md](../project-context.md)):

```yaml
version: 1
agentHomes:
  claude:
    extraHomes: ['<absolute path of a Claude config dir, the one that holds projects/>']
    names: # optional, what Providers calls them
      '<the same path>': 'Second computer'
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
