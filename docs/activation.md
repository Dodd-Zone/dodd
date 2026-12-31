# Protected activation

Three kinds of workspace files run on your computer without you starting them: **skills**, the **checks** the Stop hook runs for a project, and a project's **app**. Dodd uses
only the version you approved on this computer. An edit, by any tool, waits in Review, and the approved version stays in use. [Lessons](lessons.md#approving-lesson-changes) have an
approval of their own.

On a new computer nothing is approved: open Review and click **Approve current set** once. Until then skills are not linked, the checks don't run and no app is shown.

| Group (`<kind>:<name>`) | What |
| --- | --- |
| `skill:claude/<name>`, `skill:agents/<name>` | A folder in `.claude/skills` or `.agents/skills` |
| `check:<PROJECT>/<repo>` | The commands of a project's repository. It covers the command line, not the program that it starts |
| `view:<PROJECT>/app` | `content/projects/<slug>/app/` |

A group is approved as a whole, byte for byte. It can't be approved, and the approved version stays, when it has a link, a file that isn't UTF-8 or is over 64 KiB, more than 50
files, more than 512 KiB, or names that are bad on Windows. `node_modules/`, `.git/` and `__pycache__/` are left out.

## Approving

Only you, with a click in the dashboard (`/review?kind=activation`). No command, no MCP tool and no pack can do it.

| `POST /api/activation`, `action` | Body | Who |
| --- | --- | --- |
| `approve` | `group, expectedCurrentDigest, expectedApprovedDigest, confirmed: true`; `expectedCurrentDigest: null` approves a removal | your click |
| `approve-current` | `expected` (every group with its digest), `confirmed: true, replaceDamaged?` | your click |
| `approve-restore` | `group, toRevision, expectedApprovedDigest, expectedTargetDigest, confirmed: true` | your click |
| `request-restore` | `group, toRevision` | any local program; approves nothing |

Errors: 403 `browser-only`; 409 `stale` (it changed since the page was read), `paused`, `exists`, `unavailable`; 422 `invalid`; 503 `busy`. `GET /api/activation` returns the state, what waits
with its diff, and the receipts. The last 10 versions are kept.

**Approve current set** takes skills as committed in Git; an edit that isn't committed waits. App code is never part of it.

`node ops/scripts/activation.mjs status | pending | approve [group] | request-restore <group> <revision> | forget-check <group> | gc`. `approve` only opens the page.

## The store

`packages/activation`, plain ESM because hooks load it. `<workspace>/.dodd/activation/`: `state.json` (what is approved; the rename of this file is the approval), `objects/` (the
approved bytes), `out/skills/` (copies for the agents), `requests.json` (requests, without any power). It belongs to one computer and never goes into Git.

- **No state, or a damaged one, supplies nothing.** Approve the current set again; the damaged file is kept beside it.
- **`state.json.lock` stays when a writer died.** It is never removed by age: make sure that no Dodd process writes, then delete it.

## Delivery

`claude-sync --attach` and `codex-sync --only attach` link a home's `skills/<name>` to the approved copy in `out/skills/`, never to the working folder ([attach.md](attach.md)). A copy
that differs from what was approved is built again; what can't be replaced is reported (`tampered-output`, `stale-output`). Antigravity gets the skills of the core and of the installed packs, not the workspace's.

## Checks

The Worktrees pack's Stop hook asks `approvedCheck` with the commands it found: the same as approved, they run; changed, the approved ones run and the change waits; new, paused or
damaged, nothing runs and one line says so. `wt verify`, typed by someone, runs the working version.

`wt land` of pack versions after 0.5.0 runs only the approved version, as the Stop hook does: a changed list waits and the approved one runs, and without an approved list it changes and
pushes nothing. A repository without check commands needs no approval. `wt verify --approved`, new in the same versions, runs the approved list by hand. Up to 0.5.0, `wt land` runs
the working version.

## Limits

- **A session started inside the workspace** loads `.claude/skills` and `.agents/skills` itself, from the working files. Session start, Review and doctor name the skills that differ.
- **A program that runs as you** can write the store directly. The guard in the hooks stops an agent's ordinary tools, not a determined one; a Codex home without trusted hooks has no
  guard.
