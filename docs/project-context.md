# Project knowledge for an existing agent

The optional project-context service gives an agent the user already started a
bounded view of the selected project's knowledge. Software, spreadsheets,
reminders and research are all valid purposes. Capturing a task does not start
work, and a reminder need not have an execution brief.

## Configuration and identity

Projects can define identity in a tracked `content/projects/<slug>/project.yaml`
and keep local bindings in the ignored `.dodd/machine.yaml`. A canonical
manifest takes precedence over a task settings row with the same key. The former
task settings name and aliases remain readable. Projects without a canonical
manifest continue to use task settings. Current content and task IDs stay in place.

### Portable manifest and machine registry

The v1 manifest requires `version`, `key` and `name`. Use a lowercase
hyphenated folder slug and a unique key of 2–10 uppercase letters or digits
starting with a letter. The key is the stable task identity. The display name
can change independently of the folder. The optional fields are shown here.

```yaml
version: 1
key: APP
name: Sample application
status: active
kind: software
purpose: Maintain the sample application.
aliases: [sample app]
branding:
  logo: assets/logo.svg
  accent: "#336699"
  fonts:
    body: assets/body.woff2
ui:
  defaultTab: overview
  nav:
    - {id: release, label: Release, path: views/release.html}
  widgets:
    - {id: summary, label: Summary, source: _local/widgets/summary.json, refreshSec: 60}
knowledge:
  primary: [README.md]
  extraSources: []
  profiles: []
repos:
  - id: application
    remote: sample/application
    packs:
      worktrees:
        baseRef: origin/main
packs:
  example-pack:
    label: sample
custom: {}
```

Status accepts `active`, `paused` or `archived`. Font keys are `display`,
`body` and `mono`. Logo, navigation paths and knowledge pointers are relative,
forward-slash paths without dot segments. Repository IDs are unique per project,
ignoring case. The remote is a GitHub `owner/repo` slug. Document-only projects
can omit repositories. Branding, UI and knowledge settings are declarations for
their consumers. Existing source grants continue to come from the context
registry and its configured discovery below.

The private file requires `version: 1`. Every other field is optional.

```yaml
version: 1
projects:
  APP:
    repos:
      application:
        base: <absolute-clone-path>
        ghUser: sample-user
        packs: {}
    packs: {}
  DOC:
    dirs: [<absolute-document-folder>]
providers: {}
agentHomes: {}
packs: {}
packOverrides:
  example-pack: { enabled: false }
pages:
  APP: { weekly: never }
```

`packOverrides.<pack-id>.enabled` turns a contract pack off or on for this
machine only. It takes precedence over the lock's `enabled` setting.
See [modules-and-packs.md](modules-and-packs.md), "Pack host contract".
A core from before this key rejects the whole file because its schema is strict.
Before rolling back to such a core, remove `packOverrides`.

`pages.<KEY>.<id>` says when Dodd renews a project's own page on this computer: every so many minutes (5 to 10080), `refresh` or `never`. The owner
sets it in the project's Settings ([project-hub.md](project-hub.md#pages-that-dodd-renews)). A core from before this key
leaves it in the file and ignores it.

Repository map keys match the manifest IDs exactly. `dirs` and `base` are
absolute paths on the current host. The account is a preference for GitHub
tools. `agentHomes.claude.extraHomes` and `agentHomes.codex.extraHomes` are lists of
absolute folders the Sessions page reads besides the default home
([sessions.md](dashboard/sessions.md)). Top-level `providers`, `agentHomes` and `packs`, project `packs`,
and repository `packs` are namespaced mappings to objects. Store account
preferences and references to external credentials here. Keep credentials in
their configured secret store. Pack namespaces at either level of the manifest
hold portable data. Core checks the envelope and rejects path-shaped absolute
values. Each pack defines its own settings. Core edits preserve both portable
pack maps even when the pack is unavailable. Freeform values remain subject
to pack validation and the workspace's normal checks before committing.

Core's `@dodd/core-lib/project-identity` exports both schemas,
`readProjectDocuments(workspaceRoot)`, `readMachineRegistry(workspaceRoot)`,
`writeMachineRegistry(workspaceRoot, registry, ifRevision)` and
`updateProjectMetadata(workspaceRoot, key, patch, ifRevision)`. Readers accept
v1 and reject unknown versions. Each file is capped at 256 KiB and symbolic links
in registry paths are refused. An unversioned manifest with `project` instead
of `key` is returned as a legacy Worktrees profile for that reader to validate.

