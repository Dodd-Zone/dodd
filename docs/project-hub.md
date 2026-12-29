# A project's own pages, numbers and app

A project's folder `content/projects/<slug>/` can hold more than facts: **reports** (HTML pages), **widgets** (numbers on the Overview) and one **app** that may do things you granted. This page is for
who builds them. What the page of a project looks like: [dashboard/project.md](dashboard/project.md).

Dodd follows no link in a project's folder. `_local/` holds the data of this computer (widget values, saves of the app); Git must ignore it (`**/_local/` in the workspace's `.gitignore`).

## Reports

An entry of `ui.nav[]` in `project.yaml`, or any other `*.html` in the folder or its `views/`. A report runs no script of its own: make the page before, with its content in it. It gets Dodd's colours and elements
from the View Kit (`packages/view-kit`); `content/_kit/dodd-kit.css` (up to 64 KiB, without `@import`) adds your styles to every report.

## Widgets

`ui.widgets[]` lists `{ id, label, source, refreshSec }`.

| `source` | Where the value comes from |
| --- | --- |
| `{ file: "<id>.json" }` | `_local/widgets/<id>.json`, up to 64 KiB, written by your own script |
| `{ feed: "<name>" }` | A feed that you set up on this computer |

A value is `{ value, unit?, label?, status?, updatedAt }`: text up to 200 characters, a number, true or false, or null; `status` is `ok`, `warn` or `danger`. Without a value the Overview says "No value yet"; with one it can't use,
"Value unavailable" and why. Opening a page asks no server. **Refresh** does.

## Feeds and triggers

You set them up on this computer, in `.dodd/machine.yaml`. A file in Git can never make Dodd call an address or name a key.

```yaml
providers:
  http:
    btc:    { kind: feed, url: "https://example.test/price.json", projects: [ATLAS], timeoutMs: 5000, refreshSec: 60 }
    deploy: { kind: trigger, url: "https://example.test/hooks/deploy", projects: [ATLAS],
              effect: "Starts the staging deploy", headers: { Authorization: { env: DEPLOY_TOKEN } } }
```

- A **feed** reads JSON (`GET`, up to 256 KiB) and keeps the last value. After a failed request there is no value, and `reason` says why.
- A **trigger** sends `{ project, trigger, input }` (`POST`, up to 16 KiB). Each call asks you first, in a dialog that shows where it goes and its `effect`. The answer's status is kept, its content isn't read.
- `url` is `https:`; `http:` only to this computer, with `allowLoopback: true`. No password in the address; a redirect isn't followed.
- `projects` says who may use it. Take a project out and it stops at once.
- A header takes its value from the environment variable you name. It is never shown or logged. Dodd gets the variable when it starts: after you added an entry with a new one, close Dodd and
  start it again. Until then the reason is `restart-dodd-for-credential`.
- `timeoutMs` 100 to 10000 (5000), `refreshSec` 30 or more (60). An entry with a mistake is left out as a whole.

## The app

`content/projects/<slug>/app/` with a `view.yaml`:

```yaml
schema: dodd.view/1
label: Atlas workspace
entry: index.html                 # body markup
scripts: [app.js]                 # inlined in this order
styles: [app.css]
actions: [task.get, task.update, knowledge.propose, project.data.save, project.feed.read, project.trigger]
saves:    { notes: { schema: { type: object, properties: { text: { type: string, maxLength: 4000 } }, required: [text], additionalProperties: false } } }
feeds:    [btc]
triggers: { deploy: { schema: { type: object, properties: {}, additionalProperties: false } } }
```

An app works after two decisions of yours. They are apart, because approving code doesn't say what it may do:

1. **Approve the code** in Review: the whole folder, `view:<KEY>/app` ([activation.md](activation.md)). A change waits, and the approved version goes on.
2. **Grant what it may do**, below. A new version starts with nothing granted.

