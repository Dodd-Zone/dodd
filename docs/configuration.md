# Configuration

| File | Controls | A change works |
| --- | --- | --- |
| `dodd.config.yaml` | Jobs, packs, pages, names | At once, schedules within a minute; `moduleRoots` after a restart |
| `content.yaml` (optional) | How files become Library items | At once |
| `.env` (optional) | Keys that scripts of jobs and packs read | At the job's next run |
| `.dodd/machine.yaml` (optional) | Folders and accounts on this computer ([project-context.md](project-context.md#portable-manifest-and-machine-registry)) | At once |
| Environment variables | Ports, switches | After a restart |
| `.claude/settings.json` | Plugins of Claude Code | In new sessions |

System > Jobs writes to `dodd.config.yaml` and keeps your comments.

## dodd.config.yaml

Every key is optional. **A YAML error, an unknown key or a value of the wrong type makes the whole file unusable:** then all Claude jobs are off and can't be started by hand, jobs of
packs don't run, a pause ends, other jobs use their defaults, and System > Jobs names the key, or the line of a YAML error. Not checked: names of jobs and
modules, other keys directly under `jobs.<name>`, and keys under `modules.<name>.config`. Schema: `packages/job-config/src/workspace-config.ts`.

```yaml
identity:
  name: Your Name               # foot of the menu, and {{workspace.identity.name}} in prompts
  email: you@example.com

display:
  pages: [tasks, inbox, inbound, roadmaps]    # what shows under Work; leave out = all
  acronyms: [crm, sdk]          # kept in capitals

contentIndex:
  ownerPrivateFolders: [vault/drafts]         # agents can't search or read these

moduleRoots:                    # packs
  - ../packages/my-pack/modules

modules:
  github:
    config:
      owner: my-github-org      # fields that the module declares

capabilities:                   # neutral name -> the tool's id in your Claude Code (/mcp lists them)
  slack.read_channel: mcp__claude_ai_Slack__slack_read_channel

jobs:
  daily-briefing:
    enabled: false
    cron: "30 9 * * 1-5"
    timezone: Europe/London
    category: Briefings
    group: Morning
    note: costs ~$3 a run

scheduler:
  paused: false

instance:
  name: work                    # shown at the foot of the menu
  kind: work                    # work | personal | shared
```

### Keys

| Key | Good to know |
| --- | --- |
| `display.pages` | Hides pages from the menu; their address still works. Missions always shows |
| `jobs.<name>.enabled` | Wins over the `enabled` of the job's `config.yaml`. Better use System > Jobs: a hand edit can start a run for a time that just passed |
| `jobs.<name>.cron` | Five fields. Write `timezone` with it, and the time you mean there; don't convert |
| `jobs.<name>.timezone` | A place, `Asia/Dubai`, never an offset. A wrong name takes the job off the schedule |
| `jobs.<name>.secrets` | Names of secrets, never values, that a job needs although nothing in its module names them. Rarely needed: [What a job gets](jobs.md#what-a-job-gets-from-the-environment) |
| `scheduler.paused` | Stops scheduled runs; **Run now** still works. What was paused is not run later |
| `instance.kind: work` | Ideas that look private can't be made a public issue from this install |
| `advisor.models` | More or other models for the [model advisor](lessons.md#the-model-advisor) |
| `lessons.notFailures` | Answers that [are no failure](#answers-that-are-no-failure) although the command ends with an error code |
| `release.publishRepos` | For maintainers: [release-only repositories](shipping.md#publishing-to-a-release-repo) |
| `launch.strategy` | A pack starts and stops Dodd in place of the built-in launcher |

### Answers that are no failure

Dodd counts the failed commands of a session ([session facts](lessons.md#session-facts)). The last line that looks like an error names the failure, except right below a line
such as `password:`, where it could be the value. Without
such a line it is the first line. Some programs end with an error code although nothing failed. List what they say:

```yaml
lessons:
  notFailures:
    - HOLD
    - "WAIT: not before"      # quotes, because of the colon
```

- An answer is not counted when one of its lines begins with an entry. Capitals matter, and `HOLD` doesn't match `HOLDING`.
- If a line looks like an error, only that line is compared. So `HOLD` doesn't hide an error beside it. Only the usual English messages are recognized: another failure
  below a listed answer isn't counted. So list the whole answer, not one short word that other programs print too.
- An entry is plain text, not a pattern. A broken entry is skipped, and `dodd doctor` names it. The others still work.
- The first 200 entries are used.
- It applies from the next turn of a session. What was counted before stays counted.
- **Before you go back to Dodd 0.66.3 or older, take `lessons` out of the file.** An older Dodd refuses the whole file because of it: paused jobs run again, Claude jobs stay off,
  and `instance.kind` and your other settings don't count.

### A launch adapter

For authors of a pack that starts Dodd itself. The module declares `launchAdapter: { version: 1, entry: … }`, a Node script that answers `start`, `stop`, `open` and
`check`, and refuses other words with an exit code. `check` prints `ready`, `busy`, `config-error`, `receipt-missing` or `receipt-stale`. Optional: `status` prints
`{"schema":"dodd.adapter-status/1","components":[…]}`, and a `launch-adapter.json` with `"checksOnStart": true` saves the separate check for a pinned pack.
Print no secrets. A background start runs the adapter again after a crash, so it must not restart itself. A staging copy refuses it.

## content.yaml

Only if the built-in rules don't fit. It replaces them as a whole, so start from a copy:

```sh
cd <core>/apps/control-plane
node --conditions=react-server --import tsx scripts/dump-content-model.ts > <workspace>/content.yaml
```

| Key | What |
| --- | --- |
| `classify` | Rules in order; the first that fits wins. `match` with `*` (one folder), `{name}` (one, kept) and `**` (any number), then `kind` or `skip: true` |
| `kinds` | `id`, `label`, `dot`, and `capture`: the folder, file and text of a new item |
| `statuses` | Of missions, in order: `active`, `draft`, `on-hold`, `complete` |
| `stale` | Days until something counts as old; only for `GET /api/items?view=stale` |

The folders that are read are fixed. A mistake brings the built-in rules back and is shown in the Library.

## views.yaml

`apps/control-plane/views.yaml` in the core only names the views of `GET /api/items?view=…` and of old `/library?view=…` addresses. There is nothing to set.

## Environment variables

Set them where the program starts: the shell or your user's environment for the dashboard (an edited `start.bat` or `start.sh` is refused), `~/.claude/settings.json`
`env` for the hooks. Dodd doesn't load `.env`: a script of a job or pack reads it itself.

### Where things are

| Variable | Default | What |
| --- | --- | --- |
| `DODD_HOME` | set by `start.bat` | The workspace |
| `DODD_CORE` | `../dodd-core` | The core that the launchers start |
| `DODD_DASHBOARD_PORT` | 38472 | The dashboard's port; `--port` goes before it |
| `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `AGY_HOME` | `~/.claude`, `~/.codex`, `~/.gemini` | Where sessions are. More places: `agentHomes` in `machine.yaml` |
| `DODD_CLAUDE_BIN`, `DODD_CODEX_BIN` | `claude`, `codex` | The programs for agent jobs |
| `DODD_FS_ROOTS` | none | More folders that the folder picker may show |
| `DODD_DIST_DIR` | `.next`; on another port `.next-port-<port>` | The build folder of a clone |

### Behaviour

| Variable | Default | What |
| --- | --- | --- |
| `DODD_SCHEDULER=0` | on | No scheduled jobs; **Run now** still works |
| `DODD_SUPERVISOR=0` | on | No supervisor: the scheduler runs inside the dashboard |
| `DODD_MCP_HTTP=0`, `DODD_MCP_PORT` | on, the dashboard's port + 2 | No shared tool server; its port. With a port that can't be used Dodd runs without that server, and the start, `dodd status` and `dodd logs` say why |
| `DODD_WIDGET=0` | on | No widget on Windows |
| `DODD_NO_BROWSER=1` | off | `dodd open` prints the address only |
| `DODD_TRUSTED_HOSTS` | none | More names for this computer, such as `dash.dodd` ([Safety rails](architecture.md#safety-rails)) |
| `DODD_ALLOW_REMOTE_WRITES=1` | off | **Turns off the check of writes.** Only for a network you trust |
| `DODD_CSP`, `DODD_CSP_EXTRA` | `report-only` | `enforce` or `off`; more sources of scripts |
| `DODD_GH_ACCOUNTS` | none | Which `gh` account for which owner: `dodd-zone=me-personal` |
| `DODD_ACTOR` | by the tool | The name on activity. The shared tool server ignores it and uses the calling program's name |
| `DODD_DASHBOARD_URL` | `http://127.0.0.1:38472` | Where a tool server that you start yourself reads the brief |
| `DODD_PERF=1`, `LOG_LEVEL` | off, `info` | Times of loads; `debug`, `info`, `warn`, `error` |

The hooks' switches are in [lessons.md](lessons.md#the-hooks); also `DODD_PRESENCE=0` ([who is working](tasks-and-mcp.md#who-is-working-now)),
`DODD_NOTICES=0` ([notices](tasks-and-mcp.md#notices)) and `DODD_VERIFY_ON_STOP=0` (no Worktrees pack checks at the end of a turn).

### What a started program gets

A program that Dodd starts gets the environment without the secrets that are not its own:

| Program | Secrets it gets |
| --- | --- |
| Dashboard, scheduler, updater | What an installed module names, what `dodd.config.yaml` lists, what a feed or trigger in `.dodd/machine.yaml` uses, and the names of the agent programs, git, gh and pnpm |
| MCP server | What a pack with tools declares; git's and gh's |
| A job | [Its own](jobs.md#what-a-job-gets-from-the-environment) |
| A pack's service or dashboard extension | What its module names |
| git, gh, pnpm | Their sign-in, and what their settings name: `.gitconfig` with its included files, the repository's own settings, hooks, `.npmrc` |
| What opens the browser, PowerShell, `ps` and the like | None |

- Dodd looks for these names in the module folders that it loads, links included, and in each program's own settings files.
- **When Dodd can't know, it hands the names on.** If one of these places can't be read or understood, or a pack holds more than 5000 files, the other names go
  through too, and a line in the log says why. What a module declares in `requires.secrets` always counts.
- Dodd's own names (`DODD_SERVICE_...`, `DODD_MCP_...` and the like) never go to a job, a module or a pack's tool, also when they are declared or listed.
- The role's log in `.dodd/logs` names what was kept back, and so does the window when git, gh or a script of Dodd fails.
- With `dodd start` the scheduler and the MCP server are processes of their own, so the dashboard itself runs with `DODD_SCHEDULER=0` and `DODD_MCP_HTTP=0`. What it starts
  (an update, a restart, a job) gets these two only when you set them yourself.
- A command that you type yourself (`dodd <pack command>`, a wrapped status line) runs in the environment of your shell.
- On Windows a program that Dodd starts by its name (git, gh, pnpm, an agent, a job's `command`) comes from `PATH`, never from the folder it works in. For that Dodd sets
  `NoDefaultCurrentDirectoryInExePath` to `dodd`, also in an agent's session. A value that you set yourself stays. A command that you type, a pack's service, tool or launcher, and
  what a job's command starts in turn don't get it from Dodd.

In the core, programs start through `packages/core-lib/src/child-process.mjs`; `ops/scripts/child-process.selftest.mjs` fails for a file that starts them another way.

### The optional MCP bridge

`DODD_MCP_BRIDGE=1` makes the dashboard on port 38472, and no other, offer one outside MCP server on `127.0.0.1:38475`: `DODD_MCP_BRIDGE_URL` (HTTPS),
`DODD_MCP_BRIDGE_TOKEN` (what your agents send), `DODD_MCP_BRIDGE_HEADERS` (JSON, what the outside server gets), `DODD_MCP_BRIDGE_PORT`. The URL, token and
headers are all needed. Keep the token and headers out of tracked files.

### Leak scan

| Variable | What |
| --- | --- |
| `LEAK_SCAN_DENYLIST`, `LEAK_SCAN_DENYLIST_FILE` | Your private words, or the full path of a file with them |
| `LEAK_SCAN_DENYLIST_MIN_TERMS` | For the maintainers' council: how many words the file must have, so that a cut-off file is noticed |
| `LEAK_SCAN_SHOW=1` | Shows the words found; else they are masked |
| `LEAK_SCAN_IDENTITY=0` | Doesn't look for this computer's own names |

### Tests

`DODD_SELFTEST_TIMEOUT_MS` (900000) and `DODD_SELFTEST_CONCURRENCY` limit the parallel test runners. Tests see few of your other `DODD_*`
settings (`packages/core-lib/src/test-env.mjs`).

## .claude/settings.json (workspace)

Names the plugin marketplaces, with full paths, and which plugins are on. The core's is `<core>/.claude-plugin/marketplace.json`. What is only for you goes into
`.claude/settings.local.json`.

### Agent settings for Dodd Improve

```yaml
jobs:
  dodd-improve-weekly:
    enabled: true
    agent:
      harness: claude-code        # or codex
      model: default
      reasoningEffort: medium
      promptFile: prompts/dodd-improve-weekly.md     # optional, in the workspace
```

A prompt of your own must produce the same report, with its frontmatter and candidate blocks.
