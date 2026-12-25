# Protected activation

Dodd supplies four kinds of workspace code only at the revision the owner approved on this
machine: workspace skills (`.claude/skills/<name>`, `.agents/skills/<name>`), the check commands
the Stop hook runs for a project repo, a project's trusted app, and the scripts that make a
project's own pages. The working files are the
proposal; an edit by any tool waits in Review and the approved revision stays in effect.

Lessons keep their own approval (`.dodd/lessons/activations.json`, [lessons.md](lessons.md)).

## The store

`packages/activation` (`@dodd/activation`), plain ESM so hooks can load it. Private, per machine,
never tracked:

```
<workspace>/.dodd/activation/
  state.json        dodd.activation/1: the single commit point
  state.json.lock   the writer lock (a writer waits 10 s, then fails busy; never stolen by age)
  objects/<sha256>  approved bytes, content-addressed
  requests.json     restore requests and observed checks; holds no authority
  out/skills/       approved skill copies for delivery, rebuilt from objects
  staging/          copies being built
```

A **group** is the unit of approval: a skill folder (`skill:claude/<name>`,
`skill:agents/<name>`), a project repo's check commands (`check:<PROJECT>/<repo>`), a project
app (`view:<PROJECT>/app`) or the script of a project's page (`view:<PROJECT>/page/<id>`). Its digest is the SHA-256 of the canonical JSON of its key, kind and
members (path, SHA-256 of the raw bytes, size), or of its command list. Line endings are not
normalised: the bytes are what runs.

A project app's folder is `content/projects/<slug>/app/` of the one project whose `project.yaml`
has a top-level `key: <PROJECT>` line. An app folder that is a link is held (`outside-root`), and
two folders with the same key hold both (`duplicate-key`): neither is a group. `approvedView(ws,
project)` reads an app's approved revision from `objects/` only; a working change waits in Review
while the approved revision keeps serving ([project-hub.md](project-hub.md)).

