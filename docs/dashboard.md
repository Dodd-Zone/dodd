# Dashboard

<http://localhost:38472>, while Dodd runs. It reads your files at each request and writes back to the same files. This page has what all pages share; each page has
its own file.

## Pages

| Menu | Pages |
| --- | --- |
| **Overview** `/` | [How work and workspace are doing](dashboard/overview.md) |
| **Review** `/review` | [What waits for your decision, and what you decided](dashboard/review.md) |
| **Projects** `/projects` | [The list](dashboard/projects.md), [one project](dashboard/project.md) |
| **Work** | [Tasks](dashboard/tasks.md) and [their settings](dashboard/task-settings.md), [Missions](dashboard/missions.md), [Roadmaps](dashboard/roadmaps.md), [Inbox](dashboard/inbox.md), [Inbound](dashboard/inbound.md) |
| **Knowledge** | [Library](dashboard/library.md), [Lessons](dashboard/lessons.md), [Health](dashboard/health.md) |
| **Activity** | [Sessions](dashboard/sessions.md), [Feed](dashboard/feed.md) |
| **System** | [Jobs](dashboard/jobs.md), [Versions and updates](dashboard/versions.md), [Providers](dashboard/providers.md), [Feedback](dashboard/feedback.md), [pages of packs](dashboard/pack-pages.md) |

Everywhere: [search and commands](dashboard/command-palette.md) (Ctrl K), [Capture](dashboard/capture.md) (`n`), [on a phone](dashboard/phone.md). `display.pages` in
[configuration.md](configuration.md) hides pages of Work.

## Keyboard

`?` shows the keys and switches the single-letter ones off.

| Key | Where | Does |
| --- | --- | --- |
| Ctrl K / Cmd K | everywhere | Search; `#` for tasks, `>` for commands |
| `n` | everywhere | Capture |
| `1` to `7` | everywhere | The seven places of the menu |
| `j` `k`, ↑ ↓ | lists | Next, previous; an open record follows |
| `/` | lists | Search |
| Enter, Esc | lists | Open, close |
| `r`, `m` | Library | Refresh; mark a report read or unread |
| `e`, `o` | Inbound | Archive or restore; open at its source |
| Ctrl S | notes | Save |
| Ctrl Enter | forms, comments | Send |

## Who may call it

