# Modules and packs

A **pack** adds something to Dodd: jobs, pages, skills, commands, tools for agents. A **module** is one part of a pack (or of the core): a folder with
`dodd.module.yaml` and its jobs.

**Packs are code that runs with your rights.** Dodd checks where a pack comes from. It cannot check what its code does.

| You want to | Read |
| --- | --- |
| Use a pack | [Install a pack](#install-a-pack), [Trust a repository outside Dodd-Zone](#trust-a-repository-outside-dodd-zone) |
| Write one | [Write your own pack](#write-your-own-pack), then the reference below it |
| Know why a pack doesn't load | [Module discovery uses the pack host](#module-discovery-uses-the-pack-host) |

## Install a pack

```sh
dodd packs install <id>             # shows what it would do; --yes does it
```

The ids of the Dodd packs are in `packages/core-lib/src/pack-catalog.json`. A pack whose `platforms` leave out your system is refused. By hand:

1. Put the pack in `<org>/packages/<pack>` and add `../packages/<pack>/modules` to `moduleRoots` in `dodd.config.yaml`.
2. If it has a `CLAUDE.fragment.md`, import it in the workspace's `CLAUDE.md`, after the core.
3. If it has a plugin, add its marketplace to `.claude/settings.json` with the full path, and enable it.
4. Set its values in `dodd.config.yaml` and its keys in `.env`.
5. Restart the dashboard. System > Versions and updates shows each pack, and why one doesn't load.

**Off and on:** its switch there, or `packOverrides: { <id>: { enabled: false } }` in `.dodd/machine.yaml`. Its settings and history stay. An agent that changes it asks you first.

### Remove a pack

1. Switch it off, so that its services stop.
2. Delete its line from `moduleRoots`, its fragment and its plugin, then restart the dashboard.
3. Delete `packOverrides.<id>` from `.dodd/machine.yaml`.
4. With a lock: `dodd packs lock --preview --remove <id>`, then the command it prints.

Its settings, caches and `.dodd/packs/<id>/` stay, so that a new install finds them. Delete them by hand.

## Write your own pack

`ops/scripts/fixtures/two-module-pack/` is a complete example.

1. **Lay out the folder** in a repository of its own, outside the workspace. The copy in `<org>/packages/` is the installed one; don't edit that.

   ```text
   my-pack/
     dodd.pack.yaml
     package.json                      { "name": "my-pack", "version": "0.1.0", "private": true }
     modules/
       my-alpha/dodd.module.yaml       name: my-alpha
       my-alpha/jobs/alpha-digest/     config.yaml, run.mjs
       my-beta/dodd.module.yaml        name: my-beta, contributes.pages: [{ id: beta, label: Beta }]
   ```

2. **Declare every part it runs** in `dodd.pack.yaml`. The id is for ever. Set `host.core` to the versions you tested.

   ```yaml
   schema: dodd.pack/1
   id: my-pack
   version: 0.1.0
   packApi: 1
   host:
     core: ">=0.60.0 <0.67.0"
   contributions:
     - { id: alpha-digest, type: job, entry: modules/my-alpha/jobs/alpha-digest/config.yaml }
     - { id: beta, type: page, entry: modules/my-beta/dodd.module.yaml }
   ```

3. **Add its modules root** to `dodd.config.yaml`, each root on a line of its own:

   ```yaml
   moduleRoots:
     - ../packages/my-pack/modules
   ```

4. **Check it:** `dodd packs status --ws <workspace>` says `active`, and "not a verified release", which is right for your own. `dodd packs lock --preview` names its modules and its hash.
5. **Pin it** (only if you use a lock). Compare the hash it shows, then:

   ```sh
   dodd packs lock --preview --adopt my-pack@<first 12 digits of the sha256> --ws <workspace>
   dodd packs lock --write --expected-plan <planId> --adopt my-pack@<the same> --ws <workspace>
   ```

   From now on a changed file holds the pack until you do this again.

Optional: `plugin/` (a Claude Code plugin) with `.claude-plugin/marketplace.json`, `CLAUDE.fragment.md`, `.env.example`, and `leak-denylist.txt` with words
that must never reach the core. Give releases a `v<version>` tag and a `changelog/<version>.md` with the
[same steps as the core](shipping.md#upgrade-notes-for-other-installs).

### Contributions map onto module parts

What the pack manifest does not declare does not run. Each entry names the file that declares the part; list other files it needs under `files:`, so that
a lock covers them.

| Module part | `type` | `id` and `entry` |
| --- | --- | --- |
| Job folder `jobs/<name>/` | `job` | `entry` is its `config.yaml` |
| `contributes.pages[]` | `page` | the page's id; the module's `dodd.module.yaml` |
| `contributes.services[]` | `service` | the service's id; the module's `dodd.module.yaml` |
| `dashboardProvider` | `provider` | the provider file |
| `dashboardStartup` | `startup` | the startup file |
| none, it belongs to the pack | `command`, `tool` | below |

`needs: [<pack>]` switches one part off while that other pack is missing.

## dodd.module.yaml

Schema: `packages/job-config/src/modules.ts`. The folder's name must be the module's `name`.

```yaml
name: inbound
description: Fills the dashboard's Inbound caches.
config:                            # set in dodd.config.yaml, modules.inbound.config
  jiraSite: { required: true, description: "Jira cloud host" }
  calendarDays: { description: "Days ahead", default: 7 }
requires:
  secrets: [JIRA_EMAIL]            # secrets its scripts read, from .env or the environment; its jobs and services get no other module's
  capabilities: [slack.read_channel]   # every capability a job here may use
  core: ">=0.60.0"
contributes:
  inbound: [...]
```

A new module or root needs a restart of the dashboard; a changed `contributes` is read within seconds. If two roots have the same module, the first wins.
A mistake in one entry drops only that entry and is shown on System > Jobs. Jobs: [jobs.md](jobs.md).

### contributes.inbound

A source of [Inbound](dashboard/inbound.md).

| Key | Meaning |
| --- | --- |
| `id`, `label`, `order` | Its id (also in `?source=`), its name, its place (the core uses 10 to 40) |
| `reader` | `provider` (your code), `rows-file` (a cache file) or `gh-search` |
| `renderer` | `provider` or `github` |
| `cache` | For a file: its path under `.dodd/cache/` |
| `producer`, `staleAfterHours` | The job that writes the cache; when it counts as old (6) |
| `page` | `inbound`, or `pulse` for System > Jobs |

The cache file is `{ "fetchedAt": "<iso>", "rows": [...] }`. A `<cache>.status.json` beside it can say `ok`, `off` or `failed`.

### contributes.pages

A page at `/packs/<pack>/<id>`: `id`, `label`, `order`, `description`, and `sources` (Inbound sources to show there instead of on Inbound). See
[pack-pages.md](dashboard/pack-pages.md).

### Package snapshots

A page without a source: `{ id: reviews, label: Review queue, snapshot: true }`. Your job writes
`.dodd/cache/pack-pages/<module>/reviews.json`, `{ "html": "…", "summary": "…" }`. Scripts, forms and requests are switched off in it.

### contributes.attention

`{ id, rule, source }`: a notice in the brief that a session reads at its start. The rules are `review-requests` and `provider`.

`contributes.overview` is still accepted, but no page shows it.

### contributes.services

A process that runs while Dodd runs:

```yaml
contributes:
  services:
    - id: remote-access
      label: Remote access gateway
      check: node modules/remote-access/launch.mjs --workspace "{{workspace}}" --check
      prepare: node modules/remote-access/build.mjs --core "{{core}}"
      start: node modules/remote-access/launch.mjs --workspace "{{workspace}}" --core "{{core}}"
      cwd: module            # or workspace
```

The [supervisor](architecture.md#processes) starts it once the dashboard is ready and stops it with Dodd. `{{module}}` and `{{port}}` work too.
Stopping ends only a process that Dodd can prove it started; otherwise it says `unverified` and leaves it.

## Dashboard providers

Code that gives the dashboard live rows:

```yaml
dashboardProvider:
  version: 1
  entry: ../../dist/provider.cjs
```

A CommonJS file with its dependencies bundled. It exports `version = 1` and `createDashboardProvider({ workspace, cacheDir, config })`, which returns:

| Function | What it does |
| --- | --- |
| `async readSource(id)` | Reads. Returns `rows`, `cached`, and if needed `fetchedAt`, `error`, `detail`, `hint` |
| `cachedSource(id)` | Answers at once, without network. `null` means "nothing read yet", never "empty" |
| `presentRows(id, source)` | For `rows-file` sources, in place of the two above |
| `attention(id, source)` | A notice, a list (at most 200, each with its own `key`) or null |
| `taskChips(tasks)` | At most three short labels per task, from a cache |

The types are in `apps/control-plane/lib/dashboard-provider.ts`; the [GitHub pack](https://github.com/Dodd-Zone/dodd-pack-github) is a full example. Restart
after a build. A failed read is shown as an error, never as an empty list.

### Provider presentation

A source result can bring its own `table`: `columns`, `filters`, `empty` and per row cells of the kind `text`, `link`, `chip` or `age`. A row's `detail` is
what its open record shows. The checks and limits are in `packages/core-lib/src/dashboard-table.ts`; one wrong key or unsafe link refuses the whole table.
Commands in a detail get a Copy button; the page never runs them.

### Inbound identity and actions

`@dodd/core-lib/inbound-contract` is the contract, without Node parts, so a pack may import it.

- **A row's id** is `<source id>:<row key>`. Keep both stable: archived rows and saved links use them. Without a usable key a row is shown but cannot be
  archived.
- **`decision: { kind, label? }`** marks a row that wants your decision. It then stands in Review as `inbound:<row id>`.
- **An action that changes something outside** names `{ owner, repo, account }` before you approve it. Right before it runs, the same is read
  again, and a difference stops it.
- The pack owns its cache. Your archive (`.dodd/inbound/archive.json`) belongs to Dodd.

### Worktree facts

A row may carry `worktree`: `repo`, `project`, `branch`, `path`, `changed`, `unpushed`, `merged`, `removable`, `missing`, `task`, `session`, `changedAt`
(`WorktreeFact` in the types). The result's `worktreeFacts: { unread: [] }` says that rows have such facts and what could not be read.
`GET /api/projects/<KEY>/worktrees?limit=<1-100>` answers from the cached sources:

- `state`: `ok`, `off` (no source), `old` (a source without facts) or `waiting` (no scan yet).
- `rows`, `total`, `scannedAt`, `stale`, `more`. Those in use come first.
- `unread`: what could not be read. If it is not empty, no rows does not mean no worktrees.

A row belongs only to the project it names. If two projects share that name, it belongs to neither and is counted in `unread`.

## Pack commands

```yaml
contributions:
  - { id: fx-echo, type: command, entry: dist/fx-echo.mjs }
```

This becomes `dodd fx-echo`. It gets `DODD_CORE_ROOT`, `DODD_WORKSPACE_ROOT`, `DODD_HOME` and `DODD_PACK_ROOT`. It exists only while the pack is active. If two
packs use one name, neither runs. `dodd wt` is the Worktrees pack's command.

## Pack MCP tools

A tool that agents can call:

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

- **You allow each tool by itself:** `dodd pack-grant tool <pack> <tool>`. A new version of the pack needs a new yes.
- `inputSchema` is flat: strings, numbers, booleans and lists of them, at most 32. No nested objects, `$ref` or `pattern`.
- The handler sits in a folder that `files` lists, so a changed helper is noticed. Bundle it into one file: code from outside that folder is not covered.
- A name of the core's own tools is refused. If two packs use one name, neither tool is offered.
- A pack with tools only still needs a module folder in `moduleRoots`.

### Scoped action handles

A pack's tool sees your tasks only with a grant, for the projects you name. `dodd pack-grant --ws <workspace>`:

| Command | Does |
| --- | --- |
| `list` | Each pack's tools and grants: `none`, `current`, or `stale` after an update |
| `task <pack> --projects A,B` | Lets it read tasks of these projects |
| `tool <pack> <tool>` | Offers one tool to agents |
| `revoke-task <pack>`, `revoke-tool <pack> <tool>` | Takes it back |

Each shows a preview first and prints the command that does it. A task outside the grant and a missing task give the same answer. The grants are in
`.dodd/pack-grants.json`, for this computer only and not in a backup. They limit well-meant code; they are not a sandbox.

## Pack host contract

`@dodd/core-lib/pack-host` checks the manifest (`dodd.pack/1`) and the optional lock. A pack loads only if its manifest is valid, `host.core` includes this
core, the platform fits, required packs are there, and its files fit the lock.

### The lock: `dodd.packs.lock.json`

A lock says exactly which bytes of each pack may run. Commit it. Without one, only ranges are checked. Once it exists, every pack must be in it.
`dodd doctor` shows its state; the updater moves the pins of releases with each update, never an adopted one.

```sh
dodd packs status                              # each pack: version, state, pin, verified or not; and what of moduleRoots can't be used
dodd packs lock --preview                      # what a write would do, the blockers and a plan id
dodd packs lock --write --expected-plan <id>   # the same options as in the preview
```

A pack is pinned as a **release** when its folder is a clean checkout of a `Dodd-Zone` repository exactly at its tag, with that tag on `main`. Anything
else is **adopted**: you confirm its hash. In the preview:

| Row | Meaning |
| --- | --- |
| `add-release`, `update`, `keep`, `remove` | What will happen |
| `carry` | Pinned, but not installed on this computer |
| `needs-adoption` | Not a verified release. The row says which check failed, and the hash to confirm |
| `unpinned-legacy` | No contract manifest; it cannot be pinned |
| `blocked` | Damaged, there twice, or not readable |

A failed check has a code: `not-a-checkout`, `no-origin`, `untrusted-origin`, `tag-missing`, `tag-not-on-main`, `head-not-at-tag`, `tree-dirty` (a changed, extra
or ignored file, or Windows line ends) or `manifest-mismatch`.

**A pack from `Dodd-Zone` says `tree-dirty` on Windows, and you changed nothing:** earlier versions of Dodd wrote its files with Windows line endings.
The pack's next update repairs that. Only if you have already confirmed its hash with `--adopt` do updates leave it alone. Then write its files
again: `git status` in the pack's folder must show no changed file, because the second command deletes your own changes.

```sh
git -c core.autocrlf=false rm --cached -r -q .
git -c core.autocrlf=false -c core.eol=lf reset --hard -q
```

After that, `dodd packs lock` pins it as a release, and updates move it again.

If the update itself says `tree-dirty`, an earlier one that failed left its folder behind. `node <core>/ops/scripts/versions.mjs gc --ws <workspace> --yes`
removes the release folders nothing uses, with any change made in them; then update again.

**For pack authors:** a file that must keep Windows line endings (`*.bat`) gets `-text` in `.gitattributes`. With `eol=crlf` the pack never counts as its release.

### Lock schema `dodd.packs.lock/2`

| Key | Rule |
| --- | --- |
| `version` | `x.y.z`; the tag is `v<version>` |
| `source` | `dodd-zone` or `local` |
| `origin` | `release` or `adopted` |
| `repo`, `commit` | For a release: the repository's name and the full commit |
| `modules` | Every module of the pack, sorted |
| `artifact` | The hash and size of the covered files |
| `enabled` | Only when `false` |

A lock of schema 1 is still read. An unknown key or schema makes the lock invalid, and then every pack is held.

### Writing the lock

Writing is your confirmation, so an agent has to ask you. It refuses when something changed since the preview or during an update. If a pack that should be
active is not, the old lock comes back by itself. If that fails too, its text is in `.dodd/updates/selections/packs-write-before.json`, key `before`.

### Trust a repository outside Dodd-Zone

You can say that one GitHub repository may offer releases of one pack. **This installs nothing and updates nothing**; you still install and adopt the pack
yourself.

```sh
dodd packs trust <owner>/<repo>                                      # reads it and shows what it is and what it asks for
dodd packs trust <owner>/<repo> --write --expected-plan <planId>     # your yes
dodd packs untrust <id> [--stop]                                     # takes it back; --stop also switches the pack off
```

It shows the owner, the newest release that fits, what the pack adds, the secrets and other packs it wants, and whether GitHub attested the release. Dodd
runs nothing from the repository while it reads. The record is `dodd.packs.trust.json`; commit it. `dodd packs status` then says "Community", or that your copy
comes from another place.

For a private repository it uses your `gh auth login` or `GH_TOKEN`. With an SSH alias add `--url <alias>:<owner>/<repo>.git`. Never put a token in an address.

It refuses with a reason and writes nothing. The ones that need your attention:

| Code | What it means |
| --- | --- |
| `repository-replaced` | Another repository has this name now |
| `release-changed` | A release tag points to another commit than before |
| `attestation-lost`, `attestation-not-checked` | Earlier releases were attested, this one is not, or `gh` could not say |
| `install-scripts` | It, or a package it needs, would run a script during installation |
| `packages-not-locked` | Its npm packages are not pinned by hash |
| `pack-id-reserved`, `pack-id-taken` | The id belongs to a Dodd pack, or to another repository you trust |
| `trust-invalid` | The file has a mistake, so it grants nothing for any pack |

## Module discovery uses the pack host

Everything that loads pack code asks the same gate: scheduler, dashboard, services, commands, tools. A pack that it does not let through is **held**: nothing
of it runs, its settings and history stay, and System > Versions and updates and `dodd doctor` say why.

| Reason | What to do |
| --- | --- |
| `duplicate-pack` | Two folders have the same id. Remove one |
| `contract-manifest-missing`, `identity-conflict` | A folder has the name of a pack but not its manifest: an old or damaged copy. Install it again |
| `identity-uncertain` | The lock or `packOverrides` names a pack that is not here, and this folder could be it. Restore its manifest or remove the entry |
| `not-locked`, `lock-version-mismatch`, `artifact-mismatch` | The lock does not know these files. Look at what changed, then preview and write the lock |
| `lock-invalid`, `overrides-unreadable` | The file has a mistake. All packs are held until it is repaired |
| `incompatible` | `host.core` excludes this core, or a required capability or pack is missing |

- A pack without a contract manifest loads only in a workspace without a lock and without `packOverrides`.
- **Private override:** `packOverrides.<id>.enabled` in `.dodd/machine.yaml` goes before the lock's `enabled`. It is for this computer only.
- A changed manifest or lock reaches the dashboard in seconds, jobs and services at the next restart.
- An update refuses a core that an installed pack does not allow, before it stops anything. `dodd update --allow-stopped <pack>` goes on: the pack stays
  installed and held, and its pin in the lock still names the installed release. Only the packs you name pass, and only for the core's version; any other problem with the
  lock still refuses. Name them again at each update until a release fits.
- The lock covers the manifest, each `entry`, job folders and `files:`. It compares bytes, so a checkout with changed line ends does not fit.

## Rules for the core

No organisation's or person's values: no mail addresses, keys, personal paths, names or internal hosts. Values go into module config (`{{config.x}}`),
`identity` or `.env`; an organisation's modules go into a pack. `leak-scan.mjs` checks it with general rules and your private words, from
`LEAK_SCAN_DENYLIST`, `LEAK_SCAN_DENYLIST_FILE` or a pack's `leak-denylist.txt`. Without such a list it warns and uses only the general rules.
