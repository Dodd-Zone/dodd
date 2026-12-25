# Modules and packs

A **module** is the unit Dodd is assembled from: a folder with a
`dodd.module.yaml` manifest, an optional `jobs/` folder, and optional dashboard
declarations. A **pack** is a set of modules plus a Claude Code plugin and a
CLAUDE fragment, kept outside the core because it is specific to one org.

## Discovery

The scheduler and the dashboard scan the same roots:

- `<core>/modules/`, always;
- each folder in `dodd.config.yaml` `moduleRoots`, relative to the workspace.

A module folder's name must equal its manifest `name`. If two roots have a module
with the same name, the first one wins and the other is reported.

Discovery happens when the dashboard starts. A new module, or a change to
`moduleRoots`, needs a restart. Edits to an existing manifest's `contributes`
block are picked up within a few seconds.

Problems show on System > Jobs as invalid config:

- a bad manifest;
- a job using a capability its module did not declare;
- a misplaced job folder.

A mistake in a `contributes` entry rejects only that entry, never the module's
jobs.

## dodd.module.yaml

Schema: `packages/job-config/src/modules.ts`.

```yaml
name: inbound
description: Fills the dashboard's Inbound caches.
version: "1"                      # optional
config:                           # values the module reads; set in dodd.config.yaml modules.inbound.config
  jiraSite: { required: true, description: "Jira cloud host" }
  calendarDays: { description: "Days ahead", default: 7 }
requires:
  secrets: [JIRA_EMAIL, JIRA_API_TOKEN]       # documentation only: names the .env keys its scripts read
  capabilities: [slack.read_channel]          # every capability a job here may use
  core: ">=0.3.0"                             # optional: cores this module works with (shipping.md, "Packs and core versions")
contributes:
  inbound: [...]
  overview: [...]
  attention: [...]
```

### contributes.inbound

A source of Inbound, or of System > Jobs, below the list (`page: pulse`).

| Key | Meaning |
| --- | --- |
| `id` | Lower-case id, also its value in Inbound's `?source=` (and in the older `?tab=`). |
| `label` | The source's name: its group and its choice in the filter Source on Inbound. |
| `order` | Sort order (the core uses 10, 20, 30, 40). |
| `reader` | How rows are read: `provider` (the module's dashboard provider, from an installed pack), `gh-search` (live GitHub searches), `rows-file` (a cache file). |
| `cache` | For file readers: a path under `.dodd/cache/`. |
| `renderer` | Table to draw: `provider` or `github`. |
| `producer` | The job that writes the cache, named in empty and stale messages. |
| `staleAfterHours` | When the data counts as stale (default 6). |
| `page` | `inbound` (default) or `pulse`, for health data. A source a pack page lists (`contributes.pages`) shows there instead. |
| `feed` | Optional flag for the combined feed. |

A `rows-file` cache is `{ "fetchedAt": "<iso>", "rows": [...] }`. Its producer may
write a `<cache>.status.json` beside it saying whether the fetch was ok, off or
failed. The dashboard shows that state.

### contributes.overview

A card of the former start page. The dashboard still checks the entry, but no page draws it: Overview (`/`) has no source
cards, and the records are on Inbound or the pack's page. The pack's open row in System > Versions and
updates names such cards, and those of `today: true`, so that its author can take them out.

| Key | Meaning |
| --- | --- |
| `id`, `title`, `order` | Identity and placement. The core tiles sit at 5, 10, 20, 50 and 60. |
| `tile` | Renderer: `tickets`, `upcoming`. |
| `source` | An inbound source id the tile reads. |
| `cache` | Accepted so an old module still parses; no tile reads it. |
| `emptyText` | What to show when there is nothing. |
| `action` | `{label, href}` link in the tile header. |

The core no longer ships the `ci-health` tile, the `teamcity-builds` reader or the `ci-tree`
renderer. A module that still declares one is not dropped: the dashboard shows an
error line on that page saying the name was removed, and skips only that source or tile.

### contributes.attention

A rule of "Needs you" in the brief: `{id, rule, source}`. The rules the dashboard knows today:
`review-requests`, which counts pull requests awaiting your review in a
`gh-search` source.

Its notices stand in the brief only (`GET /api/brief`), which a session reads at its start.
No page of the dashboard lists them; the pull requests themselves are rows of Inbound.

### Package snapshots

An installed package can publish a dashboard page without declaring an Inbound source:

```yaml
contributes:
  pages:
    - { id: reviews, label: Review queue, snapshot: true, today: true }
```

A producer in the package writes UTF-8 JSON atomically to
`.dodd/cache/pack-pages/<module-name>/reviews.json` in the workspace:

```json
{"html":"<h2>Review queue</h2><p>Two requests await review.</p>","summary":"2 pull requests await review"}
```

The dashboard lists the page under **Pages** on the pack's About record (System > Versions and
updates). Its HTML fragment supports custom layout, embedded CSS
and data images in a sandboxed frame. Scripts, forms and requests to other addresses are disabled. The frame is as high as the
document, and text without a colour of its own has the dashboard's. A link to a page of Dodd (`/tasks`) opens in the dashboard,
an `https` link in a new tab. `today: true` and the optional plain-text
`summary` are accepted but shown nowhere since Overview replaced the start page's cards. The dashboard
reads the last published snapshot on each server render and on Reload, and says how old the file is. A missing file gives a waiting state;
malformed or oversized files (over 1 MiB) give a read error. The package owns refresh timing
and can include a timestamp or freshness message. Source-based pages continue to use
`sources` and the dashboard's shared tables. Choose one mode per page.

### contributes.pages

A page of the module's pack (core 0.12.0+), at `/packs/<pack>/<id>`, listed under
**Pages** on the pack's About record (System > Versions and updates). It shows the module sources it lists, drawn as on System, or a
snapshot. What stands there in each state is in [dashboard/pack-pages.md](dashboard/pack-pages.md).

| Key | Meaning |
| --- | --- |
| `id` | Lower-case id, the page's URL segment (`about` is taken). |
| `label` | The page's name where it is listed, its tab beside the pack's other pages, and its heading. |
| `order` | Sort order within the pack. |
| `description` | A line under the heading. |
| `sources` | `contributes.inbound` source ids to show. Each leaves the page it would otherwise be on (Inbound, or System > Jobs). |

A core older than 0.12.0 reports "unknown contribution 'pages'" and keeps those
sources where they were, so a pack can add `pages` without raising
`requires.core` (which would skip the module, jobs and all, on an older core).

Reader, renderer, tile and rule names are defined in the dashboard
(`apps/control-plane/lib/inbound-registry.ts`, `lib/overview-registry.ts`). A
module picks from them and cannot add new ones. A new kind of table or tile is a
core change.

## A pack