| Action | What it does |
| --- | --- |
| `task.get`, `task.update`, `knowledge.propose` | [tasks-and-mcp.md](tasks-and-mcp.md#actions-a-project-view-can-be-granted) |
| `project.data.save` | Writes `_local/app/<name>.json`, up to 256 KiB, after a check against the save's schema. `ifRevision` is the SHA-256 of the file last read, or `none`. Refused as `stale`, with nothing written, when the file isn't that one any more or another save is at work: read it and save again. Refused as `not-ignored` when Git would commit the file |
| `project.feed.read` | `{ state, value?, fetchedAt?, reason? }`; `state` is `ok`, `pending` (not fetched yet) or `error` |
| `project.trigger` | `{ name, input }`. Runs only after your **Send** in the page's dialog, for exactly this input and address |

### App access

`/projects/<KEY>?tab=settings#pj-access` has one row for each thing the app asks for, **Granted** or **Not granted**, and **Grant selected capabilities** or **Revoke**. An action and its save, feed or trigger are both needed; a row says
when one is missing. Grants are kept in `.dodd/project-grants.json`, on this computer only, for one version of the app; a revoke counts from the next call.

| Route | What it does |
| --- | --- |
| `GET /api/projects/<KEY>/app/capabilities` | Each capability, `on` or `off`, with the reason (`not-registered`, `not-declared`, `not-granted`, `not-configured`) |
| `POST /api/projects/<KEY>/app/grants` | `{ actions, saves, feeds, triggers, artifact, ifRevision, confirmed: true }`. 409 `stale` when the app or the grants changed since the page was read |
| `POST /api/projects/<KEY>/app/actions` | `{ action, input }`: `{ ok: true, result, receipt }`, or `{ ok: false, code }`; a trigger first answers `confirm-required` |
| `POST /api/projects/<KEY>/feeds` | Fetches every widget feed again |

The three `POST` routes answer only the dashboard's own page (403 `browser-only`). A program on this computer can imitate that, so the guard in the hooks also stops an agent that calls them, or that clicks these buttons in a browser.

## How reports and apps are kept apart

Project code never runs as part of the dashboard. Each report or app is a document of its own (`GET /api/projects/<KEY>/documents/<tab>`), in a frame with `sandbox="allow-scripts"` and a policy in its **headers**, so it also holds when somebody
opens the address directly:

```
Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src '<kit hash>' ['<app script hash>' ...];
  style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none';
  form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; frame-ancestors 'self'
```

- A frame can load nothing from outside. **What remains:** the code of an approved app can send data out by moving its own frame to an address. Dodd then closes the
  frame, but the request has left. In a report only the kit's script runs; in an app, the scripts you approved.
- The server decides what is a report and what the app; the content of the file doesn't.
- A frame that goes to another page is closed.

**The bridge** is the only way out: messages `{ dodd: "view/1", id, type, ... }`, up to 64 KiB. The page puts a random number into the frame's address (`#n=`), accepts one `ready` with it from that window, and hands over a `MessagePort`;
from then on everything goes over the port. A page that the frame was sent to has neither number nor port.

| Message | What the page does |
| --- | --- |
| `ready`, `resize` | Sets the frame's height. An app, and a report that uses the window's height, gets the window. After 5 s without `ready` it offers **Retry** |
| `folds` | Reports: remembers which folds were open, for **Reload**. It gets numbers, no words of the report |
| `navigate` | Opens a page of Dodd (project, task, mission, roadmap, library, the list of Review), and asks before an `https:` address. Files, `http:` and pages where you approve something are never opened |
| `action` | Apps only. A write goes only after you pressed something in the frame |

Questions come one after the other, five at most, with the focus on Cancel; a press in the first half second doesn't count, so nobody can make you confirm by a press meant for something else.

**Test:** `node ops/scripts/project-isolation.acceptance.mjs` tries to break out of a frame in a real browser, by hand, not in CI.
