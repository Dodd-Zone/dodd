# Project knowledge

What an agent can know about a project: its purpose, its repositories and the documents that belong to it. An agent asks for it with the tools below, gets only
that project's text, and can correct it. The history keeps every old text.

You need nothing for tasks alone. Add a manifest when a project has repositories, documents or a page of its own.

## Configuration and identity

| File | Holds | In Git? |
| --- | --- | --- |
| `content/projects/<slug>/project.yaml` | Who the project is | yes |
| `.dodd/machine.yaml` | Where its folders are on this computer | no |
| `project-context.yaml` at the workspace's top | Which documents belong to which project | yes |

### Portable manifest and machine registry

Only `version`, `key` and `name` are required:

```yaml
version: 1
key: APP                 # 2 to 10 capital letters or digits; tasks use it, so keep it for ever
name: Sample application
status: active           # active | paused | archived
kind: software           # any word
purpose: Maintain the sample application.
aliases: [sample app]
branding:
  logo: assets/logo.svg
  accent: "#336699"
  fonts: { body: assets/body.woff2 }        # display, body, mono
ui:                      # the project's page: project-hub.md
  defaultTab: overview
  nav:
    - { id: release, label: Release, path: views/release.html }
  widgets:
    - { id: summary, label: Summary, source: { file: summary.json }, refreshSec: 60 }
knowledge:
  primary: [README.md]
repos:
  - id: application
    remote: sample/application
    packs: { worktrees: { baseRef: origin/main } }      # settings for a pack
```

`machine.yaml`, for this computer only:

```yaml
version: 1
projects:
  APP:
    repos:
      application: { base: <full path of the clone>, ghUser: sample-user }     # the repository's id from the manifest
  DOC:
    dirs: [<full path of a folder>]
agentHomes:
  claude: { extraHomes: [<folder>] }        # more places with sessions; the same for codex
packOverrides:
  example-pack: { enabled: false }          # modules-and-packs.md
```

Keep `machine.yaml` out of Git, as `dodd setup` does with all of `.dodd/`. Keep passwords and keys where they are kept now; write here only where to find them.

Paths in the manifest are relative, with `/` and without dots. An unknown key at the top of `machine.yaml` is ignored and named by `dodd doctor`; a wrong value
makes the file unusable. Programs use `@dodd/core-lib/project-identity`: each write carries the revision it read and is refused when the file changed.

An older workspace has project names in its task settings. `node ops/scripts/conversion-preview.mjs --ws <a copy of the workspace>` proposes manifests for them and
writes nothing. Its `--detail` and `--json` output has private paths; don't share it.

### Which project is meant

A tool takes `project` (key, name or alias), `taskId`, or `localPath`. The key goes first. If two signals name different projects or a name fits two, it says so and
gives no text; it never guesses.

### Explicit source registry

```yaml
version: 1
projects:
  BUDGET:
    purpose: Maintain the household workbook.
    primary: [budget-guide]          # read first, in this order
  APP:
    purpose: Maintain a small application.
sources:
  - id: budget-guide
    path: projects/personal/budget/README.md      # under content/
    owner: BUDGET
  - id: shared-method
    path: vault/learnings/source-records/README.md
    owner: shared
    sharedWith: [BUDGET, APP]
relationships:
  - { from: BUDGET, to: APP, type: related_to, note: The application exports data for the workbook. }
```

Each key under `projects` must be a project that exists, by its manifest or in the task settings. Otherwise no project's knowledge can be read until you correct it; the same goes for a key that Dodd doesn't know. The message
names the place, and the key when it is a plain word. A relationship tells
that two projects are related. It gives no access.

### Sources from `project:` frontmatter

With `discover: { frontmatter: true }` each README that has `project: <KEY>` in its frontmatter belongs to that project, with the `summary.md` of its sessions.

- `areas` names the folders to look in; the default is `projects, missions, vault, ops-runs`.
- A session's own `project:` goes before its mission's. Folders that start with `_` or `.` are skipped, and links are not followed.
- An entry in `sources` for the same file wins: use it to share that file.

### Sources in registered roots

