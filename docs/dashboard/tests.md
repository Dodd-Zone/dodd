# Tests of the dashboard

## Every state of a page

`node apps/control-plane/e2e/lab.mjs` opens a page of the dashboard in one of its states (loading, empty, a source that can't
be read, a very long title) with made-up data, and takes its picture or its texts. A state has a name and a row of the
redesign's acceptance list: `P16 source-unreadable` is the Projects list whose decisions can't be read.

```bash
node apps/control-plane/e2e/lab.mjs list                                   # every row: which states are ready, what the others wait for
node apps/control-plane/e2e/lab.mjs check P16                              # is every state reached?
node apps/control-plane/e2e/lab.mjs pictures P16 loading empty --widths 1920,390
node apps/control-plane/e2e/lab.mjs texts P05,P16                          # every text, tooltip and name for screen readers, in texts.md
node apps/control-plane/e2e/lab.mjs open P16 empty                         # serve it, print the address
```

Files go to `apps/control-plane/screenshots/lab/<row>/` (`--out` for another folder; git ignores this one). The other options
are at the top of the file.

- **Each state has a workspace and a dashboard of its own,** on the build `.next-e2e`, whose clock and the browser's stand at
  one moment. So the same state is the same picture, byte for byte, on one computer with one browser.
- **No picture of a wrong state.** A state says which words the page has to show. If they are missing, before or after the
  picture, there is no file, the command names what the page says instead, and its exit code is 1.
- **Add a state** in `e2e/lab/states/<page>.mjs`: `url`, `change` (what to change in the files), `act` (what to do on the
  page), `expect` and `never` (what it has to show, and what not). A state that can't be shown yet is a text that says what it
  waits for. `hold: "<words>"` keeps the page loading from there on, `cut` ends the answer there.
  An `act` that changes a file while the page is open waits for `listening()` first, and says `once: true`.
  A fixture that is a program of its own is started with `run("<file>", ...)`: it gets the same clock, and counted ids.
- **It stays in its workspace.** The dashboard of a state refuses to run a job, to update and to restart, also with `open`.
- **Add a page:** copy `states/projects.mjs`, name its export like its row, and say something about every state of the row. The file is found by itself; `states/` holds nothing but such files.
- **In CI** only `e2e/fixtures/lab.selftest.mjs` (the list is whole, the files are the same on every run) and
  `e2e/specs/40-lab.spec.mjs` run: each page's usual state, that no other state's words are on it, and one state twice.
- **Every state of every page** takes minutes, so it runs only by name, in three parts side by side: `gh workflow run
  browser-specs.yml --ref <branch> -f specs=lab-all-1`, and the same with `lab-all-2` and `lab-all-3`. A state that isn't
  reached, or that has an error in the browser, is a failed test with its name.

## Acceptance runner

