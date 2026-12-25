# Jobs `/system`

Every job that Dodd runs by itself: is it healthy, when does it run next, and how did the last ten runs go. How to write and set up a job: [jobs.md](../jobs.md).

- **State** is the first of these that holds (`lib/job-health.ts`): Can't be read, State unknown, Runs elsewhere, Running, Off, Failed, Not scheduled, Late, Check result, On. **Check result:** the run ended well, but the
  agent was refused a tool.
- **"Agent · claude" costs tokens;** "Script · node" doesn't.
- **Pause all jobs** asks first. What falls due meanwhile is skipped, not made up. **Run now** still works.
- **Restart needed:** the definition was changed since Dodd started; until the restart the old one runs.
- **Times** are in the workspace's zone.
- **Address:** `q`, `status` (`failing`, `on`, `off`), `source`, `runner` (`agent`, `script`), `job`, `run`. Older addresses lead here.
- **The page reads again every minute.** What can't be read is named above the rows; an unknown state is never shown as 0.

## The open job (`?job=<name>`)

- **Needs attention** says what is wrong and what to do.
- **Runs by itself:** the switch writes `jobs.<name>.enabled`; the job first runs at its next time, not at once. An agent's job names the tokens of its last run before you switch it on or run it.
- **Schedule** writes `jobs.<name>.cron` and `timezone`; **Back to default** takes them out. **Note** writes `jobs.<name>.note`.
- **Runs:** the last 20, and one with its log. A log over 8 MB shows its end and its path.
- **"The job may be running":** the connection broke before the answer to Run now came. Look at the runs before you press again.

## Schedules that other tools keep

Those of Claude Code, Codex and T3 Code on this computer stand below Dodd's jobs, so one page says what runs by itself. Dodd only reads them: change them where the row says. A tool that can't be read keeps its group, with
the reason. In a workspace that several people share they are not shown, because they would be the server's.

Sources with `page: pulse` in a module stand below the list too ([pack-pages.md](pack-pages.md)).