Markdown files in the manifest's folder and in the project's folders from `machine.yaml` are found too, four levels deep and at most 100 files. Hidden, build
and dependency folders are skipped. These can be read, not changed through Dodd.

### Profiles

A profile is a document that many projects need: a person's preferences, a set of devices. Give its entry `availability: global`, and `exceptProjects: [APP]` for
those that must not see it.

- A project sees that it exists (`availableProfiles`). Its text comes only when asked for or found by a search.
- **A profile of a person** can reach agents that write public text. Use `exceptProjects`.

## What an agent gets

| Tool | For |
| --- | --- |
| `project_get` | Purpose, sources, relationships |
| `project_context` | An overview, or with a query the parts that fit |
| `knowledge_search`, `knowledge_read` | Search; one source in pages |
| `project_relationships` | Related projects |

- Text is marked as evidence, not as instructions, with its owner, date and digest. A source that you haven't reviewed for its `reviewAfterDays` is marked old.
- One answer has at most 16,000 characters, one source at most 1 MiB. What did not fit is listed, never left out silently.
- Files whose names look like secrets are refused, and so are links that lead out.
- It keeps one project's text out of another's work. It is no protection between people: every agent on this computer may name any project.

`GET /api/project-context` gives the same, with `project`, `taskId` or `localPath`, and `action=get|search|read|context|relationships`:

```text
/api/project-context?action=search&project=BUDGET&q=totals
/api/project-context?action=read&project=BUDGET&sourceId=budget-guide
```

You see it on the project's page, tab **Context**: search, all sources, and the updates that wait.

## Deliberate knowledge updates

An agent reads a source with its digest and proposes a new text with a reason. Then there are two ways:

- **It corrects something that is wrong:** with `apply: true` the new text is in the file at once. The history marks it **by Agent** and keeps the old
  text, and **Propose restore** offers that again.
- **It leaves the decision to you:** the file stays as it is until you press **Apply** in [Review](dashboard/review.md), where you see the exact change.

| Tool | Effect |
| --- | --- |
| `knowledge_propose_update` | Proposes a new text for one source, and applies it with `apply: true` |
| `knowledge_propose_related_update` | The same for 2 to 20 files that belong together |
| `knowledge_update_get`, `knowledge_update_list` | Reads proposals |
| `knowledge_propose_restore`, `knowledge_propose_related_restore` | Proposes the earlier text again. It also replaces edits made since: read the change before you apply it |
| `knowledge_reconcile_update` | Says what an interrupted set did to each file |

- It may change only sources that the project owns or shares, up to 16,000 characters removed and added per file.
- If the file changed since, the update isn't applied; the agent proposes again.
- An agent applies only what it proposes in the same call. It has no way to apply an update that waits for you, and no tool applies a restore.
- A text that you declined or asked to have changed waits for you. So does a change that you undid with a restore, and a global source that the project neither owns nor shares.
- **Rules stay yours:** `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `SKILL.md` and everything in a folder `lessons`, `skills`, `rules`, `agents`, `commands` or
  `prompts` wait in Review, also in a set.
- **Ask for changes** leaves a note for the agent and decides nothing. **Decline** closes the proposal for good.
- **An interrupted set** waits in Review. If all files have the new text, reconcile records it as applied. If all have the old one, you can apply it
  again. Else finish the files by hand, or use **Propose restore**.
- The buttons work only from the dashboard's own page, and nobody writes the history by hand: a hook stops agents that try ([lessons.md](lessons.md#the-guard)).
- An editor doesn't know about these locks. Don't edit the same file at that moment.

The history is in `.dodd/knowledge-updates/`, with old and new texts: private, and not in Git. A short record without text goes to `content/outcomes/knowledge/`
([state-outcomes.md](state-outcomes.md)).

**Line endings:** a new workspace has `* text=auto eol=lf` in `.gitattributes`. An update keeps the line ends that a file has.

## Check it

In `<core>/packages/project-context`:

```sh
node --import tsx src/validate.ts --ws <workspace> [--detail]
```

It reads only, and names projects without a purpose, missing sources and folders that fit no manifest. A project or repository in `machine.yaml` without a manifest is an error here.