`pnpm --filter @dodd/control-plane acceptance` (or `node ops/scripts/acceptance-runner.mjs`)
is an opt-in browser check for dashboard page changes; it is not a CI job (the flows are the
[end-to-end suite](#end-to-end-suite)). It builds
the control plane into its own dist folder, serves it over a small synthetic workspace
on a free loopback port (never 38472-38475, scheduler and MCP off, `DODD_NO_BROWSER=1`),
and drives a headless Chrome or Edge in the dark theme, then removes the build and the
workspace. For each route, at 390x844, 1024x768 and 1440x900, it:
- runs axe-core and fails on serious or critical findings;
- fails when `scrollWidth` is wider than the viewport;
- saves a full-page screenshot to a temp folder, for PR evidence.

On the `--dialog-routes` (default `/missions`) it also opens the palette from the top
bar's search button and checks that focus moves inside, that Tab keeps to the dialog in DOM
order, that Escape closes it and that focus returns to the button.

| Flag | Meaning |
| --- | --- |
| `--routes /a,/b` or `--routes-file f.json` | Routes to visit (a JSON array of paths). Default: every static page route except the legacy redirect `/pulse`. In Git Bash set `MSYS_NO_PATHCONV=1` so `/` is not rewritten to a Windows path. |
| `--dialog-routes /x` | Routes that get the dialog check. The route needs the top bar's `.tb-search` (desktop widths). |
| `--out <dir>` | Where screenshots, `report.json` and `summary.md` go (default: a new temp folder). |
| `--browser <exe>` | Chrome or Edge to use. Without it the runner tries Chrome, then Edge, then Playwright's own Chromium; no browser is downloaded. |
| `--skip-build`, `--keep`, `--no-fail` | Reuse the previous build (it needs an earlier run with `--keep`, which leaves the build in place); keep the build and workspace; exit 0 with findings. |
| `--selftest-browser` | Run the checks against fixture pages (overflow, unnamed button, image without alt, no focus trap, no focus restore, Escape not closing, a clean page, a dialog that focuses its container) and exit; needs a browser, no server. |

Limits: overflow is the page's `scrollWidth` only, so a clipped or inner-scrolling region is not seen, and only the palette's Tab order is checked, not each page's. Ctrl-C stops the server and removes the build and workspace.

A page PR (package J) runs it over the routes it touches, pastes `summary.md` and the
screenshots into the PR, and fixes what it reports. Playwright and axe-core are dev
dependencies of `apps/control-plane` only.

## End-to-end suite

`pnpm --filter @dodd/control-plane e2e` (or `node apps/control-plane/e2e/run.mjs`) drives the
dashboard like a person, in a headless Chrome or Edge, and fails when a flow breaks or a page
breaks a layout rule. Every UI change runs it; CI runs it as the
`dashboard-e2e-1` to `-4` jobs side by side (GitHub-hosted `ubuntu-latest`; about 4 minutes a part with
the install and the build; they run when the `dashboard` group is selected), and `dashboard-e2e` is green when all four are. It is built on `playwright-core` and Node's test runner, both already in the repo.

It builds the control plane into `apps/control-plane/.next-e2e` (kept for `--skip-build`),
generates three disposable workspaces with `e2e/fixtures/e2e-workspace.ts`, serves each on a free
loopback port (never 38472-38475; scheduler, MCP and widget off; `DODD_NO_BROWSER=1`; the
sessions homes point at fixture folders), runs the files in `e2e/specs/` with `node --test`, and
removes the workspaces. The build and serve harness is `ops/scripts/lib/dashboard-harness.mjs`,
shared with the acceptance runner.

| Flag | Meaning |
| --- | --- |
| `--skip-build` | Reuse `.next-e2e` from an earlier run. |
| `--only <s>` | Only the spec files whose name contains `<s>`, or one of several with commas between them (`--only system,ui-rows`). A name that matches no file stops the run. |
| `--shard <part>/<parts>` | One of several parts of the spec files (of those `--only` leaves), for example `--shard 2/4`. Each file is in exactly one part; the parts are filled by the seconds each file took (`e2e/lib/shard.mjs`, the run prints them), so they take about as long as each other, and a new file needs no entry. A wrong text, or a part with no file, stops the run. |
| `--list` | Print the spec files this call would run, and stop. |
| `--serve-only` | Build, generate and serve, print the three addresses and wait for Ctrl-C: for exploring a page the way a spec sees it. |
| `--examples` | With `--serve-only`, populate the read-only copy with a lesson candidate, an improvement proposal and a sample project app with no grants. |
| `--keep`, `--out <dir>`, `--browser <exe>`, `--concurrency <n>` | Keep the workspaces; put screenshots and server logs in `<dir>`; use this Chrome or Edge; spec files at once (default 3; 2 on a machine with fewer than 4 CPUs). |

**A workspace as big and uneven as a real one:** 133 open tasks, 579 next steps, 64 proposals, 200 sessions, 34 active missions.
No test run builds it unasked. From `apps/control-plane`:

```bash
node --import tsx e2e/fixtures/e2e-workspace.ts lab <dir> [<scenario>...]
```

It prints the environment to start a dashboard with (`root` is its `DODD_HOME`). Take all of it: `DODD_SCHEDULER=0` keeps the
made-up jobs from really running, and some of them would ask Claude. A scenario makes one thing go wrong: `job-fails`,
`step-drifts`, `proposal-stale`, `release-waits`, `task-overdue`, `pack-breaks`. The same `E2E_NOW` gives the same files.
`scripts/lab-size.selftest.ts` reads every count and scenario back as the dashboard does; only next steps, which no page reads, are counted in the files.

A failing step saves a screenshot to `<tmp>/dodd-e2e/<run>/out` (the path is printed), and the
failure message names every violation it found.

**On GitHub instead of your machine.** `browser-specs.yml` runs only the specs you name, on any branch that has this
file, and keeps the pictures they take for 7 days:

```bash
gh workflow run browser-specs.yml --ref <branch> -f specs=outside-pictures,08-settings
gh run download <run> -n browser-specs -D <folder>
```

Most specs save a picture only when they fail. A spec saves one with `await shot("name")` in a `flow`, or with `page.screenshot` into the folder
`process.env.E2E_OUT`. A spec only for pictures goes on a throwaway branch, not into the pull request. The run is no
test of a pull request: only `ci` tests everything. But it does count on its commit. While it runs, and for good when it
failed, `evidence.mjs check` refuses that commit, and so does the council's PASS. So try things out on a branch with a
commit of its own, and look at the names twice before you start it on a pull request's last commit.

For screenshots run `node apps/control-plane/e2e/run.mjs --serve-only --examples`
from the checkout. Use the printed `ro` address for populated pages and `empty`
for the empty case. The runner prints the corresponding workspace paths.
The example generator requires an empty read-only run folder under the real
temporary root and creates its workspace exclusively. It verifies the queues
and the sample app before serving. If generation fails, stop and start a fresh
run. Never infer the newest run from a PID or wildcard, reuse another run's
root, or clear state after a directory change. Ctrl-C lets the runner clean
up its own copy. To test the generator alone, run
`node apps/control-plane/e2e/fixtures/examples.selftest.mjs`; CI runs it with the other
self-tests of the dashboard.

**The workspaces.** `full` has 3 projects and 16 tasks, owner questions (two with long answer
options, one copied from a real phone screenshot), 15 inbox notes, missions and roadmaps, lessons
and activation changes waiting, knowledge updates, Claude and Codex sessions, a pack with inbound
sources and a page, jobs with run history and log files (healthy, a failing streak, degraded,
manual, never run, off) and a project with long Windows paths. `empty` has only a config. Dates are
relative to `E2E_NOW` (default: now), so "due Friday" means the same on every run; specs assert
structure, never a relative word. The checkout folder is long on purpose (the pack page shows it).
Two `full` copies run: `ro` for read-only specs and `rw` for specs that write. A write spec uses
entities of its own, and each viewport its own entities, so reruns and the two viewports never
collide.

**Shared assertions** (`e2e/lib/assertions.mjs`; `e2e/specs/00-assertions-selftest.spec.mjs` runs each
against fixture pages that break exactly one rule and pages that keep it):

| Assertion | Rule |
| --- | --- |
| `expectNotClipped` | No visible text or control extends past the viewport or past an ancestor that hides overflow. A short strip or a table wrapper that scrolls sideways is fine; a tall region that overflows by accident is not (the Tasks board is allow-listed). |
| `expectReachable` | After every scroller is at its end, no control near the bottom of the screen is under a fixed or sticky bar, sheet or the tab bar. |
| `expectTargets` | Every control is at least 44px each way on the phone (a checkbox in a label counts as the label; inline links are exempt). |
| `expectDetailPattern` | A detail opens as an inspector (desktop: inside the viewport) or sheet (phone: a dialog filling the screen with focus inside), has a `?param=` URL, and closes on Escape (dropping the param) and on Back without leaving the page. |
| `expectSingleFrame` | A dialog is drawn once, with no second bordered box filling it. |
| `expectPersisted` | A write is still there after a reload. |

**The 17 cases**, each at 390x844 (touch, Android user agent) and 1440x900 (`layout.sweep` also at
768x1024 and 1024x768):

| # | Case | Covers |
| --- | --- | --- |
| 1 | `shell.nav` | Every rail or More link, Back and Forward, deep links, unknown ids, 404s |
| 2 | `capture.triage` | Capture, Inbox order, Process a note into a task |
| 3 | `tasks.crud` | Create task, edit, status, comment, the four views, the inspector |
| 4 | `tasks.from-roadmap` | A task from a step of a roadmap is the panel of the Tasks page |
| 6 | `review.knowledge`, `review.activation`, `review.lessons` | The confirm box, the write, and the item gone from the queue |
| 7 | `system.jobs` | The open job: run history with its logs, switch off and on, Run now |
| 8 | `settings` | Task settings (rename, manifest-backed fields, Save bar), a pack in Versions |
| 9 | `projects.hub` | Every hub tab |
| 10 | `missions.roadmaps` | The mission inspector and its title, roadmaps |
| 11 | `library`, `library.own-change`, `library.day` | The Library pages, an item beside the list; its own changes without a reload; days in the workspace's zone |
| 12 | `inbound.sessions` | Inbound Details, a session's inspector, Back |
| 13 | `palette` | Ctrl K, More, Search, query, Enter, Escape |
| 14 | `empty` | Every main route in the empty workspace, and capture |
| 15 | `layout.sweep` | 25 routes at four widths: clipping and reachability |
| 16 | `shell`, `shell.collapse`, `shell.bar` | Every old and new address (final address, h1 in the top bar, rail destination, tab), the rail and bar sizes, search and Capture, the trail, keys 1-7, the phone header and tabs, a detail page without tabs, More; the bar at 768 |
| 20 | `page.reads` | Opening a roadmap or a project sends only GET and changes no workspace file; its Refresh, and a failed one. Its own server and workspace |
| 25 | `pictures.click`, `pictures.look`, `pictures.enforce` | A picture from another website: no request before the click, one after it, on every page that renders Markdown, also with `DODD_CSP=enforce`; the look, a failure, the owner's own pictures. Its own servers and workspace |
| 27 | `page-kit.*` | What every list page does, on the kit's example page: address, count, states, focus, widths |
| 28 | `roadmaps.*` | The Roadmaps list, its refresh when a file changes, and a roadmap's question answered on Review. Its own server and workspace |
| 29 | `projects.*` | The Projects list: its numbers, order and states, the labels that are no project, and files that can't be read. Its own server and workspace |
| 30 | `tasks.list`, `tasks.phone`, `tasks.address`, `tasks.panel`, `tasks.groups`, `tasks.broken`, `tasks.widths`, `tasks.many` | The Tasks list: its counts, groups and links, the open task beside it with text that is not saved yet, files that can't be read, widths, and 461 tasks. Its own server and workspace |
| 31 | `record.*` | What every record of the kit does, on its example page: open and close, sheet, phone, keys, a window that changes its size, changes, typed text and leaving, its own page |
| 32 | `inbox.*` | The Inbox list: waiting, processed and archived notes, the open note and its actions, text that stays while the list changes, and files that can't be read. Its own server and workspace |
| 33 | `jobs.*` | The Jobs list: groups, states, schedules in the workspace's zone, old addresses, the read every minute with typed text, the switches, the scheduler's states, what can't be read, and Retry on a phone ten times. Its own server and workspace |
| 36 | `overview.*` | Overview: its numbers and where they lead, quiet, late and unread, changes that show without a reload, new entries, keys, widths, old addresses. Its own servers and workspaces |
| 37 | `library.*` | The Library list: filters, old addresses, Mark all read, the open document, typed text that is never lost, and files that can't be read. Its own server and workspace |
| 38 | `review.list` and the other `review.*` of that file | The Review queue, its panel and an item's own page: every kind read and decided, several rejected or declined at once and in part, a paused set shown and approved, changed or decided elsewhere while open, late answers, a double press, posting in public, failures, stores that can't be read, a file that can't be shown, the window and the phone. Its own servers and workspaces, and a stub for `gh` |

**Known failures.** A bug that exists today is a step wrapped in `bug("B01", title, fn, { on, reason })`
and listed by id in `e2e/known-bugs.json`. While the id is listed the step must fail (the run stays
green and prints `known failure B01: …`); when it starts to pass, the run fails with "B01 passes
now: remove it from known-bugs.json". So a fix PR removes its own ids from the file, and a bug
cannot come back unnoticed. `on` names the viewports where the bug exists (the step is required
elsewhere). `reason` is required: a regular expression for what the failure says while the bug
exists. A failure with another message (a selector that rotted, a changed word) fails the run with
"B07 fails for another reason", so a step cannot stay "known" after its page changed. The ids
B01 to B22 are those of the v0.52 bug hunt (a bug that is no longer reproduced has no step); B23 to
B25 were found by the sweep. Ids are never reused: a fixed id leaves the file and its step stays, now required.
A step that is not wrapped is required.

**Writing a spec.** A spec registers a flow with `flow(name, { server: "ro" | "rw" | "empty", kinds, parallel }, async ({ page, kind, phone, go, bug, write }) => { … })`
from `e2e/lib/spec.mjs`; it runs once per viewport, with a fresh browser context. Use `go(url)`
(it waits for hydration and for the page to stop growing, because many pages fetch in the browser),
roles and visible text over class names where the page offers them, and your own entities on `rw`.
Wrap a click that saves in `write(() => …)`: it waits for the server's answer to the write, so the next
step cannot navigate away mid-request. Wait on a condition (`eventually`, a locator), not a fixed sleep.
Run one file against a live server with `--serve-only`, then
`E2E_RO=<ro address> E2E_RW=<rw address> node --test e2e/specs/04-tasks-from-roadmap.spec.mjs`.

**Not covered.** A real phone (dynamic toolbar, `100vh`, safe areas, the on-screen keyboard),
Safari, Firefox, swipe gestures, loading skeletons and `error.tsx`, the horizontal strips that
cut words without a scroll cue (B16, B17, B18), Claude-job Run now (it costs tokens), and visual
fidelity to the design.