Only this computer. The rules are in [Safety rails](architecture.md#safety-rails). In addition:

- **Decisions that are yours** (approving, applying, granting, posting an issue) work only from the dashboard's own page. A script gets 403 `browser-only`.
- **Every page has a content security policy.** By default the browser only reports what breaks it; `DODD_CSP=enforce` blocks.
- **Pictures from other websites** load after a click, so that a document cannot tell anyone that you opened it.

## Look

For changes to the dashboard. The parts are in the component library, `packages/ui`, with examples; how lists, records and forms are put together is in
[page-kit.md](dashboard/page-kit.md).

- Dark only. Emerald is for what you can press and what is chosen. Coral, amber, emerald and blue mean blocked, attention, done and active, always with an icon and
  a word.
- The heading is the page's name as on its tab, not the name of the section (Review is the exception). Search fields and filters have the edge `--dodd-color-outline`:
  at least 3:1 on what is behind them.
- Colours and sizes come from the tokens (`--dodd-*`). `gates/README.md` in the app lists the checks that stop new raw ones.
- Fonts come with Dodd (SIL Open Font License); the page fetches nothing.
- **The address holds the state:** an open record and the filters are in it, so a link and Back work. Use `lib/use-detail-param.ts` and `lib/filter-params.ts`.
- An address that moved gets a row in `lib/redirects.mjs`.
- Below 760px there is no menu at the side, a list's rows are cards and an open record is a page.
- What cannot be read is named. It is never shown as empty or as 0.

How the dashboard is tested: [tests.md](dashboard/tests.md).

## Needs you rules

The brief (`dodd_brief`, `GET /api/brief`) tells an agent at the start of a session what needs you. Rules: `lib/data/attention.ts`.

| Weight | What |
| --- | --- |
| Critical | A job that runs for more than 30 minutes, failed, or failed three times in a row |
| Attention | A job that was refused a tool or is late; an open question; a task that is overdue or unreadable; a lesson that did not help; lessons paused |
| Notice | A new release; tasks due today or ready for an agent; sessions without a task; lesson candidates and changes; unread reports of today; what packs report |

## HTTP API

Under `/api`. Everything except GET, HEAD and OPTIONS is a write. An id is a path below `content/`, for example `missions/2026-10-01-x/README.md`. A write that
carries an old version gets 409. Routes named `…/record` and `…/events` serve the dashboard's own panels.
A page listens for changes only while you see it, and is read again when you come back to it.

| Route | Does |
| --- | --- |
| `GET /search?q`, `GET /names?q&kind` | Searches texts; searches names |
| `GET /items?view&kind&job&status&tag&q` | Library items |
| `POST /items/move-inbox` | Makes a typed item of a note: `{id, toKind, toSlug?}` |
| `POST /missions/move` | Sets a mission's status |
| `POST /reports/read`, `POST /bulk-read` | Marks reports read |
| `GET`, `POST /inbox`; `GET`, `PATCH`, `DELETE /inbox/note` | Notes: list, capture `{text, source?}`, edit with `ifMtime`, delete |
| `POST /inbox/triage`, `/inbox/archive`, `/inbox/restore` | Makes tasks of a note; puts it away; brings it back |
| `GET /inbound`, `POST /inbound/archive`, `POST /inbound/promote` | Items from outside; archives one; makes a task of one (only from the dashboard's own page) |
| `GET`, `POST /tasks`; `GET`, `PATCH`, `DELETE /tasks/:id` | Tasks. PATCH with `ifUpdated` and `ifValues`, what you saw in the fields you change; `null` clears a field |
| `GET`, `POST /tasks/:id/comments` | Comments |
| `GET`, `PUT /tasks/settings` | Statuses, priorities, projects |
| `GET`, `POST /tasks/trash` | What was deleted; brings one back |
| `POST /tasks/projects`, `PUT /projects/<KEY>`, `GET`, `PUT /projects/<KEY>/settings` | Adds a project; edits its manifest |
| `GET /projects/<KEY>/worktrees` | Its worktrees ([shape](modules-and-packs.md#worktree-facts)) |
| `/projects/<KEY>/documents`, `/projects/<KEY>/app` | Reports and apps of a project ([project-hub.md](project-hub.md)) |
| `GET /project-context`, `GET`, `POST /knowledge-updates` | [Project knowledge](project-context.md) |
| `GET /sessions/list`, `GET /sessions`, `POST /sessions/:id/track` | Sessions; links one to a task |
| `GET /jobs`, `GET /jobs/:name`, `GET /jobs/:name/log?run&from` | Jobs, last runs, a log in parts |
| `POST /jobs/:name/enabled`, `/schedule`, `/note`, `/trigger` | Switches, plans or runs one. **A Claude job costs tokens** |
| `GET`, `POST /jobs/pause` | Pauses all scheduled runs |
| `GET /jobs/facts`, `GET /jobs/outside` | Failing, on since, tokens; schedules of other tools |
| `GET`, `POST /decisions`, `POST /decisions/:id/answer`, `/withdraw` | [Questions](tasks-and-mcp.md#decisions-queue) |
| `/rounds/…` | [Rounds of questions](tasks-and-mcp.md#rounds-of-questions) |
| `GET /review/queue`, `/review/item`, `/review/history`; `POST /review/reject-several`, `/review/ask-for-changes` | [Review](dashboard/review.md#as-data) |
| `GET /ties`, `GET /counts` | What waits and who works, per project; the numbers of the menu |
| `GET /lessons`, `GET /lesson?id`, `POST /lessons/:id`, `POST /lessons/candidates` | [Lessons](lessons.md) and their queue |
| `POST /proposals` | Decides an idea for Dodd |
| `GET`, `POST /activation` | [Approval](activation.md) of skills, checks and apps |
| `POST /roadmaps/pr-status` | **Refresh** of a roadmap's pull requests |
| `GET /feed` | What changed |
| `GET /brief[?format=json]` | The brief, at most 3000 characters |
| `GET /health`, `GET /health/content` | Whether each part answers; what is wrong in the content |
| `/install/update`, `GET /install/history`, `POST /packs/:id/enabled` | Updates; a pack on or off |
| `POST /fs` | The folder picker: names only, inside allowed folders |
| `/feedback` | Feedback reports |