The [GitHub pack](https://github.com/Dodd-Zone/dodd-pack-github) owns the GitHub reader
and attention callback. Unpack a built release under `<org>/packages/dodd-pack-github`
or another persistent directory, run
`node <github-pack>/dist/install.mjs --workspace <workspace>`, and restart the dashboard.
Its optional `github-reviews` page publishes a review snapshot.
The pack README documents installation and the refresh command.

A pack is a folder of module folders in its own repository, pointed to by `moduleRoots`.

Install optional workflow packs into the workspaces that use them. The GitHub
pack supplies upstream watch. Worktree monitoring, workspace auto-commit and the
Windows health widget have separate packs (`packages/core-lib/src/pack-catalog.json`
names each one's repository). A pack keeps its job identifiers, run state and
workspace settings when it is moved or updated.

Scheduled Node jobs receive `DODD_CORE_ROOT` and `DODD_WORKSPACE_ROOT` as absolute
paths. Pack jobs can use the former to call installed core utilities.

For an optional desktop integration, a module can declare
`dashboardStartup: { version: 1, entry: start.cjs }`. The entry stays inside
the module and exports `startDashboard({ coreRoot, workspace, port, moduleRoot,
platform, node, env })`. The dashboard calls it once per process with bridge
credentials removed from the provided environment. On Windows a module can also
declare `stopEntry`, a PowerShell script within that module. A core upgrade runs
it, and so does a deliberate dashboard stop: the stock launcher after a stop signal
or the supervisor's stop, and `stop-running` after it freed a port that was serving
(a port nothing listened on is a no-op; so is a workspace whose stock dashboard
listens on another port). A crash does not run it. Each caller supplies `-Workspace <absolute workspace path>` and sets `DODD_HOME`
to the same path. Stop only the extension processes for that workspace. A script
using `[CmdletBinding()]` must declare a `Workspace` parameter in its `param()`
block. A plain script can receive the flag and path in `$args`, or bind the path
with `param([string]$Workspace)`.

An inbound integration pack (an issue tracker, a chat, a calendar) runs its own
cache job and supplies the table of its Inbound source.

For a cache-based provider, use `reader: rows-file` and `renderer: provider`.
Implement synchronous `presentRows(id, source)` in place of `readSource` and
`cachedSource`. Core reads the cache and attaches fetch and archive state.
The presenter returns its rows and validated table. Tables may set `order: source`
to keep the rows in source order and `note` for a plain-text note.

### Scoped action handles

The core can bind a registered action to a server-side pack adapter through
`bindActionGrant` from `@dodd/core-lib/actions`. The host selects the action,
binds it to a workspace and supplies a function that reads the current grant.
For `task.get`, the workspace identity is the host's resolved content directory.
A grant identifies its principal, workspace, permitted action IDs and exact
task project keys. Discovery checks the action grant. Invocation checks it again
and verifies project scope against the task snapshot before returning data or
checking the requested revision. An absent grant refuses the call. An unassigned
task, an unrelated project or a missing task yields the same scoped refusal.

The installed-pack fixture exercises this binding through the real pack gate.
The host binds the pack ID, version, installed artifact identity and the physical
content and state directories. It checks current install state and the explicit
project grant on discovery and invocation. A locked pack uses the identity the
gate checked against the lock. A lockless pack uses the same installed identity
calculation. A missing grant or an inaccessible task yields the same scoped
refusal. The host can supply the grant from the private workspace state file
`pack-grants.json`. A revision-checked writer updates it under a workspace lock.
The pack MCP dispatcher reads it on every request. Missing grants
provide no authority. Invalid, unreadable or foreign grant state denies this
action and leaves the other workspace stores independent. The store uses Git
to confirm the file is ignored in a Git workspace or that the workspace has
no Git repository. Without the executable, the grant path denies access.
The grant file is machine-bound and current private backups omit it. Older
cores can preserve the file as unknown private state in their backups.
The same file holds per-tool exposure grants for pack MCP tools (`readToolGrant`,
`writeToolGrant`): one entry per pack and tool name, bound to the pack ID, version and
installed artifact like the task read, and sharing its revision and lock. A tool is
exposed only by its own grant; a pack's `task.get` grant never exposes a tool.
`currentInstalledToolGrant` checks it against the current gate. The store starts empty
and is not restored from older backups.
Tool grants are read entry by entry: an invalid entry, a repeated pack and tool pair, or
more than 256 entries void only the tool grants concerned, never the `task.get` grants;
the next write keeps only the valid entries.

The owner manages these grants with `dodd pack-grant` (`node <core>/ops/scripts/dodd.mjs
pack-grant --ws <workspace> ...`):

| Command | Does |
| --- | --- |
| `list [--json]` | Each pack with tools or grants: installed state, the `task.get` projects and every tool's state and grant (`none`, `current`, or `stale` after an upgrade or a changed covered file). |
| `task <pack> --projects A,B` | Grant `task.get` for those project keys to the pack as installed now. |
| `tool <pack> <tool>` | Expose one MCP tool of the pack as installed now. The preview shows its description, flags a destructive tool and says whether the pack still needs its `task.get` grant. |
| `revoke-task <pack>`, `revoke-tool <pack> <tool>` | Remove that grant; works with the pack absent or off. |

Each change is a preview first. The preview prints the command that applies it, ending in
`--ws <workspace> ... --yes --confirm <token>`; the token binds the workspace, the grant
file's revision and exactly what the preview showed (the pack's version and installed artifact, the tool's descriptor, the
projects, which must not repeat). `--yes` without that token is refused, a token from
another workspace is refused, and so is a token after the grant file,
the pack or the tool changed: preview again. Revoking a grant that does not exist says
"nothing to revoke". A refused apply exits 1; a refused or previewed change writes nothing.

The file is the authority: what it holds is what the host honours. It is private
workspace state, not a tamper-proof store: installed pack code runs with the user's
privileges and could write it, as it could any workspace file, so grants scope host
actions for trusted code rather than sandbox it.
Installed executable packs run with local process privileges.
Protected effects require the review and execution gate before they can enter
the catalog. Provider actions, launch adapters and other existing effects can
migrate as their owners add scoped inputs and receipts.

### Dashboard providers

A trusted installed module can supply a versioned Node provider:

```yaml
dashboardProvider:
  version: 1
  entry: ../../dist/provider.cjs
contributes:
  inbound:
    - { id: example, label: Example, reader: provider, renderer: github }
  attention:
    - { id: reviews, rule: provider, source: example }
```

The entry is resolved relative to the module directory and must be a CommonJS file
inside the nearest package.json root. Bundle its runtime dependencies when distributing it.
It exports `version = 1` and `createDashboardProvider(context)`. Context contains
`workspace`, `cacheDir` and the module's effective `config`.

The returned object implements async `readSource(id)` and synchronous `cachedSource(id)`.
`cachedSource` never waits for a tool and answers `null` until something was read: Overview, Review and the menu then say that the
source isn't loaded yet, and never count it as empty. What was read has its `fetchedAt`, also when it holds no row.
Results have `rows` and `cached`, plus optional timestamps, errors and hints. Beside a plain
`error` a result may carry `detail`, the raw message behind it (a tool's output, at most 4,000
characters kept): the System and pack-page source sections show it as text in a collapsed Details
fold under the error, and Inbound shows it with the reason in its warning above the list. A source
with an `error` never reads as complete on Inbound: its group says "could not read" or "read in
part", and the count is "at least". Cached reads must avoid network calls. An optional `attention(id, source)` callback returns a notice,
a list of notices, or null. The host supplies the notice ID and source. Each notice in a
list carries its own `key` (letters, digits, `. _ : -`), which the host appends to the
rule's ID. The brief takes the 20 most severe; the rest become one row, "N more from <source>",
with the most severe hidden severity, linking to the pack page that shows the source (or
to the source on Inbound). A list may hold at most 200 notices; a longer list, a notice without a
key or a repeated key is reported as a failed check.

An optional `taskChips(tasks)` callback adds up to three chips to a task. The open task
shows them as text, at "State" in its details: the `title`, or the `label` where it has none.
A chip whose `label` is the task's branch is left out: the branch stands there already.
The rows of Tasks and of roadmaps don't show them. The callback receives
`{id, key, repo, branch, worktree, pr, status}` for each task and returns chips by task ID: `{label, tone?, icon?, title?}`, where `label` is at most
40 characters, `tone` is `ok`, `warn`, `danger` or `running`, `icon` is one of the host's chip
icons (`DASHBOARD_ICONS` in `@dodd/core-lib/dashboard-table`) and `title` says more than the label.
It is synchronous and must answer from a cache: it is called each time a task is opened or read
again, so a slow callback slows that. Chips for tasks it was not asked about are
dropped; a callback that throws or answers badly adds nothing. With the pack absent or off
there are no chips. See the dashboard provider types and the GitHub implementation for the
complete shapes.

Installing a provider grants it the same local execution trust as an installed Node job.
The host checks the entry path and contract and reports load failures through contribution
diagnostics. Failed source reads are displayed as errors. A missing optional package creates
no source. Restart after installing or rebuilding provider code.

#### Worktree facts

A row of a provider's source may carry `worktree`, facts about one git worktree
(`WorktreeFact` in `apps/control-plane/lib/dashboard-provider.ts`): `repo`, `project` (a
project key, name or alias, or null), `branch`, `path`, `changed`, `unpushed`, `merged`,
`removable`, `missing`, `task`, `session` and `changedAt`. The source result may carry
`worktreeFacts: { unread: [] }`: it says the rows carry facts, also when there are none,
and names in path-free sentences what could not be read. Without `fetchedAt`, rows or
reasons it means that there is no scan yet. An older host ignores both.

`GET /api/projects/<KEY>/worktrees?limit=<1-100>` (default 5) answers from the providers'
cached sources alone:

| Field | What it holds |
| --- | --- |
| `state` | `ok`; `off`: no source gives worktrees (when not every pack could be read, `unread` says so); `old`: a source with the id `worktrees` (or rows of type `worktree`) without facts; `waiting`: no scan yet |
| `rows` | `repo, branch, path, changed, unpushed, merged, removable, missing, changedAt`, `task` (`id, key, title, href`, or null), `usedBy` (`session, where, href`, or null) |
| `total`, `scannedAt`, `stale`, `more`, `unread` | all rows of the project; the oldest scan time; a stale source; the pack page; `{ source, reason }` for what could not be read |

A row belongs to the project its `project` names, never one guessed from its path. An
exact key wins; a name that two projects share belongs to neither, and those rows are
counted in `unread`. A row with a value of the wrong kind (`changedAt` and `fetchedAt`
are ISO times with nothing around them), or a row of type `worktree` without facts in a
source that gives them, is left out and counted. A failed source is named: as the pack's
list when its id is `worktrees` or its pack has given facts since the dashboard started,
else by its label, as one that may list worktrees. Beside a source with facts, an old one
and one without a scan are named too. `usedBy` is only a
session that works now (presence, the last 10 minutes): one in that checkout, else one that
pushed from it, else the one that made it unless it works in another listed worktree. Rows
in use come first, then those with changed files, then the rest, removable ones last.
A presence record of the wrong form is skipped and counted. When `unread` is not empty, an
empty `rows` does not mean that there are no worktrees.

### `contributes.services`

A module can register background services or launchers in `dodd.module.yaml` under `contributes.services`:

```yaml
contributes:
  services:
    - id: remote-access
      label: Remote access gateway
      order: 10
      check: node modules/remote-access/launch.mjs --workspace "{{workspace}}" --core "{{core}}" --check
      prepare: node modules/remote-access/build.mjs --workspace "{{workspace}}" --core "{{core}}"
      start: node modules/remote-access/launch.mjs --workspace "{{workspace}}" --core "{{core}}"
      cwd: module   # or workspace
```

`ops/scripts/pack-services.mjs` (`prepare`, `start`, `stop`, `list`) expands `{{workspace}}`, `{{core}}`, `{{module}}`, and `{{port}}` and records each service's PID and process creation time in `<workspace>/.dodd/services/<id>.json`. The update script stops, prepares, and restarts registered services alongside the dashboard. In a supervised start the supervisor runs each service as a `pack-<id>` role after the dashboard is ready and stops it with Dodd, and `start` leaves them to it (docs/architecture.md, "Processes"). Module manifests are read with the full YAML parser (flow mappings and block scalars included; the simple reader is only the fallback when dependencies are missing). `list`, `prepare` and `start` print each service declaration they leave out on stderr (`skipped: ...`): an entry that is not a mapping with `id` and `start`, a bad or repeated id, an unreadable manifest, or an undeclared service in a contract pack. They skip a contract pack that the pack host holds, and in an active contract pack every service the manifest does not declare as an active `service` contribution (see "Module discovery uses the pack host"); `stop` still stops every recorded service.

On Windows, the start command runs in a hidden CMD process that can outlive the Dodd launcher. Stop verifies that CMD's creation time and follows parent links only to processes that started at or after their parent. On macOS and Linux, stop verifies the leader before signalling its process group. If a service fails during startup, Dodd uses the same identity checks to roll back its launches.

If the recorded PID has exited or been reused before shutdown begins, stop reports `stale`, removes the state file and leaves any remaining processes alone. If an older state file has a live PID but lacks a creation time, stop reports `unverified` and keeps the file. Use the pack's own shutdown procedure for a service in this state. A subsequent stop clears its state once the recorded PID has exited.

```
my-pack/
  modules/                   module folders, as above
  plugin/                    a Claude Code plugin: skills/, agents/, .claude-plugin/plugin.json
  .claude-plugin/marketplace.json   serves plugin/
  CLAUDE.fragment.md         instructions added to a workspace's CLAUDE.md
  .env.example               the pack's own .env keys
  leak-denylist.txt          optional: org terms the core leak scan must reject
  package.json               if its scripts have dependencies
  dodd.pack.yaml             optional: how the dashboard names the pack
```

**In the dashboard** (core 0.12.0+), each pack has an **About** record in System >
Versions and updates (`/system?tab=versions&pack=<id>`: its version and release, the
pages its modules declare in `contributes.pages`, their jobs with the last run, and,
folded, its folder and its modules, with their config values and the secrets they name,
by name only). The pack's folder is the nearest one above a module root with a
`dodd.pack.yaml` or a `package.json`. `dodd.pack.yaml` may set `id` (the URL segment;
default: the folder name, so keep it fixed once links use it), `label` (the pack's name
in the dashboard; default: the `package.json` name) and `description`.

A pack's checkout goes in the org folder's `packages/` (`<org>/packages/my-pack`;
see [setup.md](setup.md)). To install it in a workspace:

1. Add `../packages/my-pack/modules` to `moduleRoots`.
2. Add `@../packages/my-pack/CLAUDE.fragment.md` to the workspace `CLAUDE.md`,
   after the core import.
3. Add its marketplace to `.claude/settings.json` (absolute path) and enable its
   plugin.
4. Set its module config and capabilities in `dodd.config.yaml`, and its keys
   in `.env`.
5. Restart the dashboard.

Its skills and agents are named `<pack-plugin>:<name>`. Its fragment adds them to
the agents table in the workspace instructions.

**Releases and upgrade steps.** A versioned pack (its own `package.json` version
and `v<version>` tags) follows the core's changelog convention
([shipping.md](shipping.md), "Upgrade notes for other installs"):
`CHANGELOG.md` with one-liners, and `changelog/<version>.md` per release with
`## Upgrade steps` (Before, Automatic, After, Optional, Verify, or `None.`),
collected as fragments in `changelog/unreleased/` until the release. The core's
`upgrade.mjs` reads each pack release's `changelog/<v>.md` at the pack's target
tag and prints its steps under "Do these by hand", labelled `<pack> <version>`;
a release without the file falls back to the `### Upgrade notes` block of the
pack's CHANGELOG section. A pack that copies the core's release script gets the
`--prepare` refusal without steps; a personal pack adopts the convention just by
writing the files.

### Remove a pack

1. In `dodd.config.yaml`, delete the pack's line from `moduleRoots`, then restart the
   dashboard. Its jobs, pages and services stop loading. If the pack runs a supervised
   service, switching the pack Off first (its switch on System > Versions and updates) stops it cleanly.
2. Delete `packOverrides.<id>` from `.dodd/machine.yaml` if it is there. Switching a pack
   Off writes `enabled: false` under that key and removing the pack does not clear it.
   Left behind, it is a warning, not an error: `doctor.mjs` shows "pack override" and
   System > Versions and updates shows a note, each naming the key. (Switching the pack On before you remove it
   also clears the key.) The key becomes an error again, with the same fix, only when a
   folder without a pack manifest is still loaded: it could be the pack, so it is held until
   the key is gone.
3. If the workspace has `dodd.packs.lock.json`, delete the pack's entry under `packs` in
   that file: run `dodd packs lock --preview --remove <id>`, then the `--write` command it
   prints ([Writing the lock](#writing-the-lock)). An entry left behind that records the
   pack's `modules` is a note ("not installed here"). An entry without `modules` is not:
   with no pack folder declaring the id it reports `packs:identity` and holds every folder
   that has no pack manifest. If such a folder is there, the preview prints no `--write` command
   (`identity-uncertain`): delete that entry under `packs` in `dodd.packs.lock.json` by hand.

What stays behind, so that installing the pack again finds everything as it was: its
settings in `dodd.config.yaml`, caches, the `.dodd/packs/<id>/` folder, run state and
job history. Delete those by hand to remove them; nothing does it for you. The pack's own
folder (outside the workspace) is not touched either.

## Rules for the core

The core must never contain org or personal values: no emails, tokens, personal
paths, org names, or internal hosts.

- Values go in module config (`{{config.x}}`), `identity`, or `.env`.
- Org-specific modules go in a pack.

`node ops/scripts/leak-scan.mjs` checks this. It reads a denylist from:

- `LEAK_SCAN_DENYLIST`;
- the file named by `LEAK_SCAN_DENYLIST_FILE`;
- `leak-denylist.txt` in each pack under the org folder's `packages/`
  (`../packages/<pack>/`);
- when the core checkout is a linked git worktree (a `.wt/dodd-core/<slug>`
  worktree of the dev clone, say), the same place beside its main checkout,
  found through `git rev-parse --git-common-dir`.

With no denylist it runs the generic rules only and prints a warning on stderr
naming where it looked; set `LEAK_SCAN_DENYLIST_FILE` to a pack's
`leak-denylist.txt` then. With `--require-denylist` it fails when no denylist is
found, as in CI.

### Provider presentation

A `dashboardProvider` may return a version 1 `table` beside a source result. The table is JSON data: `columns`, `filters`, an `empty` message and per-row `items` containing a group, sort key, filter ids and cells (`text`, `link`, `chip` or `age`). A chip may have a `tone`: `ok`, `warn`, `danger` or, for something that is still going on, `running`. The installed package owns those presentation choices. Core validates the shape, URL schemes, row coverage and filter ids, then draws the items as the rows of its lists: the `fill` column (else the first) is the row's title, the next eight at most its cells, and what has no room in the row stands in its open record. Archive actions, keyboard navigation, responsive layout and row selection remain host behavior. Providers do not send React components or HTML across the boundary.

Keep the Inbound source ID, row keys and filter IDs stable across provider updates. Inbound uses the declared source ID and row key for archive entries, and the source ID and filter ID in saved `/inbound?tab=…&filter=…` links. A later activity timestamp can bring an archived row back with the same key.

### Inbound identity and actions

The Inbound contract is `@dodd/core-lib/inbound-contract` (selftest: `node packages/core-lib/src/inbound-contract.selftest.mjs`). It is pure, with no Node built-ins, so client code and a pack may import it or copy its rules. The path and existence helpers (`packCachePath`, `packStateFile`, `detectInboundState`) are in `@dodd/core-lib/inbound-state`, for server code and scripts.

- **Row identity.** A row's ID is `<source id>:<row key>`, the same string the archive already uses, so entries archived before this contract keep matching. A source ID has no `:`; a row key may (1 to 500 characters, no control characters).
- **Decision requests.** A provider marks a row as an explicit request for the owner's decision with `decision: { kind, label? }` (`kind` is lower-case letters, digits and `-`). The Review key of that request is `inbound:<row ID>`: one record with one identity in Inbound and Review. A row without a valid `decision`, including every row from a provider written before this field, stays routine and appears in Inbound only.
- **What the host does with a row.** For every source it reads, the dashboard sets the row's `id` (never taken from the provider) and keeps `decision` only when it is well formed. A row with a key that is not usable has no `id` and no `decision`: it is shown, but cannot be archived. `/api/inbound` returns both fields.
- **Who owns what.** This follows the state map in `packages/core-lib/src/state-layout.mjs`. The pack owns its cache, a file the source declares relative to `.dodd/cache`: the map keeps pack caches there as legacy, rebuildable and not backed up. A pack's new local state goes to `.dodd/packs/<pack id>/` (`packStateFile` in `inbound-state`). The host owns `.dodd/inbound/archive.json`, which the map lists as the legacy `inbound/` entry (durable, backed up, proposed target `packs/inbound/`); the host never writes into a pack's cache or folder, and a pack never writes host state. A path with a drive, an absolute start or a `..` segment is refused, so a pack path cannot name host state. The selftest checks both paths against the map.
- **Existing installs and migration.** Nothing moves in this contract. A row's ID is its archive key, so entries in an existing `.dodd/inbound/archive.json` keep matching; a source's declared `cache` keeps resolving under `.dodd/cache`; saved `/inbound?tab=&filter=` links keep working; row keys stay as the provider wrote them. `detectInboundState(stateDir, cacheFiles)` finds an existing install by existence only: the archive file, and which declared cache files are present. A provider written before the `decision` field is read as routine. Moving the archive or a cache to `packs/<id>/` later is a migration owned by that change, which reads the old path as a fallback until the migration has run.
- **Saved links.** `/inbound?tab=<source id>&filter=<filter id>` stays valid: it is answered as `?source=<source id>&filter=<filter id>`. The first `tab` and `filter` win, an unknown source lists nothing and the page says that Source has no such value, and other query keys are ignored, not rejected. A source that a pack page lists is not on Inbound: its link redirects to that page with its `tab` and `filter`. Whatever page later hosts Inbound must keep these links working with their query.
- **Outward actions.** An action that changes something outside Dodd declares `{ owner, repo, account }` before the owner approves it. Immediately before it runs, the caller reads the account and repository that would actually be used and passes both to `checkOutwardTarget`. An account or repository that cannot be read now is a refusal. Logins and names compare case-insensitively.
  `@dodd/core-lib/outward-action` does this for a GitHub action: `ghActingTarget({ owner, repo })` returns the environment the action will run with (the account `DODD_GH_ACCOUNTS` maps the owner to, else gh's active account, with nothing pinned to the declared account) and a `resolve()` that reads the acting login and the repository's current full name through that same environment. `runOutwardAction({ declared, resolve, execute })` resolves once, checks, and only then calls `execute` once with the verified owner and repository, which it must use. A renamed or transferred repository, a switched gh account, an edited mapping or an unreadable lookup each refuse the action and send nothing. Selftest: `node packages/core-lib/src/outward-action.selftest.mjs`, with a fake `gh` and a fake write.

A chip cell may name an `icon` from the host's chip icons, drawn where a chip stands in a record. A column's `mono`, `dim` and `optional` are still accepted and change nothing. Any cell may carry a `title` (at most 500 characters), its tooltip: a cell that shows a shortened value, such as a path's last folders, keeps the whole value there.

On a pack page `?tab=<source id>&filter=<filter id>` shows that source alone with that filter; the page reads them as Inbound does. Under System > Jobs only `filter` applies to the sources, because `tab` is the page's own. A source whose read failed part-way says so above the rows it returned, with its error and the provider's `detail` folded under it (on Inbound in the warning above the list, and its group says "read in part").

An item may carry a `detail`, which the host draws in the row's open record, beside the list (a sheet at 1240px and below, a full page on a phone). Columns that had no room in the row, and links that the detail lacks, are added to its facts. A detail is data only:

| Key | What | Limit |
| --- | --- | --- |
| `title`, `meta` | the inspector heading and the line under it | 200, 300 characters |
| `facts` | `{label, cells}`: a label and cells, as in the table | 24 facts, 8 cells, 500 characters a cell |
| `blocks` | `{heading, text, mono?}`: plain text; `mono` keeps line breaks in the code face | 8 blocks, 4,000 characters each |
| `commands` | `{label, text}`: one line each, shown with a Copy button. The page never runs them | 3 commands, 500 characters |
| `note` | a closing line | 600 characters |

Unknown keys, unsafe links, multi-line commands, unknown icons and anything over a limit make the table invalid, as for any other shape error. A pack that sends `detail`, attention lists or `taskChips` sets `host.core` to a core that has them (v0.50 or later); an older core rejects the table. The tone `running` came after v0.65: a core up to v0.65 rejects a table with it, so a pack that sends it needs a later one in `host.core`.

## Pack host contract (v0.50, fixture stage)

`@dodd/core-lib/pack-host` (`packages/core-lib/src/pack-host.mjs`) reads and checks the
portable pack manifest (`schema: dodd.pack/1`) and the tracked `dodd.packs.lock.json`
(`schema: dodd.packs.lock/1` or `/2`), verifies artifact identity (sha256 and size), checks a
manifest against the host (pack API, tested core range, platform, required capabilities)
and resolves dependencies: ordering, required and optional gaps, cycles, and the state of
each pack (`active`, `disabled`, `incompatible` or `broken`) with a reason code. It is
pure: it fetches, installs, activates and reads nothing from the machine. The lock holds
no paths, credentials or private overrides.
Selftest: `node packages/core-lib/src/pack-host.selftest.mjs`.

### Lock schema `dodd.packs.lock/2`

The reader accepts `/1` and `/2`; the writer (`stringifyPacksLock`) writes `/2`. Any other
schema, including a later one, makes the lock invalid, and every pack folder is held. A
`/2` entry has these keys, in this order, and no others (no `x-` extensions). A repeated JSON
key is refused in a `/2` lock, and a repeated top-level key (a second `schema`) in any lock:

| Key | Rule |
| --- | --- |
| `version` | `x.y.z`. The release tag is always `v<version>` and is not stored. |
| `source` | A key of `TRUSTED_SOURCES` (only `dodd-zone`, the `Dodd-Zone` GitHub owner), or `local`. |
| `repo` | Release entries only: a bare repository name, no owner, path, URL or `.git` ending. |
| `commit` | The 40-character commit the tag points at. Required for a release; an adopted entry may record it. |
| `origin` | `release` (checked against a trusted repo at its tag) needs a trusted `source`; `adopted` (the owner confirmed a hash of the installed bytes) needs `source: local`. |
| `modules` | Required, may be `[]`: every module name the pack contributes, sorted. |
| `artifact` | The installed identity, as in `/1`. |
| `enabled` | Written only when `false`, as in `/1`. |

`TRUSTED_SOURCES` is code: no configuration key, environment variable or lock field adds a
source. A `/1` entry reads as `origin: "unknown"` and the gate treats it as before. The
writer refuses to write it as `/2` until it has been checked or adopted. A `/1` lock object
is serialized back as `/1`, so an existing file round-trips; the writer refuses when that would
drop an entry's `repo`, `commit` or `origin`. An older core that meets a `/2`
lock holds every pack (fail closed). `gatePacks({ lockFile })` checks a lock at another
path instead of the workspace's, which is how the updater tries a candidate lock. A
relative path is inside the workspace, and a named lock that does not exist is invalid, so
every pack is held. `lockFile` is for trusted callers in the core (the updater): it is never
taken from a request, a configuration value or a pack.

### Planning the lock: `dodd packs`

`dodd packs` (`node <core>/ops/scripts/dodd.mjs packs ... --ws <workspace>`, or
`node <core>/ops/scripts/packs.mjs ... --ws <workspace>`) reads the installed packs through the
gate. These commands only read:

- `dodd packs status [--json]` lists each pack folder in `moduleRoots`: its id, version, state
  (with the gate's reason codes), modules, its pin in the lock, and whether it verifies as a
  release.
- `dodd packs lock --preview [--json] [--adopt <id>]... [--remove <id>]...` shows the lock a
  write would produce, one row per pack, the blockers and a plan id. The same workspace gives
  the same output byte for byte.

**Release provenance.** A pack is pinned as a release (`origin: release`) only when its folder
is exactly a trusted repository's tag (`ops/scripts/lib/pack-provenance.mjs`,
`verifyRelease`). Each check has a stable code:

| Code | The check that failed |
| --- | --- |
| `not-a-checkout` | The pack folder is the top of a Git checkout, or a worktree of a bare store. |
| `no-origin` | The checkout has an `origin` remote. |
| `untrusted-origin` | `origin` is `https://github.com/<owner>/<repo>`, `git@github.com:<owner>/<repo>` or `ssh://git@github.com/<owner>/<repo>` (`.git` optional), with an owner in `TRUSTED_SOURCES` (any case). A dotless SSH host alias counts only when `ssh -G <alias>` reports `hostname github.com`. |
| `tag-missing` | Tag `v<version>` exists. |
| `tag-not-on-main` | The tag's commit is on origin's `main` (fetched; nothing is fetched here). |
| `head-not-at-tag` | `HEAD` is that commit. |
| `tree-dirty` | The index lists exactly the commit's files; every one is in the folder with the commit's exact bytes (a checkout made with `core.autocrlf=true` fails); and nothing else is there, ignored files included, except a root `node_modules/` folder. |
| `manifest-mismatch` | `dodd.pack.yaml` at the tag is a valid `dodd.pack/1` manifest with the expected id, its version equals the tag and `package.json`'s, and it has no `artifact` key. |

User info in an origin URL (a token) never appears in output. The checks only read: every git call runs with
`GIT_OPTIONAL_LOCKS=0` (no index refresh) and with the folder's `core.fsmonitor` and untracked cache turned
off, and `git status` is not used, so no clean filter from the folder's configuration runs.

**Rows.** `add-release`, `add-adopted`, `update` (with what changes), `keep`, `carry` (pinned,
not installed here), `remove`, and four that a write cannot pass:

- `needs-adoption`: a contract pack that does not verify as a release. The row shows the
  folder, the failing check, the modules, the number of files the identity covers, and the
  hash it would pin. `--adopt <id>@<sha256 prefix>` (8 or more hex digits of the hash shown)
  confirms that hash for that one pack (owner decision Q70); there is no "adopt all", a bare
  `--adopt <id>` is refused (`adopt-needs-hash`), and a prefix the installed bytes do not have
  is refused (`adopt-hash-mismatch`). The `add-adopted` row, and every `update` row that pins
  new bytes, shows the same details again, so the hash written is the hash shown. The entry is
  written as `source: local`, `origin: adopted`, and the updater never moves it. A changed
  byte afterwards holds the pack (`artifact-mismatch`) until it is adopted again.
- `unpinned-legacy`: a folder without a contract manifest. It cannot be pinned; install its
  converted release. It does not block.
- `blocked`: a held, damaged or duplicate folder; an identity that cannot be computed
  (`linked-folder`, `too-many-files`, an unreadable file); a manifest with an `artifact` key;
  a `/1` pin that is not installed here and so cannot be checked (drop it with `--remove`);
  `--remove` of a pack that is installed; a tag that moved under a pinned version
  (`tag-moved`; with the pinned bytes still installed, the pin is kept with a warning); a
  release whose covered bytes differ from its pin at the same commit (`release-bytes-changed`:
  reinstall it from the tag, or confirm these bytes with `--adopt`, which pins them as local).
- An `--adopt` or `--remove` naming an unknown id, or `--adopt` of a pack that verifies.

A pack held only because the lock does not pin it yet (`not-locked`, `lock-version-mismatch`,
`artifact-mismatch`) is planned, and the row's `active` says it should be active once
written. A pack the owner turned off keeps `enabled: false` only when the existing entry
has it; the writer never reads `.dodd/machine.yaml`.

### Writing the lock

`dodd packs lock --write --expected-plan <planId> [--adopt <id>@<hash>]... [--remove <id>]...`
writes the plan the preview showed, with the same flags. Writing the lock is the owner's
confirmation: when an agent runs this command alone in its call, the Dodd plugin's guard asks
the user, and it blocks an agent's direct edit of `dodd.packs.lock.json`, as it blocks the pack
switch (it is a speed bump with the same gaps as that guard; in Codex, which can't ask, the
command is blocked too). The guard
also covers the pack trust record, `dodd.packs.trust.json` ([lessons.md](lessons.md), "The guard").

1. It takes `.dodd/updates/packs-write.lock` for the whole write, so a second writer is refused
   (`write-running`); a lock left by a process that is gone is taken over.
   It refuses while an update transaction is unfinished (`txn-pending`), when the plan id
   differs from `--expected-plan` (`plan-changed`: a pack, the lock or a flag changed since the
   preview), or when the plan has any blocker. Nothing is written then.
2. It saves the current lock bytes (or that there was none) in
   `.dodd/updates/selections/packs-write-before.json`. Only the last write is kept.
3. It writes `dodd.packs.lock.json` atomically.
4. It runs the gate. If a pack the plan called active is not active, it puts the old bytes
   back (or deletes the new file when there was no lock) and exits 1 (`not-active`).

**Restoring by hand.** If the put-back itself fails (`put-back-failed`), or the process stopped
between the write and the check, the previous lock is the `before` value in
`.dodd/updates/selections/packs-write-before.json`: write that text, exactly, to
`dodd.packs.lock.json`, or delete `dodd.packs.lock.json` when `before` is `null`. Then run
`dodd packs status` to see every pack's state.

The first lock in a workspace is always this explicit command; the updater never creates
one. A lock is optional. Without one, the gate checks ranges and identities but pins nothing.
`doctor` shows a `pack lock` row (none, its schema and pin count, or invalid). A pack held
only because the lock does not pin its bytes names `dodd packs lock --preview`.

### Trust a repository outside Dodd-Zone

Dodd trusts the `Dodd-Zone` repositories in its code. For a pack from someone else you can say
yourself: this GitHub repository may offer releases of this one pack.

**Trust installs nothing and updates nothing.** Dodd records it and shows it. Until updates from a
trusted repository come, you still install such a pack yourself and pin it by its hash (adoption, above).
Its lock entry stays `origin: adopted`, so an older core runs it too.

> A pack is code that runs with your rights. It can read your workspace, your files and your
> credentials. Dodd can check where a release comes from. It can't check what its code does.

1. **Look.** `dodd packs trust <owner>/<repo>` reads the repository and writes nothing. It shows:
   - the repository with GitHub's numeric ID, and whether it is private;
   - the pack's id, label, description and author;
   - the newest release that this core can run, with its commit;
   - a copy of this pack that is installed already, and where its Git origin says it is from;
   - what the pack adds (jobs, services, pages, agent tools, startup code) and asks for (secrets,
     capabilities, your tasks, other packs), as the pack declares it;
   - the licence, the changelog, whether GitHub attested the release, and how many npm packages it needs.
2. **Say yes.** The output ends with a plan id and the command that records it:
   `dodd packs trust <owner>/<repo> --write --expected-plan <planId>`. Dodd reads everything again
   and refuses if anything changed in between.
3. **Take it back.** `dodd packs untrust <id>` removes the record at once. An installed copy keeps
   running. With `--stop` the pack is also switched off; what it runs right now goes on until the
   next Dodd start.

Run `trust` again whenever you like. It says that nothing changed, or shows what is new, such as
more releases, and ends with a new plan. A release tag that the repository no longer has is shown as
gone. That is no refusal: authors withdraw a bad release this way, and nothing else is offered under
that version. Dodd keeps the commit it saw, and refuses the version if it comes back as another commit.

**Where you see it.** `dodd packs status` lists these packs under "Community packs", and doctor adds
the same line to the pack's row: `Community: <owner>/<repo>, trusted on <date>`. Dodd reads the Git
origin of each installed copy and tells three cases apart:

| The copy's origin | What you see |
| --- | --- |
| The repository you trust | `Community: <owner>/<repo>, trusted on <date>` |
| Another place | `This copy is from another place (<where>), not from <owner>/<repo>, which you trust for this id`. The copy is listed with the other packs. |
| None that Dodd can read, such as a copied folder | The first line, and that where the copy is from is not checked. |

The origin is what the copy says about itself. Dodd doesn't compare its files with the repository here.

**Private repositories** use the sign-in you already have: Git's for the files, and `gh auth login` or
`GH_TOKEN` for GitHub's answers. If your machine reaches GitHub through an SSH alias, add
`--url <alias>:<owner>/<repo>.git`. Never put a token in the address. Dodd refuses it.

**The file.** The records are in `dodd.packs.trust.json` in the workspace. Only these two commands
write it. Commit it as you do the lock.

```json
{
  "schema": "dodd.packs.trust/1",
  "packs": {
    "notes": {
      "repository": "acme/dodd-pack-notes",
      "repositoryId": 123456789,
      "trustedAt": "2026-01-31T12:00:00.000Z",
      "trustedBy": "octocat",
      "attested": true,
      "releases": { "1.0.0": "<the 40-character commit id>" }
    }
  }
}
```

`releases` holds every release tag Dodd has seen on the repository's default branch, so that a changed
one is noticed. `attested` says whether GitHub Actions built the confirmed release. A file with any
mistake grants nothing, for any pack. The error names the place and never repeats a value, because an
address could hold a token.

**What Dodd refuses.** Nothing is written then:

| Code | What it means |
| --- | --- |
| `pack-id-reserved` | The pack uses the id of a Dodd-Zone pack. |
| `pack-id-taken` | You trust another repository for this pack id. |
| `repository-taken` | You trust this repository for another pack id. |
| `dodd-zone-repository` | The repository is a Dodd-Zone one, which only Dodd's code can trust. |
| `repository-replaced` | GitHub's numeric ID is not the recorded one: the repository was deleted and made again, or someone else has the name now. |
| `repository-moved` | The repository has another name on GitHub now. With the new name the record is updated, because the numeric ID stays the same. |
| `release-changed` | A release tag points to another commit than Dodd saw before, or to no commit. |
| `attestation-lost`, `attestation-not-checked` | Earlier releases were attested by GitHub, and this one is not, or it could not be checked: `gh` is missing or not signed in, or GitHub did not answer. |
| `install-scripts` | The pack says that it, or a package it needs, runs a script or a hook file during installation. Such a script would run before you say yes, so Dodd never runs one. Or the pack has more npm packages of its own than the one in its root. Dodd can't check their scripts yet. |
| `packages-not-locked` | The pack needs npm packages that its own `pnpm-lock.yaml` does not pin by hash. |
| `no-release`, `no-compatible-release` | No tag `v<version>` is on the default branch, or no release runs on this core. |
| `url-credentials`, `url-mismatch` | The `--url` has sign-in data in it, or is another repository. |
| `release-unreadable` | A file is not what it seems: its name is another one on Windows or macOS, it is a link that leads out of the release or to a folder, or it is too large or has the wrong form to read. |
| `release-too-large` | The release has more than 5,000 files or 64 MB. |
| `repository-unreadable` | Dodd could not read the repository for a reason it has no name for. The text says what failed. |
| `trust-invalid` | The trust file has a mistake. If the mistake is an id that a Dodd-Zone pack took later, `dodd packs untrust <id>` repairs it. |
| `trust-too-large` | With this repository's releases the trust file would be larger than 1 MB, which Dodd does not read. |
| `plan-changed`, `write-running` | Something changed since you looked, or another write is running. |

A release that fails one of the checks in the table under "Release provenance" is refused with that code.

**What Dodd can't see.** It reads what a pack declares. A package that needs an install script without
saying so is not found here, because a lock file of pnpm 9 or later doesn't mark it. What the code does
when it runs isn't checked either.

While it reads, Dodd runs, installs and imports nothing from the repository. Git fetches it into a scratch
folder, its files are written without your Git filters and hooks, and the folder is removed at the end.

### Write your own pack

A pack you write yourself is a folder of modules with a contract manifest. It runs with or
without a lock. To pin it in a lock you confirm its hash once (adoption); it is never updated
from anywhere. `ops/scripts/fixtures/two-module-pack/` is a complete example with two modules.

1. **Lay out the folder** anywhere outside the workspace. Write it in a repository of its own and
   work in a worktree of that repository. `<org>/packages/my-pack` is the installed copy: once a
   `dodd.pack.yaml` is there, an agent no longer edits it ([lessons.md](lessons.md), "The guard").

   ```
   my-pack/
     dodd.pack.yaml
     package.json                         { "name": "my-pack", "version": "0.1.0", "private": true }
     modules/
       my-alpha/dodd.module.yaml          name: my-alpha
       my-alpha/jobs/alpha-digest/        config.yaml, run.mjs
       my-beta/dodd.module.yaml           name: my-beta, contributes.pages: [{ id: beta, label: Beta }]
   ```

2. **Declare every part it runs** in `dodd.pack.yaml` (see "Contributions map onto module
   parts"). The id is permanent: state folders, lock keys and grants use it. Set `host.core`
   to the core versions you tested. Leave out `artifact`.

   ```yaml
   schema: dodd.pack/1
   id: my-pack
   version: 0.1.0
   packApi: 1
   host:
     core: ">=0.52.0 <0.53.0"
   contributions:
     - { id: alpha-digest, type: job, entry: modules/my-alpha/jobs/alpha-digest/config.yaml }
     - { id: beta, type: page, entry: modules/my-beta/dodd.module.yaml }
   ```

3. **Add its modules root** to the workspace's `dodd.config.yaml`:

   ```yaml
   moduleRoots:
     - ../packages/my-pack/modules
   ```

4. **Check it:** `dodd packs status --ws <workspace>`. The pack is `active`, with both modules
   listed, and is "not a verified release" (it is not a `Dodd-Zone` tag). An undeclared part is
   a module error in System > Jobs.

5. **Pin it** (optional). `dodd packs lock --preview --ws <workspace>` lists it as
   `needs adoption`, with the file count and the hash. Confirm that hash and write:

   ```
   dodd packs lock --preview --adopt my-pack@<first 12 hex of the sha256 shown> --ws <workspace>
   dodd packs lock --write --expected-plan <planId> --adopt my-pack@<the same> --ws <workspace>
   ```

   The entry is `source: local`, `origin: adopted`. From now on, a changed byte in a covered
   file (the manifest, a contribution entry, a job folder, `files:`) holds the pack
   (`artifact-mismatch`) until you preview and adopt again. Once a workspace has a lock, a new
   pack is held (`not-locked`) until it is pinned.

6. **Turn it off and on** with its switch on System > Versions and updates, or with
   `packOverrides: { my-pack: { enabled: false } }` in `.dodd/machine.yaml`. Off keeps its
   configuration, state, history and pin, and the lock does not change.

A job that fails is a failed run, shown in its history like any other job. It does not change
what the gate loads or what the lock pins.

The planner is `planLock` in `ops/scripts/lib/pack-lock-plan.mjs` (pure).
`gatherPacks` in `packs.mjs` builds its input from the gate. Selftests:
`ops/scripts/pack-provenance.selftest.mjs`, `pack-lock-plan.selftest.mjs`,
`packs.selftest.mjs`. The two-module fixture pack is `ops/scripts/fixtures/two-module-pack/`.

### Contributions map onto module parts

A contract pack declares every part of its modules that the host runs as a manifest
contribution. Each contribution names the file that declares the part in `entry`, so the
installed identity a lock pins covers that file: the provider or startup file, a job's
`config.yaml`, or the module manifest. A `job` contribution also covers every file in its
job folder (the script, prompt, a `node_modules` folder and the rest) and the files its
`exec.args` name. Code a part loads from anywhere else is covered only when a contribution
lists it in `files:` (a file, or a folder for every file in it; no globs), such as a
service's program, the files a provider loads, or a shared folder a job imports from; up
to 64 paths, each inside the pack:

```yaml
  - { id: notes-sync, type: service, entry: modules/notes/dodd.module.yaml, files: [modules/notes/dist/] }
```

`@dodd/core-lib/pack-contributions`
(`mapModuleParts`, `applyModuleParts`) decides which parts of a module load:

| Module part | Contribution `type` | Matched by |
| --- | --- | --- |
| `dashboardProvider` | `provider` | `entry` is the provider file |
| `dashboardStartup` | `startup` | `entry` is the startup file |
| job folder `jobs/<name>/` | `job` | `entry` is `jobs/<name>/config.yaml` |
| `contributes.pages[]` | `page` | `id` is the page id; `entry` is the module's `dodd.module.yaml` |
| `contributes.services[]` | `service` | `id` is the service id; `entry` is the module's `dodd.module.yaml` |

A `command` contribution is not a module part; it belongs to the pack (see "Pack commands").

```yaml
contributions:
  - { id: notes-digest, type: job, entry: modules/notes/jobs/notes-digest/config.yaml }
  - { id: notes, type: page, entry: modules/notes/dodd.module.yaml }
  - { id: charts, type: page, entry: modules/notes/dodd.module.yaml, needs: [charts-pack] }
```

A part with no matching contribution, or whose contribution is off because an optional
dependency it `needs` is missing, does not load. An undeclared part is a module error, one per
part (System > Jobs lists each); a part that is off because an optional pack is missing is
the pack working as declared, so it is a note ("page 'charts' is off: optional pack
'charts-pack' is not installed"), shown with the pack notes on System > Versions and updates.
A pack that is held loads nothing. Contribution ids are unique across all types in a pack,
so a page and a service cannot share an id; the report says so when they clash. A provider,
startup or job file may be declared once.
Folders without a contract manifest are not mapped. `inbound`, `overview` and `attention`
declarations have no contribution type yet and load with their module. The `startup`
type is new in this core; a core without it reports a manifest that uses it as invalid, so a
pack that declares `startup` sets `host.core` to this release or later.
The fixture pack is `packages/core-lib/src/fixtures/contract-pack/`.
Selftest: `node packages/core-lib/src/pack-contributions.selftest.mjs`.

### Pack commands

A `command` contribution adds a CLI command. The contribution `id` is the command name and
`entry` (required) is a Node script inside the pack:

```yaml
contributions:
  - { id: fx-echo, type: command, entry: dist/fx-echo.mjs }
```

`@dodd/core-lib/pack-commands` finds commands through the gate (`listPackCommands`,
`resolvePackCommand`). A command exists only while its pack is `active` and its
contribution is on. A held, disabled, incompatible or broken pack has no commands, and
neither has a command whose optional dependency (`needs`) is missing or whose entry file
is gone. When two active packs declare the same name, neither runs and the message names
both. A caller can name the only pack that may provide a name (`pack`): the same name from
another pack is then never run, and a held folder of that pack (one with a damaged
manifest too, matched by its id or its folder name, `<pack>` or `dodd-pack-<pack>`) counts
as declared and off rather than absent. `runPackCommand` runs the entry with the arguments, stdio inherited, and
`DODD_CORE_ROOT`, `DODD_WORKSPACE_ROOT`, `DODD_HOME` and `DODD_PACK_ROOT` set. Because
`entry` is a contribution entry, a lock's installed identity covers the command file. A
core without the `command` type reports the manifest invalid, so a pack that declares one
sets `host.core` to v0.50 or later.

`dodd wt` is such a command: `ops/scripts/wt.mjs` runs the `wt` command of the Worktrees
pack (`worktree-monitoring`) and of no other pack. When that pack is not installed, or is
off, held or damaged, it prints "the Worktrees pack is not installed or is off" with the
reason and exits 2. The core has no copy of its own (since v0.50); the Stop hook
(`plugins/dodd/hooks/verify-hook.mjs`) runs `dodd wt hook-stop` the same way and allows
the stop without the pack.
Selftest: `node packages/core-lib/src/pack-commands.selftest.mjs`.

### Pack MCP tools

A `tool` contribution declares one MCP tool. Its `entry` is a static JSON descriptor and
its `files` list the handler's folder, so the installed identity covers both:

```yaml
contributions:
  - { id: fx-echo, type: tool, entry: tools/fx-echo.json, files: [tools/] }
```

```json
{ "schema": "dodd.tool/1", "name": "fx_echo", "description": "Echo text.",
  "inputSchema": { "type": "object", "properties": { "text": { "type": "string", "maxLength": 200 } }, "required": ["text"] },
  "grants": ["task.get"], "handler": "tools/fx-echo.mjs", "timeoutMs": 30000,
  "annotations": { "readOnlyHint": true } }
```

The descriptor is at most 64 KiB of UTF-8 JSON, and unknown keys are refused. `name` is 2
to 48 lower-case letters, digits and underscores. `description` is required. `title`,
`timeoutMs` (1000 to 120000, default 30000) and the four MCP hint `annotations` are
optional. `grants` (optional, default none) names the host actions the handler needs;
`task.get` is the only one so far, and the pack must hold a current grant for each.
Exposing the tool itself takes a separate owner grant for that one tool: `dodd pack-grant
tool <pack> <tool>`, then the `--yes --confirm` command it prints (see "Scoped action handles"). `handler` is a
`.mjs`, `.cjs` or `.js` path inside the pack.

The handler must sit in a folder the pack lists as a folder in a contribution's `files`
(`tools/`, not `tools/fx-echo.mjs`), so every file beside it and below it is hashed,
`*.log` files and `__pycache__` folders included (only a folder a tool lists skips nothing): a
helper swapped in that folder changes the identity, holds a locked pack and voids its
grants. A handler at the pack root cannot be covered this way and is refused. Coverage is
still a floor: code the handler loads from outside that folder (`../lib/helper.mjs`, a
shared `node_modules`) is not hashed and can change without voiding a grant. Ship the
handler as one bundled file in its own folder, or keep everything it loads inside the
listed folder.

`inputSchema` is a closed subset of JSON Schema, so the host can check arguments itself.
The root is `type: object` with at most 32 `properties`, an optional `required` list and
`additionalProperties`, which may only be `false`. A property is a `string` (`enum`,
`minLength`, `maxLength`), an `integer` or `number` (`minimum`, `maximum`), a `boolean`, or
an `array` of one of those (`items`, `minItems`, `maxItems`). Each may carry a
`description`. Nested objects, `$ref`, combinators and `pattern` are refused.
`validateToolArguments` checks call arguments against it.

`listPackTools` in `@dodd/core-lib/pack-tools` finds tools through the gate and never runs
pack code. A tool is `active` only while its pack is active, its contribution is on, its
descriptor is valid and its handler's folder is a listed folder of the installed identity. Otherwise it
is `off` with a reason: the pack's own reason, or `entry-missing`, `invalid-descriptor`,
`handler-uncovered` or `too-many-tools` (more than 32 in a pack). A name the core
registers, a `dodd_` name and `wt_land` (which stays CLI-only) are `reserved-name`. When
two active tools declare one name, neither is exposed (`name-conflict`), whether or not
either is granted: installing a pack whose tool reuses a granted tool's name turns that
tool off until one of them is removed or turned off. A pack is found through its module roots, like every other contribution: a pack whose
only contributions are tools still needs a module folder under a `moduleRoots` entry, or
it is not discovered. A core without
the `tool` type reports the manifest invalid; the type is listed since v0.50, and the
descriptor contract arrives in v0.51. The MCP server serves active, granted tools ([tasks-and-mcp.md](tasks-and-mcp.md), "Tools from installed packs").
Selftest: `node packages/core-lib/src/pack-tools.selftest.mjs`.

### Module discovery uses the pack host

Module discovery (`listModules` in `@dodd/job-config`) applies the contract when it receives
the workspace. These callers pass the workspace:

- the scheduler;
- the dashboard's contributions and providers;
- dashboard startup;
- install status, which also lists held packs;
- the `validate` CLI.

Two scripts apply the same decision. `ops/scripts/pack-services.mjs` (`list`, `prepare`,
`start`) gates every candidate module. The Antigravity plugin sync
(`ops/scripts/lib/agy-plugin.mjs`) copies skills and agents only from packs the gate lets
through. The decision is in `@dodd/core-lib/pack-gate`. It runs on every candidate module
before module names are de-duplicated, so two copies of a pack cannot hide each other.

**Finding the folder.** A module root's pack folder is the nearest folder, up to four
levels up, that has an entry named `dodd.pack.yaml`, whatever `package.json` files lie
between (a `package.json` in `modules/` does not hide the manifest above it). Without a
manifest, the nearest `package.json` within four levels is the pack folder. This is the
rule by which the dashboard finds packs, except that the manifest wins. A manifest that exists above four levels
but out of reach holds the module root (`invalid-manifest`, "levels below its
`dodd.pack.yaml`"); it is never read as a folder of its own. Folders are compared by real
path, and the search for the manifest starts from the real path of the module root, so a
`moduleRoots` entry that is a junction or symlink into a pack is the same pack. Only the core's own `modules/`
folder is exempt; a pack folder elsewhere inside the core checkout is gated like any other.
A root with no pack folder is its own folder.

**Identity.** Each folder gets an identity from the strongest source it has:

| Source | When | Identity |
| --- | --- | --- |
| Contract manifest | `dodd.pack.yaml` is a valid `schema: dodd.pack/1` manifest. A leading UTF-8 BOM is fine. | its `id` |
| Naming file | `dodd.pack.yaml` is a mapping with an `id` and none of the contract keys below. All packs released before v0.50 use one. | that `id` |
| Folder name | no `dodd.pack.yaml`, a naming file without `id`, or no pack folder at all | the folder name (`<x>` for a bare `<x>/modules` root) |
| None (damaged) | `dodd.pack.yaml` is not a regular file (directory, link, dangling link), cannot be read, is empty or only comments, is not valid YAML (including duplicate keys), is not a mapping, or is an invalid contract manifest: any `schema` value other than `dodd.pack/1`, or contract keys (`packApi`, `host`, `contributions`, `dependencies`, `platforms`, `requires`, `config`, `issues`, `artifact`) or a key spelled like `Schema` without a valid `schema` | none: always held, reported as `invalid-manifest` |

The `package.json` name is only a name on screen and never an identity. Module names, the
services root and dashboard provider paths all come from the folder.

**One rule.** A folder whose identity is uncertain is held, not loaded, and its status
says why:

- **`duplicate-pack`:** two or more folders claim the same id, through a manifest or a
  naming file. Every one of them is held. Folder-name identities are not checked against
  each other: two manifest-less folders with the same name both load, and module-name
  de-duplication still applies to their modules.
- **`contract-manifest-missing`:** a naming file or folder name equals an id that the lock
  pins, or that `packOverrides` turns off. The contract manifest was lost. A
  `packOverrides` entry with `enabled: true` restricts nothing and is not evidence.
- **`identity-conflict`:** a naming file or folder name equals an installed contract
  pack's id. This is a stale copy.
- **`identity-uncertain`:** the lock or a `packOverrides` entry that turns a pack off
  names an id that no manifest or naming file claims. The pack may be installed on another
  machine (the lock is shared between machines), or its folder may have lost its manifest.
  - A lock entry may record the module names the pack contributes (`modules`). Then only a
    folder holding one of those modules is held, because only it could be that pack. A
    module matches by its folder name or its manifest `name`, ignoring case, and the gate
    looks at every module folder before discovery drops any for `requires.core`, a parse
    error or a name mismatch. When no folder holds one, nothing is held and the entry is
    shown in install status as a note, "not installed here". Notes are not errors.
  - In a `/2` lock, `modules` is the pack's full module set. An entry with `modules: []`
    that no folder claims holds nothing (no folder could hold one of its modules) and is a
    note, "not installed here". In a `/1` lock an empty or missing list still counts as
    nothing recorded.
  - With nothing recorded (a `/1` entry without `modules`, or a `packOverrides` entry), every
    folder whose identity is only its name is held, because any of them could be that
    pack. The error names the entry; restore the manifest or remove the entry.
  - A `packOverrides` entry that turns a pack off, when no folder whose identity is only
    its name is loaded, holds nothing: no folder could be that pack. It is a note naming
    the key to delete, and a warning in doctor ([Remove a pack](#remove-a-pack)).
  - `modules` is a snapshot. A module renamed in a folder that lost its manifest escapes
    the hold. `dodd packs lock --write` and the updater record the installed pack's
    module set.
- **`lock-invalid` / `overrides-unreadable`:** the lock is invalid, or `packOverrides`
  is invalid. A `machine.yaml` that cannot be parsed and names `packOverrides` counts too.
  Identity cannot be checked, so every pack folder is held. A `machine.yaml` that cannot
  hold the key does not hold anything.
- **`module-name-held`:** a module with the name of a module in a held folder is held in
  every other folder as well.

The rule does not apply in a workspace with no lock and no `packOverrides`. There, naming
files and manifest-less folders load exactly as before. A damaged `dodd.pack.yaml` is
still held: before v0.50 such a naming file was ignored and its pack loaded.

A held folder contributes no jobs, Inbound sources, tiles, pages, providers, startup
entries, pack services or Antigravity skills and agents. Discovery writes nothing. The
pack's `dodd.config.yaml` settings, caches, `.dodd/packs/<id>/` folder, run state and
history stay where they are, and the pack returns unchanged once its identity is clear.
Held packs, and lock entries for packs not installed here, show in install status.

**Contract packs** that pass this rule load only while `resolvePacks` reports them
`active`. It uses these inputs:

- **Host:** this core's version and platform. The offered pack capability list is
  empty. The installed-pack task read fixture uses a separate host-issued grant.
  A pack that requires a capability
  resolves `incompatible` with the reason `capability-missing`. A core update inside a
  pack's tested `host.core` range keeps the pack active, with no new pack release.
- **Lock:** `dodd.packs.lock.json` in the workspace root, optional. When the file
  exists, it must pin every contract pack, and the pinned identity must match.
  `installedIdentity` computes that identity: the sha256 and length of a stream made of
  the files `identityFiles` lists, sorted by their pack-relative path (with `/`): `dodd.pack.yaml`,
  each contribution `entry`, every file in each `job` contribution's folder, and each
  contribution's `files`. Each file is framed as `<path>\n<length>\n<bytes>\n`. Inside a
  folder it skips only runtime output: `*.log` files and `__pycache__` folders (a file
  `exec.args` names is covered even then). `node_modules`, dot-files and dot-folders are
  code a job can load, so they are covered; a job should keep its state in the workspace,
  under `.dodd/`. A file added to or removed from a job folder changes the identity. A
  covered folder that holds a link to a folder, or more than 5,000 covered files, holds the
  pack, and the error names the folder (bundle dependencies rather than shipping a large
  `node_modules`). The coverage is a floor, not proof: code imported from outside the job
  folder and not listed in `files:` can change without changing the identity. A manifest with no `job` contribution and no `files`
  covers `dodd.pack.yaml` and its entries only, as before, so its pin is unchanged; a
  manifest with `job` contributions is pinned again once. The dashboard's discovery cache
  watches every covered file and folder while a lock exists. A changed byte in a covered file gives
  `artifact-mismatch`. A `/2` entry lists the `modules` the pack contributes (required, maybe
  `[]`; a `/1` entry may), so a lost manifest can be traced to its folder (see `identity-uncertain`). A module name is 1 to
  128 characters with no slash, backslash, colon or control character; it is not only
  spaces and not `.` or `..`. Case, spaces, leading dots and non-ASCII letters are fine,
  matching what a module manifest allows. `dodd packs lock --write` writes the file ([Writing the lock](#writing-the-lock)).
- **Private override:** `.dodd/machine.yaml` `packOverrides.<id>.enabled`
  ([project-context.md](project-context.md)). It takes precedence over the lock's
  portable `enabled`. The gate reads only this key and does not check the rest of the
  file. The owner sets it with the pack's switch on System > Versions and updates (`/system?tab=versions`):
  Off writes `enabled: false`; on removes the entry when the lock's default is on (else
  writes `enabled: true`). It writes through the machine registry's writer and moves no pack
  data: configuration, caches, `.dodd/packs/<id>/`, run state and history stay put.
  When the pack's state changes, each of its supervised services is restarted through
  the supervisor's control port, and the role re-checks the gate as it launches, so off stops
  the service and on starts it again (a pack that was off when Dodd started gets its service
  at the next start; a service still starting after 20 s is reported as starting). A running
  scheduler checks, when a job fires, that the job is still in discovery (re-read at most
  every 10 s), so a job of a pack that is off or held is recorded as skipped, not run.
  Switching on records the fire each of the pack's jobs missed while it was off as skipped,
  as switching one job on does. The job list a running scheduler shows and dashboard startup
  hooks follow at the next Dodd start; the switch's message says so after the click.
  Only a contract pack whose id comes from its manifest, and that is not held for its
  identity, has a switch; a switch that could not change whether the pack runs (a pack that
  cannot run for another reason) is shown disabled with the reason. The switch accepts only
  a same-origin request from the dashboard page. In Claude Code and Antigravity the lessons
  hook's guard blocks an agent's tool call that posts to the route, writes `.dodd/machine.yaml`, or
  clicks the switch in a browser tool. Like the lesson and knowledge guards it is a speed
  bump: a local process that forges the browser headers, scripts written to a file and then
  run, and Codex sessions whose hooks you haven't trusted are accepted gaps. The writer keeps every section of
  the file but not its comments.
- **Module parts:** in an active pack, a module's `dashboardProvider`,
  `dashboardStartup`, job folders, pages and services load only when the manifest declares
  each as an active contribution (see "Contributions map onto module parts"). A part that
  is not declared, or one whose optional dependency is missing (`needs`), is left out and
  reported (an error, or a note for a missing optional pack); the rest of the module still
  loads. A job folder reached through a junction or symlink is mapped like any other. Module discovery, the scheduler, the
  dashboard's pages, providers and startup, and `pack-services.mjs` all apply it.
  Acceptance self-test: `node --import tsx src/pack-acceptance.selftest.ts` (from
  `packages/job-config`).

If `pack-services.mjs` or the Antigravity plugin sync cannot load the gate module
(dependencies missing), they share one fail-closed fallback
(`@dodd/core-lib/pack-gate-fallback`, no dependencies). It parses nothing:

- Once a lock or a `machine.yaml` naming `packOverrides` exists, it holds every module root
  outside the core.
- Otherwise it holds every root whose pack folder has any `dodd.pack.yaml` entry. This
  includes released naming-file packs.

The dashboard applies a change to a pack manifest, the lock or `.dodd/machine.yaml`
within a few seconds. While a lock exists, it also watches each contribution `entry` file.
Scheduled jobs and pack services apply a change at the next restart or update, like any
other module change. Broken and incompatible packs appear as invalid configuration on
System > Jobs. A pack its owner disabled is not reported as a problem.

Launch adapters (`launchAdapter`) use the pack host gate. If the module named by
`launch.strategy` belongs to a held pack, launch fails and names the pack and the
reason it is held. Enable or repair the pack, or change the workspace's strategy.
Upgrade preflight checks this strategy against the releases the upgrader has
selected. A replacement adapter must satisfy the target host and the pack lock the
update will leave: when the update re-pins a pack it moves, preflight builds that
candidate lock (the same one prepare writes) from the planned releases and gates
against it, and a candidate that cannot be built blocks. That candidate re-pins
every pin that verifies, so a pack that does not move is judged by its new pin too.
Only when no pin moves is the installed lock the one judged. See
[Upgrading](shipping.md#upgrading) for the separate build receipt check.
A pack is updated, checked and rolled back only as a Git install in the versions layout: `dodd packs
add <path>` registers a release checkout there, `dodd packs install <id>` installs a catalog pack's
release, and `doctor.mjs` lists each pack that still needs one of them (see
[Moving packs into the layout](shipping.md#updating-without-closing-sessions-the-versions-layout)).

Upgrade preflight also checks every installed pack's `host.core` range against
the target core, adapter or not. It picks each pack's newest release whose range
includes the target (or keeps the installed one) and refuses before stopping
anything when no release of an enabled pack fits, unless the owner keeps that pack
installed and held with `--allow-stopped <pack id>`. A stopped pack that provides
the launch adapter still blocks, because the dashboard could not start.

These paths read module manifests or pack folders without the gate:

- the `upstream-watch` command (`ops/scripts/upstream-watch.mjs`), which runs the GitHub
  pack's script when asked;
- migrations, which register installed packs.

The dashboard extension stop during an update or a deliberate dashboard stop
(`ops/scripts/lib/dashboard-extension-stop.mjs`, Windows) runs a module's `dashboardStartup.stopEntry`, which is pack code, so it is gated: it runs
only while the pack loads and, in a contract pack, while its `startup` is a declared active
contribution. A held pack's stop script is not run and the update reports it. A core without the
gate modules runs no stop script.

These paths are deliberately left ungated:

- `pack-services.mjs stop`, because stopping a recorded process runs no pack code;
- the read-only reports (doctor's packs table, `ops/parity`) and the pack release and
  update bookkeeping (`releases`, `upgrade`, `staging`, `update-status`, `versions`),
  which find pack checkouts but load no pack code.

**Known limits.** A `machine.yaml` that is not parseable and spells `packOverrides`
through an escape (for example `"pack\x4fverrides"`) reads as having no overrides. The
gate does not guess at it.

**Limits of the lock identity.** The identity covers raw bytes, so
the same manifest with CRLF line endings gives `artifact-mismatch`. A manifest that
declares its own `artifact` can never match a lock, because the identity covers the
manifest itself. A `/2` entry always records the pack's `modules`; a `/1` entry without them,
whose pack is not installed on this machine, still holds every manifest-less pack.

**Rollback.** A core from before this change rejects a `.dodd/machine.yaml` that contains
`packOverrides`: the registry schema is strict and the file's `version` stays `1`. Worktrees
and project bindings then report the registry as invalid. Before you roll back to an
earlier core, remove `packOverrides` from `.dodd/machine.yaml`. A core with the lenient reader
(docs/project-context.md, "Portable manifest and machine registry") ignores and keeps a top-level
key it does not know, so later additions to the file no longer have this problem.

Selftests:

- `node --import tsx src/pack-gate.selftest.ts` and `src/pack-identity.selftest.ts` (in `packages/job-config`; one test per identity row);
- `scripts/provider-loading.selftest.ts` (in `apps/control-plane`);
- `node ops/scripts/pack-services.selftest.mjs` and `node ops/scripts/agy-sync.selftest.mjs`;
- `pnpm --filter @dodd/mcp selftest` (no `exchange_*` tool, even with an exchange pack listed).