The script of a page (`renew` in `ui.nav[]`, [project-hub.md](project-hub.md#pages-that-dodd-renews)) is a group with the script, the `files` named with it and
`how-it-starts.json`, which is no file on disk: Dodd makes it from the entry, so another argument or another page to write waits, too. This group has no earlier revision
that goes on: while a change waits, the script doesn't run. Its kind is `view`; a Dodd from before it keeps the group in `state.json` and runs nothing of it.

**Limits.** A group with a link anywhere, a member that is not UTF-8, a member over 64 KiB, more
than 50 members, more than 512 KiB in total, two paths equal ignoring case, or a bad or Windows-
reserved path is `invalid`: it cannot be approved, and its approved revision stays in effect. The
limits exist so Review can show every file it approves. `node_modules/`, `.git/`,
`__pycache__/`, `.DS_Store` and `Thumbs.db` are skipped and never delivered. A skill folder that
is itself a link is not a group (`alias`, or `outside-root`) and is not delivered. A folder with
no member (empty, or only skipped files) counts as absent: nothing to approve, or a removal when
an approved revision exists.

**States.** `none` (no `state.json`, however it was lost) and `corrupt` (unreadable, the wrong
shape, schema or workspace, over 4 MiB, a hard link, or group-readable off Windows) supply
nothing of these kinds. `ok` supplies each group's approved revision. Within `ok`, a group is
pending as `new`, `change`, `removal`, `invalid`, `damaged` (its digest or an object no longer
matches and cannot be repaired; nothing is supplied for it) or `restore`.

## Approving

Only the dashboard approves, on an owner click; there is no CLI, MCP or pack path.

- `approveGroup(ws, { group, expectedCurrentDigest, expectedApprovedDigest })` approves the
  working version, or the removal when the folder is gone (`expectedCurrentDigest: null`). Both
  digests come from `pendingGroups` (`current.digest`, `approved.effectiveDigest`); a change since
  the page loaded is `stale` and writes nothing. A repeat returns `alreadyApproved` with the first
  receipt.
- `approveCurrentGroups(ws, { expected, replaceDamaged? })` is **Approve current set**: the first
  approval on a machine, and the recovery from a damaged state (the old file is kept as
  `state.json.damaged-<time>`). In a git workspace skills are approved as committed at `HEAD`; a
  working edit then waits as `change`, and a folder with no committed version waits as `new`.
  A folder with exactly the committed files, each of which git hashes from its bytes on disk
  (through its clean filters, so a `core.autocrlf` checkout matches) to the `HEAD` blob id, is
  approved as its working bytes. Git's status cache is not used, so an edit hidden with
  `assume-unchanged` or `skip-worktree` still waits.
  Without git the current files are approved. Checks are approved as last observed; app code
  and the script of a page never are. `expected` must be exactly the set on disk.
- `requestRestore(ws, { group, toRevision })` records a request (anyone local) for a kept,
  earlier revision of an approved group (else `not-found` or `unavailable`); it approves nothing. `approveRestore(...)` makes a new revision with the target's members. The working files
  are not touched. The last 10 revisions are kept; an older one, or one whose objects are gone, is
  `unavailable`.

An approval writes the objects from the bytes it hashed, then replaces `state.json` atomically:
that rename is the approval. A crash before it changes nothing; after it, the copies are rebuilt
from the state by the next `ensureMaterialized`. Receipts (`dodd.activation-receipt/1`) are
derived from the kept revisions (`receiptsOf`, `listReceipts`), so they cannot be lost apart from
the state.

### The route and the CLI

`POST /api/activation` (dashboard only) takes `action`:

| `action` | Body | Who |
| --- | --- | --- |
| `approve` | `{ group, expectedCurrentDigest, expectedApprovedDigest, confirmed: true }` | owner click |
| `approve-current` | `{ expected: { "<group>": "<digest>" }, confirmed: true, replaceDamaged? }` | owner click |
| `approve-restore` | `{ group, toRevision, expectedApprovedDigest, expectedTargetDigest, confirmed: true }` | owner click |
| `request-restore` | `{ group, toRevision }` | any local caller; approves nothing |

An owner click is a same-origin request from the dashboard page (`Origin` equal to a trusted
`Host`, `Sec-Fetch-Site: same-origin`). Errors: 403 `browser-only`, 409 `stale`, `paused`,
`exists` or `unavailable`, 422 `invalid` (with the problem code), 503 `busy`. `GET
/api/activation` returns `{ status, error?, baselineAt?, pending, held, preview, receipts }`:
`pending` is `pendingGroups` with the diff text, and `preview` is the **Approve current set**
list while the state is `none` or `corrupt`. The page is Review, `/review?kind=activation` ([dashboard/review.md](dashboard/review.md)).

`node ops/scripts/activation.mjs status | pending [--json] | approve [group] [--print] |
request-restore <group> <revision> | forget-check <group> | gc [--ws <folder>]`. `approve` only opens (or, with
`--print` or `DODD_NO_BROWSER=1`, prints) the Review page. `status` rebuilds the delivered
copies first. Doctor only reads: its `activation` row reports the state and what waits, `activation
copies` a delivered copy that is not the approved revision (`tampered-output`, `stale-output`;
an edit through a home's link lands there), and `activation lock` a lock left by a writer that died.

## Delivery

`approvedSkills(ws, { harness })` (`claude-code` reads `.claude/skills`, `codex` reads
`.agents/skills`) first makes `out/` equal the state, then lists `{ name, dir, digest, revision }`
for each approved skill and holds the rest (`new`, `damaged`, `alias`, `outside-root`). Each
`out/skills/<root>/<name>/` holds exactly the approved members plus `.dodd-activation.json`.
`verifyOutputs` reports the same without changing anything (doctor). `ensureMaterialized` checks every file's hash and rebuilds a folder that differs (built in
`staging/`, swapped by rename). A folder it cannot replace is reported as `stale-output` when it
holds an earlier approved revision and `tampered-output` otherwise. A lost object is rewritten
from a working file that still has its recorded hash. With no usable state the copies are
removed. A link where one of the store's folders belongs (`out/`, `out/skills/<root>/`,
`staging/`) is never followed: nothing is written or removed, and the problem is
`tampered-output`. While another writer holds the lock, `approvedSkills` waits 2 s and reports
`busy`. A writer that died leaves `state.json.lock`; it is never removed by age: check that no
Dodd process is writing, then delete it. `collectGarbage` drops objects no kept revision names,
and leftovers.

Sync delivers only these copies: `claude-sync --attach` and `codex-sync --only attach` link
`<home>/skills/<name>` to `out/skills/<root>/<name>` ([attach.md](attach.md)), never to the working
folder. A folder without `SKILL.md` is not linked. With status `none` or `corrupt` the plan removes
the links Dodd made (the attach record lists them) and prints the paused line. A link an older
core made to a working folder is `legacy-link` in `--check`, re-pointed by the next run.
While the copies cannot be checked (another writer holds the lock, a linked store folder) or one
cannot be rebuilt (a file held open), the existing links stay and the next run tries again.
The Antigravity plugin copy holds core plugin skills only and is unchanged.

## Checks

The Worktrees pack's Stop hook (`wt hook-stop`, 0.2.2 and later) resolves the project repo's
profile and calls `approvedCheck(ws, { key: "check:<PROJECT>/<repo>", commands })`:

- `run: true, state: "match"`: the resolved list is the approved one, and it runs;
- `run: true, state: "differs"`: the approved list runs, and the edit waits in Review;
- `run: false, state: "new" | "paused" | "damaged"`: nothing runs; the hook prints one line.

`observeCheck` records the resolved list in `requests.json` so Review and the first approval
can show it (`wt checks --observe`). It holds no authority: the hook compares the commands it
resolved itself. A pin covers the command line, not the program it runs. `wt verify` and `wt
land` typed by a person or an agent run the working profile and record whether it matched. An
older Worktrees pack runs unpinned.

A check with no command is nothing to approve: it is not listed as new, Approve current set leaves
it out, and approving it is refused (an approval would only write a removal, which never settles).
Emptying a list that was approved is an ordinary change; one approval records it and settles.
`activation.mjs forget-check <group>` drops the observed list of a check whose project is gone;
it removes only the observation, never an approved revision, and a live project is observed again
by its next Stop hook.

## Session start and the guard

At session start the lessons hook adds one line when something waits (by kind, with what it
means for the session) and one line while the state is `none` or `corrupt`: "Dodd-managed
skills, Stop-hook checks and project apps are paused until the user approves the current set".
It reads the state only. The built-in guard blocks a tool call that reaches `.dodd/activation/`, the
approve code, the approve route or the Review page in a browser, and asks before
`state-backup restore` ([lessons.md](lessons.md), "The guard"). In Codex an ask is a deny.

## Upgrading to 0.52

After the upgrade, on every machine: skill links in attached harness homes are removed by the
next sync, the Stop-hook verify runs nothing, and no project app is served, until you click
**Approve current set** once, in Review at the notice that says so. `doctor` reports this; nothing approves
by itself (`migrate --apply --yes`, an upgrade, sync and doctor write no approval). Lessons are not affected. Sessions started inside the workspace keep
loading their skills natively throughout. Losing `.dodd/activation` in any way pauses these
kinds again. A rollback to 0.51 ignores the store and links homes to the working folders again.

## Limits

What this holds: an agent using ordinary tools cannot make its edit the revision Dodd supplies,
a partly approved group never exists, a change after the page loaded cannot ride along, and lost
state activates nothing. What it does not hold: a process running as the user can write the
store directly or call the functions (the owner click binds an approval to the dashboard page,
not to a person); and a session started inside the workspace loads `.claude/skills` and
`.agents/skills` natively from the working files, which Dodd does not supply. For v0.52 that
difference is reported, not closed: session start, Review and doctor name the skill changes that
are live there while attached homes keep the approved copies. Moving skill sources to a folder
no harness reads would close it and needs a consent migration (a v0.53 question).

Other accepted limits: the guard is a speed bump (shell indirection, a script written then run,
a browser that clicks through from another page); a Codex home without trusted Dodd hooks has no
guard; delivered copies are plain files, live until the next sync or `activation.mjs status`
rebuilds them; approvals are per machine and do not travel.