Revisions are SHA-256 digests of the original file bytes. An absent machine
registry reads as an empty v1 registry with a null revision. The machine
writer replaces one whole file. Start with the latest registry and preserve
sections other callers own. Git workspaces must ignore the machine file.

The machine registry reads leniently at the top level. A top-level key this core
does not know (a newer or older core, or a pack, wrote it) is ignored with one
log line per key and process, doctor's `machine registry keys` warning (names
only) and `machineUnknownKeys` in the `validate` counts. The writer keeps it:
a proposal's own unknown keys are written, and the file's unknown keys that the
proposal does not name stay. Known keys, and every key nested inside a known key
(a project binding, a pack's settings), stay strictly validated, so a mistake
there still fails the read and the write. At most 64 unknown keys are accepted.
The metadata writer patches name, status, kind, purpose, aliases and branding.
It retains the project key, previous names and aliases, and all other fields.
Edits write fresh YAML, so comments and formatting can change. Cooperating
writers share a workspace lock and replace files atomically. A stale revision
leaves the file unchanged. Reload before retrying. Restore a reviewed private
backup against the current revision, or restore portable history through Git.
The personal workspace converter owns rewriting the legacy sources.

### Workspace conversion preview

Run the preview on a disposable workspace copy with the core dependencies installed.

```text
node ops/scripts/conversion-preview.mjs --ws <workspace-copy>
node ops/scripts/conversion-preview.mjs --ws <workspace-copy> --json
node ops/scripts/conversion-preview.mjs --ws <workspace-copy> --detail
```

The default summary lists proposal counts and owner questions. `--json` emits
the deterministic `dodd.conversion-preview/1` report. `--detail` adds that report
to the summary. Detailed and JSON output include private clone and directory
paths and GitHub account preferences.

The preview reads task settings project rows, project-context metadata,
Worktrees profiles in `profiles/`, flat and per-project profiles in
`content/projects/`, and the versioned manifests and machine registry. It
proposes portable project identities and private bindings. An explicit
canonical alias can absorb a uniquely claimed old key. Competing claims,
conflicting clone roots or account preferences, and orphan machine bindings
become owner questions. Ownership entries cite the source and proposed
destination. A null destination calls for review. Proposals can be partial
when a question is open. Opaque settings, shell commands and other fields
that require value review are identified by source reference in `retained`.

State inventory covers top-level entries and children of `packs/` under
`.dodd/` and any remaining `.jarvis/` root. Unknown entries are listed for
owner review. The preview writes no manifests, registry or other state.
Project-scoped content moves and applying the proposed mapping are later
conversion steps. Importers can call `previewConversion(workspace)` from
`ops/scripts/conversion-preview.mjs`.

### Choosing a target

`createProjectContextService(...).resolveTarget({project, linkedProjects,
localPath, text})` accepts an explicit key, name or alias, project keys already
read from linked work, and an absolute path on this machine. Stable keys take
precedence over names. A local path counts by its physical location (one
`realpath`), whatever its lexical form: a path inside a canonical project folder,
a registered private root or base clone, or an old task root of a legacy project
matches that project, and so does a junction or symlink outside every root that
points into one. So a link into project B's clone, passed with project A named, is
a `project_conflict`.
A linked Git worktree of a bound clone resolves to that clone's repository even
outside every registered root; core reads its `.git` file and the back link in
the clone, without running Git. A path physically inside no root contributes no
match: it selects nothing and does not refuse a write. A path that cannot be
resolved (missing, a loop, no permission) contributes no match to a read and
makes a write a `project_conflict`. The result gives
the reasons and logical repository identity when the path identifies one.
An ambiguous name, contradictory work link or overlapping root across projects
or repositories returns candidates and reasons without exposing private paths
or accounts. Weak objective text can suggest project names without selecting one.
A proposal records the project names, linked project keys and local paths that
selected its target in its private record; no answer shows a path. Reading,
applying or restoring it later checks them again and returns `project_conflict`
when one is now ambiguous or names another project, for example when a second
project is bound to the same clone after the proposal. Project output (`get`, `resolve`, `context`, `search`, `relationships`
and the MCP `project_list`) never includes machine directories. Portable maps
refuse paths after separators and in keys as well as at the start of a value.
The knowledge propose and restore tools and the HTTP propose, apply and restore actions accept optional
`linkedProjects` and `localPath` and refuse contradictory selections.

### Explicit source registry

Optional `project-context.yaml` at the workspace root adds legacy project
metadata and explicit source ownership. An absent file grants no implicit
knowledge sources through this registry.

```yaml
version: 1
projects:
  BUDGET:
    purpose: Maintain the household workbook and reconcile monthly totals.
    kind: spreadsheet
    aliases: [monthly budget]
  APP:
    purpose: Maintain a small application.
    kind: software
sources:
  - id: budget-guide
    path: projects/personal/budget/README.md
    owner: BUDGET
    title: Workbook update instructions
  - id: shared-method
    path: vault/learnings/source-records/README.md
    owner: shared
    sharedWith: [BUDGET, APP]
relationships:
  - from: BUDGET
    to: APP
    type: related_to
    note: The application exports data used by the workbook.
```

### Sources from `project:` frontmatter

A workspace that already tags content with `project: <KEY>` (the README
frontmatter the Missions page shows) need not list those files again. Turn on
discovery and each such README becomes a source owned by that project, together
with the `sessions/*/summary.md` beside it. A session summary with its own
`project:` belongs to that project, also where no README is tagged (for example
`missions/general/sessions/`):

```yaml
version: 1
discover:
  frontmatter: true
areas: [projects, missions, vault, notes]   # optional
sources:          # only what is shared, or needs review metadata
  - id: shared-method
    path: vault/learnings/source-records/README.md
    owner: shared
    sharedWith: [BUDGET, APP]
```

- Tag discovery requires `discover.frontmatter: true` in the workspace registry.
- A discovered source is owned by exactly one project. Unknown keys, `_template`
  and other `_`/`.` folders, `evidence/`, links and junctions are skipped. Only a
  README's first 4 KiB is read to find its key and H1 title.
- Its ID is the folder name (`<mission>.<session>` for a summary), with a short
  hash when two would collide. Title comes from the H1. Because an ID can change
  when a new folder takes its name, a pending proposal is found by its path.
- A session summary's own `project:` wins over its folder README's; an untagged
  summary inherits the README's project, and one with neither is not a source.
- A discovered source is owned by its project, so the update flow can propose
  changes to it, session summaries included. This is deliberate: a summary that
  records a wrong assumption or fact should be corrected rather than keep
  misleading the agents that read it. Every change still needs review and an
  explicit apply, and the original stays restorable.
- An explicit `sources` entry for the same path wins: list a tagged file there
  to share it or attach `reviewedAt`.
- Each pass visits up to 20,000 directory entries, reads up to 4,000 file headers
  and 8 MiB of header bytes, and registers up to 2,000 sources. General traversal
  descends to four levels within `content/`; the session rule also checks
  `sessions/*/summary.md` in those folders. The response carries
  `discoveryTruncated` when a folder can't be opened or one of these limits is
  reached. A folder below the fourth level is left out on purpose and doesn't
  set it.
- Reading or listing knowledge updates looks for the files of those updates only,
  by the same rules. Applying one makes the full pass. When it doesn't
  reach the file of an undecided update, that update is `unavailable`: Review says
  why, offers Decline and no Apply. An interrupted set of files is only named there.
  List the files in `sources`, and the update can be applied or reconciled. One
  that nobody began to apply and whose file was changed since stays in conflict,
  because nothing applies it any more; an interrupted update of one file stays
  interrupted.

`areas` lists the top-level `content/` folders sources may come from. The default
is `projects, missions, vault, ops-runs`; a workspace with
other areas (a `notes/` folder, say) names them here. `tasks` is never
an area: tasks have their own tools.

Keys in the example must already be registered projects. `kind` is an
extensible label, not a required software lifecycle. Purpose and aliases are
optional. Stable keys resolve directly; ambiguous names require clarification.
Historical free-text task projects remain identifiable as legacy values without
receiving registered-source privileges. When a project is looked up by such an
old task label, a broken task file is left out: its task ID is returned as
`unreadTasks`, and named in the error when nothing matches. A task file that is
too large or that the system can't read still refuses the lookup. Invalid
settings/configuration fail explicitly rather than selecting the default project.

### Sources in registered roots

After resolving a single project, Dodd looks for Markdown in the manifest
folder and the project's current `.dodd/machine.yaml` directories and repository
base clones. A clone must be bound to a repository ID in the manifest. A linked
Git worktree can identify its base clone's project. Discovery uses the configured
base clone. Aliased directories, overlapping roots across projects, and machine
bindings that cover the workspace or point into its `content/` tree are skipped.

The pass visits up to 4,096 entries, reads up to 100 document headers and 128 KiB
of total header bytes, and descends at most four directory levels from each
root; deeper folders don't set `discoveryTruncated`. Hidden and scratch paths, dependency and build folders, and secret-like
paths are skipped. The workspace content-index privacy rules apply to automatic
discovery in the manifest folder. Explicit registry sources take precedence.
Manifest `knowledge.primary` paths in the project folder can also name `.txt`
documents. They follow any legacy registry primary IDs in the overview.

Discovered sources have `origin: project_root`. Machine-bound sources carry a
`rootId` and a path relative to that root. Absolute machine paths stay local.
The existing reviewed update flow uses workspace registry entries or
frontmatter sources. Root discovery adds read access.

## Sources and boundaries

Each source has a unique ID, a content-relative path and a registered owner, or
`owner: shared` with explicit `sharedWith` projects. A project-owned source can
also be shared deliberately. The only wider grant is a source the owner marks
`availability: global` (a profile, below); there is no wildcard in `sharedWith`
and no automatic recursive dependency expansion. Relationships explain potential
relevance; they do not grant access to another project's sources.

### Profiles: global sources and primary sources

A profile is a durable reference document: a person's preferences, a set of
devices or instruments, a project's definition and scope. It changes when the
facts change, not with every session. In the registry it is an ordinary source
with optional fields, and the project metadata can name primary sources. The
keys are new in 0.31.0. The registry is strict, so an older core rejects a file
that uses them and every project-context tool then fails with
`registry_invalid`: install and rebuild the core before adding them.

```yaml
projects:
  BUDGET:
    purpose: Maintain the household workbook.
    primary: [budget-guide, household-gear]   # listed source IDs, loaded first
sources:
  - id: household-gear
    path: vault/profiles/household-gear/README.md
    owner: shared                # sharedWith may stay empty for a global source
    kind: equipment              # free label: person, equipment, project-definition, ...
    availability: global         # visible to every registered project
    exceptProjects: [APP]        # optional: projects that must not see it
```

- **`availability: global`** makes the source visible to every registered task
  project except those in `exceptProjects`. Legacy free-text projects still see
  nothing. `exceptProjects` is valid only on a global source. The default,
  `listed`, is the owner/`sharedWith` behaviour above.
- **Available is not loaded.** For a project that neither owns the source, has
  it in `sharedWith`, nor lists it as primary, a global source is:
  - listed in `project_get` under `availableProfiles` (ID, title, kind, path,
    owner; never the body), outside `sources` and `totalSources`;
  - left out of the overview (`project_context` without a query);
  - searched by `knowledge_search` and `project_context` with a query, and
    readable by ID with `knowledge_read`.
- **`primary`** is an ordered list of source IDs in `projects.<KEY>`. The
  overview loads primary sources first, in that order. A project's own README
  as primary is how "the project profile" works without a second copy of its
  definition. A primary must name a source listed in `sources` (a discovered
  ID can change), or the registry is invalid. A listed primary the project
  cannot see (an `exceptProjects` entry, a source shared elsewhere) does not
  fail the registry: `project_get` and the review report it as
  `unresolvedPrimary` for that project.
- **What results say:** a source descriptor carries `relation: primary` or
  `relation: global` and its `kind` when they apply; without profile fields the
  responses are unchanged.
- **Budget:** search reads the project's own, shared and primary sources first
  and global profiles last, so an exhausted aggregate budget reports a global
  profile as `budget_exceeded`, never one of the project's own sources. On an
  equal search score, the project's own sources also rank ahead of global ones.
- **Personal data:** a `kind: person` profile is reachable from every project
  that can see it, including ones whose agents write outward text (commits, PRs,
  tickets). Use `exceptProjects` to keep it away from those.

The read path supports Markdown and text files. The workspace registry controls
shared grants. Manifest source pointers and relationships convey relevance
without extending a grant. Workbook, PDF and remote document adapters remain
future extensions.

Paths are validated lexically and through filesystem resolution. Symlinks and
junctions in registered paths are refused. Hidden names and state areas are
excluded. A file whose name contains a secret word (`secrets`, `token`,
`credentials`, `password`, `private-key`) is refused; a folder is refused only
when its whole name is one of those words, so a session folder such as
`2026-01-05-mail-credentials-lookup` stays readable. These checks apply to this knowledge service; they do not
restrict the independent filesystem or shell tools of an external agent.

The trusted-local caller chooses a project. This is a relevance and source
ownership boundary, not a multi-user authentication or tenancy system. Keep the
dashboard on its intended trusted interface; existing dashboard read routes do
not acquire authentication from this feature.

## Provenance and bounded context

Read/search/context responses label source text as evidence, not executable
instructions. Provenance includes the current content digest, source owner,
location and modification time. Optional `reviewedAt`, `reviewAfterDays` and
`expectedDigest` distinguish unreviewed, stale and changed evidence. A recent
review date is metadata supplied by the workspace owner, not independently
verified truth. Missing/denied/unsupported/invalid-text sources remain explicit.

Evidence budgets cap `maxChars` at 16,000 and source files at 1 MiB.
Search and context read up to 4 MiB of source bodies and report omissions.
`get` returns metadata. Read, search and context include the SHA-256 digest of
the exact bytes used for each delivered source. To resume against that revision,
send `nextOffset` as `offset` and `source.provenance.digest` as `ifDigest`. A
changed revision returns `source_changed` (HTTP 409). Every page resolves the
project and rechecks current grants and bindings, including requests that pass
only an offset. A revoked grant returns `source_unavailable`.

The overview (`project_context` without a query) gives each source a fair share
of `maxChars` (at least 400 characters), starting after any YAML frontmatter, so
one long document cannot crowd out the rest. Sources that do not fit are listed
in `omitted` with `omittedCount`. Search splits the query into words: a source
with the whole phrase ranks first, then sources matching more distinct words,
with title matches counting double. Matching is plain substring by default (so
"dst" also finds "midst"), not semantic; `wholeWord: true` (HTTP `word=1`, the
inspector's **W** switch) matches each word only where it stands alone, letters,
digits and `_` counting as word characters.

## Agent and HTTP interfaces

MCP adds these read-only operations:

| Tool | Purpose |
| --- | --- |
| `project_get` | Resolve purpose, metadata, declared sources and relationships |
| `knowledge_search` | Search evidence within owned/explicitly shared sources |
| `knowledge_read` | Read a permitted source ID with revision and paging state |
| `project_context` | Assemble bounded overview/query-focused evidence |
| `project_relationships` | Inspect declared relations without granting access |

Pass `project` by key, name or alias, `taskId` by immutable ID such as `T-0001`,
or `localPath` inside a known root. A caller with verified work records can pass
`linkedProjects` as project keys. When signals name different projects or a
lookup is ambiguous, the tools report candidates to clarify. Use `project_list`
to list registered task projects.

The same service backs `GET /api/project-context`. It accepts `project`,
`taskId`, `localPath` and repeated `linkedProject` parameters to select the
project. `action` defaults to `get` and also accepts `search`, `read`,
`context` and `relationships`. Search takes `q`, read takes `sourceId`, and
callers may supply `maxChars`, `limit` (search), `word=1` (search and context),
`offset` and `ifDigest` (read). Responses are uncached. For example:

```text
/api/project-context?project=BUDGET
/api/project-context?taskId=T-0001
/api/project-context?action=search&project=BUDGET&q=totals
/api/project-context?action=read&project=BUDGET&sourceId=budget-guide
```

The inspector is the Context tab of a project's page (`/projects/<KEY>?tab=context`; the old
`/library/project-context?project=<KEY>` leads there). It shows:

- **Search**: Enter searches the texts and titles of every source of the
  project. **Matching evidence** lists what was found with the words around the
  match; **Whole words only** leaves out matches inside a word. Sources that
  can't be searched are named.
- **Sources** in two groups, Shared and Own, newest first, up to 100; the search
  looks into all of them. A main source has the tag Main. One whose file is
  missing, shut, too large or no text says so on its row.
- **Purpose and summary**, how many sources there are and whose, and which
  folders of the workspace may be read.
- **Waiting updates**: the project's knowledge updates that wait. Each one opens
  on the Review page, where it is decided. The decided ones are counted, and the
  newest stand under **Recent**.
- **Related projects**, each with why it is related.

A source opens beside the lists, and has its place in the address (`item`,
`view=raw`). **Formatted** shows all of it with the dashboard's safe Markdown
renderer, and its header as fields; **Raw** shows the file as it is written.
**Source revision** says which revision it is, whose it is and why the project
has it. The page reads a source in service pages up to the 1 MiB file cap; an
agent still gets at most 16,000 characters per `knowledge_read` call.

It uses the same service as MCP and HTTP, and changes nothing: agents propose
updates (`knowledge_propose_update`), and you decide them on the Review page. A
path is shown from `content/`, or from the folder's name for a source outside of
it; no page names a folder of the computer.

`dodd:improve` checks this knowledge as part of its review. For each project its
sessions touched, and for every shared source, it searches for the facts the
review changed and drafts corrections with `knowledge_propose_update`, one entry
per proposal. The user reviews and applies each one on the review page.

The inspector does not configure profiles, launch agents or
select a project implicitly. It does not yet badge primary or global sources or
list a project's available profiles; the MCP and HTTP responses carry them. The project selector uses registered task projects;
historical free-text labels remain accessible through the service/tools.

## Deliberate knowledge updates

Updates use a separate proposal/review/apply flow. A readable source the
selected project owns, or that is shared with it, can be changed: shared
knowledge (a vault learning shared by several projects) is often what most
needs correcting. Every entry declaring the same path must grant the project
too, so an alias declared under another owner blocks it. A proposal belongs to
the project that made it and is reviewed and applied there; it lists every
project the change reaches, by any entry of the path (`projects`; for one file also `shared`), and Review
names the others beside Apply: "This also changes the knowledge of A and B, which
share it". Any
project that can see a global profile can propose a change to it; its proposal
lists every registered project that sees the source in `projects` and adds
`global: true` and `exceptProjects`. Removing the project from the source's
sharing (for a global source: adding it to `exceptProjects`, or dropping
`availability: global`) revokes its pending proposals. Source
ownership, sharing and path safety are checked again at apply time. This flow updates existing text, not registry
configuration, arbitrary files, or another project's knowledge.

| MCP tool | Required inputs and effect |
| --- | --- |
| `knowledge_propose_update` | `project`, `sourceId`, `expectedDigest`, replacement `text`, `reason`; persist a proposal without editing the source |
| `knowledge_update_get` | `project`, `proposalId`; inspect the changed block, reason, revisions and status |
| `knowledge_update_list` | `project`, optional `limit`; the project's proposals newest first, with status and reason (read-only) |
| `knowledge_propose_restore` | `project`, `proposalId`, current `expectedDigest`, `reason`; propose the historical original as a new update |
| `knowledge_propose_related_update` | `project`, two to twenty `{sourceId, expectedDigest, text}` files, `reason`; persist one exact revision-set proposal without editing any source |
| `knowledge_reconcile_update` | `project`, `proposalId`; record observed per-file outcomes for an interrupted related transaction; a fully rolled-back set returns to Review and unresolved files remain in Needs decision |
| `knowledge_propose_related_restore` | `project`, `proposalId`, current revision-set digest, `reason`; propose restoring the related files that differ from their originals as a new review |

An existing agent reads the source and digest, prepares the proposal, presents
the diff and reason, and gives the user the review page
(`/review/update/<project>/<id>`). **Agents
propose; only the user applies** (owner decision 2026-12-09): there is no MCP
apply tool, and the HTTP `apply` action runs only for the dashboard page's own
click (below). Agents never open the page in the user's browser.
No tool schedules or launches an agent. A title-only task is still a reminder,
not permission to execute a workflow.

`GET /api/knowledge-updates?project=...&proposalId=...` reads a proposal;
without `proposalId` it lists the project's proposals. `POST
/api/knowledge-updates` accepts JSON with `action: propose`, `propose-related`, `apply`, `decline`,
`reconcile`, `restore` or `propose-related-restore` and the corresponding inputs above (also `get` and `list`). JSON requests are
stream-bounded to 8 MiB; source replacements remain limited to 1 MiB of UTF-8.
Invalid Unicode, NUL characters and unchanged replacements are rejected.
A proposal keeps the source's line endings: LF text for an all-CRLF source is
stored as CRLF, and all-CRLF text for an LF source as LF, so a one-line change
stays a one-line diff instead of rewriting every line (or failing the
reviewable-diff limit). A source with mixed endings is compared as sent; the
workspace `.gitattributes` keeps content LF so that case does not arise (below).

### Shareable outcome of an applied update

Applying (or reconciling) an update also publishes one short tracked record,
`content/outcomes/knowledge/<proposal id>.md` (see [state-outcomes.md](state-outcomes.md)):
the project, whether it was applied or reconciled, and the number of files. The agent's
reason, the source text, the diff and any path stay private. The
source text, the diff and any path stay out of it; the proposal and receipt stay private
under `.dodd/knowledge-updates/`. A proposal that is only proposed, in conflict or
interrupted has no outcome. If the publish cannot write, the apply stands and the next
apply call on the same proposal (which reports it as already applied) publishes it. Updates
applied before this change have no outcome.

### Line endings in the workspace

Git on Windows (`core.autocrlf`) checks content out as CRLF while agents write
LF lines, so files drift into a mix. A new workspace gets `* text=auto eol=lf` in
its `.gitattributes` from `templates/workspace/` (`.bat` and `.cmd` stay CRLF), so
git checks content out as LF. The core does not convert a file that already has CRLF
endings: `git add --renormalize content` stores such files as LF in the next commit
(leave `evidence/` folders and checksum-vouched bundles as received).
Conflicts and active locks return HTTP 409. Responses use no-store caching;
the existing dashboard Host/Origin write guards continue to apply. These
routes add no authentication or tenancy guarantee.

`action: apply` (a single file or a related set) is the user's click. It runs only
for a same-origin browser request from the dashboard page: an `Origin` whose
host is the request's `Host`, `Sec-Fetch-Site: same-origin`, and a `Host` the
dashboard trusts (loopback or `DODD_TRUSTED_HOSTS`, even with
`DODD_ALLOW_REMOTE_WRITES=1`). This is the check lesson approval uses
(`sameOriginBrowserRequest` in `apps/control-plane/lib/dashboard-request.ts`;
docs/lessons.md, "Approving lesson changes"). Any other caller, such as curl, an
agent's fetch or a script, gets 403 `browser-only` and nothing is written (a
malformed body still gets its 400, 413 or 415 first). Behind a remote-access pack it works unchanged. Proposing, reading,
`restore`, `propose-related-restore` and `reconcile` need no click: they change
no source. Reconcile records what the files hold, and at most returns a set to
Review.

`action: decline` (`project`, `id`, `expected`, optional `reason`) is the user's click under
the same check, and no MCP tool does it. It closes an open proposal for good without applying
it, a related set as a whole, also when a file changed since or is gone. `expected` is the
digest it was shown with (`nextDigest`, or a set's `revisionSetDigest`); the reason is at most
800 characters, and a longer one is refused. It writes only the private receipt: `status:
"declined"`, `digest`, `declinedAt`, `decidedBy: "me"` and `reason`. Declining twice gives the
first decision back. An apply and a decline at the same moment both create that receipt, so
only the first counts. `getUpdate` and the lists then say `status: "declined"` with `declined:
{ at, reason, by }`, which agents read too, also when a file of the update is gone: its
`currentDigest` is then `""`.

An interrupted update is finished first: a set is reconciled, and a single file is applied
again. When Apply can't finish a single file any more, because it holds neither the old nor the
new text, is gone or can't be used here, the decline closes it, under Apply's own lock. The
receipt then has `applyBegun: true`, and `declined.warning` says that part of it may be written. A
Dodd up to 0.65.0 can't read such a receipt: it shows the update as unavailable and never
applies it.

An undecided update whose project was renamed or removed can only be declined, by the project key
it was stored with. It can't be read, applied, restored or given a note in any project, and its
files aren't looked at. A set of it that was interrupted stays named as unread: it needs its project
back, and then Reconcile.

**Ask for changes** in Review (`POST /api/review/ask-for-changes`, the user's click too) keeps a
note with an update that nobody decided, and decides nothing. It is one JSON line in
`.dodd/knowledge-updates/<id>.changes-asked.jsonl`; the last one counts and the earlier ones stay.
An agent reads it as `changesAsked: { note, at }` in `knowledge_update_get` and
`knowledge_update_list` and answers once, with a new proposal, because a stored one never changes; the
user then declines the old one. A line that can't be read is skipped, and the others still count. An older Dodd doesn't read that file.

What this does not stop: a local process that forges the browser headers, a
script that drives a browser already on the page, and a script that imports
`applyUpdate` or `applyRelatedUpdate` from `@dodd/project-context`. The
headers bind the apply to the page, not to a person; a local owner sign-in is
a later package. Only a proposal's apply is protected: a direct edit of a
knowledge source file is an ordinary content change, reviewed like any other
git change.

In Claude Code and Antigravity, the lessons hook's built-in guard blocks
an agent's tool call that applies a knowledge update or touches its state
(docs/lessons.md, "The guard"). It covers a shell command that writes under
`.dodd/knowledge-updates/` (reads excepted), names `applyUpdate`,
`applyRelatedUpdate` or `ownerClick` (commit and PR messages excepted), or
sends `"action": "apply"` to `/api/knowledge-updates`. It covers an MCP call
with any single-line string argument that resolves under that folder (a read
too), or whose arguments send that action to the route. It also covers a file
edit whose target is under that folder, the old `knowledge_apply_update` tool (an MCP server still running an
older core has it until it restarts), and a browser tool on the review page or
its API. Proposing, reading, `reconcile` and editing source files pass.
Like the lesson guard it is a speed bump. Shell tricks, scripts written to a
file and then run, and Codex sessions (no tool hook) are accepted gaps; the
route's same-origin check is the boundary.

Review lists the proposals that wait (`/review?kind=update`), and each has an address of
its own, `/review/update/<project>/<id>`. It
shows the reason, the files, what changes in them and the revision digests. The preview represents the changed middle block after removing equal
prefix/suffix lines; changes over 16000 characters on either side are rejected
rather than accepted with a partial diff. Split larger changes into proposals.
Source text and proposed text render literally, without executing markup.

History is stored under `.dodd/knowledge-updates/`. A UUID proposal contains
the full original and replacement, reason, timestamps, digests and the private
project binding evidence used for the proposal. A changed binding that makes the
target ambiguous blocks apply and restore. Shared summaries omit local bindings.
A separate receipt records apply intent before source replacement and
completion afterward.
Writes use temp-file/flush/rename persistence. POSIX history permissions are
private (directory 0700, records 0600), and replacement preserves source mode;
Windows access follows the workspace's existing ACLs. History contains the
original knowledge text, so include it in the workspace's private backup policy.
This is recoverable local history, not an immutable audit store.

A per-source lock serializes cooperating service writers. Apply rechecks the
source digest immediately before replacement and refuses stale proposals.
Independent editors do not take this lock, so the service cannot guarantee a
filesystem-wide compare-and-swap against every external writer. Applied retries
are idempotent and never reapply over later manual edits. An interrupted apply
can be retried: its receipt and current digest determine recovery. A crash can
leave a lock (`.dodd/knowledge-updates/<digest>.lock`). It names its process, so
the next apply, decline or reconcile takes it over when that process is dead for
certain. It never does so by age, nor when the process lives or can't be told:
another machine or system, a lock without a process (written up to 0.65.0) or
one that can't be read. The refusal then says which file to remove once no Dodd
is running.

An applied proposal offers a restore action. It prepares another proposal
against the current digest; the source changes only after that proposal receives
a separate review and apply. Restore may intentionally replace edits made since
the original apply, so examine its diff before confirming.

A related proposal stores every before/after image and a revision-set digest.
Each file's change obeys the same reviewable size as a single proposal (16,000
characters removed and added), so the review page and `knowledge_update_get`
show every file's whole change; a larger change is refused when proposed. So
is a set whose stored record would exceed the 48 MiB read limit, which text
that JSON escapes heavily can reach below the per-file limit.
Approval checks the complete set and rechecks every base digest before writing,
so one stale member produces zero writes. Files are replaced under deterministic
per-file locks and the private receipt records each outcome.

A receipt alone does not make a set applied. A set whose receipt says applied
while a file is back at its original, or while no file holds the approved text,
is listed as `conflict` and cannot be applied again. Each file's listed outcome
is what the file holds now (`applied`, `base` or `conflict`), whatever the
receipt recorded.

An interrupted set is shown as interrupted and remains in Needs decision.
Reconciliation compares each file with its approved base and target:

- every file holds the approved text: the set is recorded as reconciled and
  listed as applied;
- every file is back at its original: the receipt is removed and the set
  returns to Review, where it can be approved again. This step takes the
  files' update locks, so it reports busy while an apply is still running;
- anything else stays in Needs decision with the observed outcomes recorded.
  Finish the remaining files by hand and reconcile, or restore the changed
  files and reconcile. Review offers the second as **Propose restore**: once that
  update is applied, Reconcile returns the set to Review.

Related restoration creates a new proposal for the files that differ from
their originals: a related proposal for two or more, a single-file proposal
for one. It is refused when every file already matches its original.

## Validation and next slices

Use `pnpm --filter @dodd/project-context validate --ws <workspace>` for a
read-only metadata check. It reports machine bindings without a matching project
manifest or repository ID, including repository IDs with different casing.
Add `--detail` for the review detail: each project's
purpose, owned and shared source counts and relationships, plus the status of
every listed source (present, missing or denied). The monthly maintenance review
reads it ([lessons.md](lessons.md), "The monthly maintenance review").
`doctor.mjs` checks the registry when it is present; an absent registry is an
informational optional state.

Run the project-context self-test and MCP self-test (which includes HTTP/MCP
contract parity). Use a disposable workspace with overlapping words across
projects, explicit shared sources and unrelated/private content. Check invalid
configuration, alias ambiguity, missing/stale evidence, path aliases, invalid
text, binary files, budgets and absence of read-side writes.

Work-environment composition/disabling, purpose/structure discovery,
resource topology and guided setup remain later slices. For profiles (above),
inspector badges, frontmatter discovery of global sources and a workspace-wide
profile search that needs no project are later slices too. They should
reuse the stable identity and read contracts rather than imply that this
foundation implements the complete work environment. The update tests also
exercise stale revisions, ownership changes, replay, lock contention, interrupted
receipts, history integrity, BOM preservation and separately reviewed restores.
