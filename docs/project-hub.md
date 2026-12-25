# Project hub: widgets, feeds, saves and triggers

A project folder is `content/projects/<slug>/` with a `project.yaml`. This page covers
the machine side of a project page: the data widgets show, the feeds and triggers the
owner configures, and what a granted project view may write. The page itself, reports
and the trusted app follow in later releases of v0.52.

## Paths inside a project folder

Every path Dodd reads or writes for a project page is resolved one way: each component
is checked with `lstat`, a link (symlink or junction) in any component is refused, and
the real path must stay inside the project folder.

`content/projects/<slug>/_local/` holds machine data: widget values written by the
project's own scripts and an app's saves. Git must ignore it. Migration
`0018-project-local-ignore` adds `**/_local/` to the workspace's `.gitignore` when the workspace
is in a Git work tree (its own repository or a folder of a parent one) and no line covers it; a
workspace outside Git needs nothing.

## Widgets

`ui.widgets[]` in `project.yaml` lists `{ id, label, source, refreshSec }`. `source` is
one of:

| `source` | Data |
| --- | --- |
| `{ file: "<id>.json" }` | `_local/widgets/<id>.json` in the project folder, at most 64 KiB of JSON. |
| `{ feed: "<name>" }` | The cached value of a feed configured for this project (below). |

A widget value is `{ value, unit?, label?, status?, updatedAt }`, where `value` is a
string (up to 200 characters), a number, a boolean or null and `status` is `ok`, `warn`
or `danger`. Anything else shows as `invalid`. Other states: `missing` (no file yet),
`pending` (no feed value yet), `revoked` (the feed is no longer configured for this
project) and `error` (the last fetch failed).

The Overview shows the status in words at the value: "OK", "Warning" or "Problem". `missing` and `pending`, and a value that is
null or empty, say "No value yet"; `invalid` and `error` say "Value unavailable", and the reason stands above the parts that
could be read.

Opening a project page only reads: a feed widget shows the cached value and how long ago it
was fetched. Its **Refresh** button (`POST /api/projects/<KEY>/feeds`, the dashboard page
only, 403 `browser-only`) fetches every widget feed again and names the ones that failed.

## Feeds and triggers

The owner configures them on this machine only, in `.dodd/machine.yaml` under
`providers.http`. A tracked file never makes Dodd call a URL or name a credential.

```yaml
providers:
  http:
    btc:    { kind: feed, url: "https://example.test/price.json", projects: [ATLAS], timeoutMs: 5000, refreshSec: 60 }
    deploy: { kind: trigger, url: "https://example.test/hooks/deploy", projects: [ATLAS],
              effect: "Starts the staging deploy", headers: { Authorization: { env: DEPLOY_TOKEN } } }
```

- `url` is `https:`. Plain `http:` is allowed only to a loopback address with
  `allowLoopback: true` (for a disposable test server). No credentials in the URL; no
  redirect is followed.
- `projects` is the scope. Another project gets nothing; removing the entry, or the
  project from it, revokes at once and no cached value is shown. The cached file is deleted
  by the next Refresh or app feed read, not by a page view.
- `timeoutMs` is 100 to 10000 (default 5000). `refreshSec` is 30 or more (default 60).
- A header value comes only from the named environment variable. It is never logged,
  cached, returned or shown.
- An entry with an unknown key or a bad value is ignored as a whole.

A **feed** is a `GET` that must answer JSON of at most 256 KiB. Its value is cached in
`.dodd/cache/project-feeds/<KEY>/<name>.json`, tied to the exact URL; an app's feed read
fetches it again after `refreshSec`, and the page's Refresh at once. A
redirect, a slow, oversized, non-JSON or failing answer, or a missing credential is an
`error`: only its reason is kept, in place of any older value, until the next good answer.

A **trigger** is a `POST` of `{ project, trigger, input }`, at most 16 KiB. Its answer's
status is kept; its body is not read. Every call needs the owner's confirm click in a
dialog that shows the destination (origin and path, never the query) and the `effect`
text.

## The trusted app and its grants

A project's app is `content/projects/<slug>/app/` with `view.yaml`:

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

Keys are strict. A save or trigger schema is the closed input schema of a pack tool. The whole
`app/` folder is one activation group, `view:<KEY>/app` ([activation.md](activation.md)), so what the
app may ask for is approved together with its code. The first "Approve current set" never
includes app code; each app is approved on its own in Review.

**Approving the code grants nothing.** Each capability is the owner's grant, kept in
`.dodd/project-grants.json` (private, per machine, never backed up, ignored by Git), one entry per
project, bound to the approved app digest. A newly approved revision has no grants until the
owner grants again; App access offers the earlier selection unticked.

A capability is on only when the core registers it, the approved `view.yaml` declares it, the
owner granted it and, for feeds and triggers, this machine configures it for the project.

| Route | What it does |
| --- | --- |
| `GET /api/projects/<KEY>/app/capabilities` | Each capability with `state` (`on` or `off`) and the reason it is off (`not-registered`, `not-declared`, `not-granted`, `not-configured`); the app's status and artifact; the grant store's `revision`; `readAt`, the time from before it was read; `earlier`, a selection made for another revision. Reads only. |
| `POST /api/projects/<KEY>/app/grants` | `{ actions, saves, feeds, triggers, artifact, ifRevision, confirmed: true }`. An owner click only (403 `browser-only`). 409 `stale` when the artifact or store revision is not what the page showed, or the app is not approved; 422 `invalid` for a name `view.yaml` does not declare. What is sent is the grant: revoking is a smaller set, and an empty set removes the entry. |

The lessons-hook guard blocks an agent's tool call that writes `project-grants.json`, posts to the grant
route, or drives a browser onto a project's `?tab=settings`, which holds App access, or one of its old names (`configuration`, `access`).

### App access

`/projects/<KEY>?tab=settings#pj-access` (frame `0053`; the old `?tab=access` leads there) is where the owner
decides. It is a section of Settings on any project with an `app/view.yaml`: one row for each thing the approved
`view.yaml` asks for, with what the app could do with it in plain words, **Granted** or **Not granted**, and one button,
**Grant selected capabilities** or **Revoke**. Each press asks one question first and is then saved at once, for this approved revision only
(its short digest stands under the rows). Nothing is granted by approving the app. A row says when what is granted does
nothing: a feed or trigger that isn't set up on this machine, a name the approved app no longer asks for, or a saved file,
feed or trigger without the action that carries it (`project.data.save`, `project.feed.read`, `project.trigger`), because the
action route needs both. What was granted for an earlier revision says so and is not granted.

The buttons POST to the grant route as the page's own click: the request carries `confirmed: true`
and the artifact and store revision the page showed. A page that is out of date (the app was
approved again, or another tab changed the grants) gets 409, grants nothing, says so and shows how it stands now.
A request from an agent, a script or the project's own frame
is 403. With the app not approved, damaged or invalid, the section says why, with a link to its item in Review; with the grant
file unreadable it offers nothing to grant.

The bar over the app itself (tab App) has its name, a link to App access, and a fold "What it may do" with the same rows,
each **Granted** or **Not granted**. A frame cannot navigate the owner to App access (`navigate` refuses it, like the
Review pages), and the agent guard blocks a browser tool that opens Settings or clicks Grant or Revoke. A refusal for scope shows the banner that
links here.

## Reports, the app and isolation

Project markup and code never run in the dashboard's origin. Each report or app is a document of
its own, built by the dashboard (its head, the View Kit, then the project's markup) and served by
`GET /api/projects/<KEY>/documents/<tab>?v=<version>` (409 when the report is another one by now; without `v` the one of now), or
`documents/app?rev=<approved digest>` for the app (409 for any other revision: a working change is never served). A refusal is a plain error document under the same policy, shown in the frame. Manifests are read leniently: another project's invalid `project.yaml` does not block this one; this project's own invalid manifest is a 409 error document. The response carries the policy in
its headers, so it holds even when the URL is opened directly in a tab:

```
Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src '<kit hash>' ['<app script hash>' ...];
  style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none';
  form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; frame-ancestors 'self'
X-Content-Type-Options: nosniff; Cross-Origin-Resource-Policy: same-origin; Cache-Control: no-store
```

The page shows it in `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" allow="">`.

- A report runs only the kit: its own scripts, inline handlers and `javascript:` links match no
  hash, and a form cannot submit. Every `<meta>` and `<base>` in project markup is renamed to an
  inert element when the document is built, so a `<meta http-equiv=refresh>` cannot move the
  frame. An `<iframe srcdoc>` in the markup is shown like a picture: it can't be pressed or scrolled, so give it its full height. A report is at most 1 MiB and loads no relative files (embed `data:` images).
- The frame may navigate itself (a plain link, or a script in an app). The page treats a second
  `load` of the frame as leaving: it closes the frame, ends its channel and the owner's focus, and
  says so. A page the frame was sent to cannot use the bridge before that either: it has neither
  the document's nonce nor its port (below). What remains: approved app code can still send data
  out by navigating its own frame to a URL that carries it, because the policy's `connect-src`
  does not cover navigation. The frame is closed afterwards, but the request has left.
- Whether a document is a report or the app is decided by the server, never by the markup.
- One frame shows one document. The page knows a document by the hash of all it is made of (the file, the kit's styles,
  the approved app), so when any of that changes the page takes a new frame, and as long as nothing changes it keeps the
  one that is there. A report that is being read is not taken away: the page looks at its file every second, says above the
  report that there is a newer version, and takes the new frame on **Show it** (or **Reload**). The page keeps its place. A report whose file is missing or can't be shown for a while stays open under a line that says so. The time, size and hash of a report come from the same reading as that version, and the frame asks for
  this version only. When the server refuses it, because the file changed since or the page came back from the browser's
  memory, the page is read again. **Reload** and **Retry** take a new frame, too. A new frame has to earn the owner's focus again, and the
  page never gives focus to a frame by itself, because that would count as the owner's input.
- Now and then the browser sends every press to the page after a frame was shown, and the document gets none. How often depends on how the
  frame starts, which was counted and not explained: a report starts transparent and behind "Loading", an app hidden and with another height
  than it gets. The page notices a dead frame by a press, or three moves in a row, that arrive at the `iframe` element, not at its very edge. It makes the frame
  narrower for a moment, twice at most, then takes a new one, once and only if the owner's input never reached the document. After that it says
  so and offers to reload the page. A press that arrived at the page gives the frame no focus and doesn't count as the owner's input.
- A report with a script of its own is shown with a notice that what the script draws is missing.
- The kit looks like the rest of the dashboard: it carries the colours, type sizes and corners of
  `@dodd/ui`, so a report needs no styles of its own. A report that brings some keeps them.
- `content/_kit/dodd-kit.css` (at most 64 KiB) is appended to the kit's styles. One that is larger,
  uses `@import` or names a `url()` other than `data:` is ignored with a notice.

**The bridge** is the only way out of a frame: `{ dodd: "view/1", id, type, ... }`, at most 64 KiB,
over a channel that belongs to one document:

1. The page puts a random nonce in the frame URL's fragment (`#n=<nonce>`). A fragment never
   reaches the server, and the frame sends no referrer.
2. The kit's `ready` is the only message the page accepts on the window: from that frame's window,
   with origin `null` and the right nonce, once, before any second load.
3. The page answers with a `port` message that transfers a `MessagePort`. The kit's first message
   on it is `hello` with the nonce again (a page that caught the port without the nonce gets
   nothing). Then every message and every reply goes over the port, never the window.

A page the frame is sent to (a link, an app's own script, before or after its load) has neither,
so it can post nothing the page acts on and receives no reply.

**Questions** (an `https:` link, a `project.trigger`) are asked one after the other, at most five at a time; the rest is
declined. Each starts with the focus on Cancel and takes no press in its first half second, also not on the cross or beside
it, because the frame chooses the moment. Escape and the cross decline, and an app always gets its answer. When a new version
of the document takes a question away, the page says so. An app takes a new version at once, an open report only after a press.

| Type | What the page does |
| --- | --- |
| `ready`, `resize` | Marks the frame started, sets its height: that of the document (120 to 100000 pixels), with nothing to scroll inside. An app, a report with a style that uses its window (a height in `vh`, a height in percent on `html` or `body`, `position: fixed`; the README of `packages/view-kit` has the rule), a report taller than that, or one whose height never rests, sends `fills` and gets the browser's window less the bar over it; what is longer scrolls inside. Until `ready` the page shows that it loads. After 5 s without it the page says so, with Retry: an app is closed then, a report that comes later is still shown. |
| `folds` | Reports only. Which folds (`<details>`) the reader has opened or closed against how the report has them: for each a number that stands for the headings over it (not a sole first-level heading, the report's title), its title, those of the folds around it, its tab, its id and what names the table row, list item or titled box it stands in, so no words of the report leave the frame. At most 200 folds and 50 messages in a second; a message of any other form is dropped without a reply. The page holds them as long as that tab of the project is shown, stores them nowhere, and hands them to the next frame (**Reload**, **Show it**). In the same report a fold is where it was; in a changed one only a fold that is the only one of its name, before and now, is taken for the same one, and every other fold stays as the report has it. This is in the View Kit, which the page puts into every report, also one that uses none of its elements; what folds by other means (a report's own script never runs) is not kept, nor is the tab that was chosen or a place scrolled to inside the frame. |
| `navigate` | Follows `/projects/<KEY>?tab=`, `/tasks?task=`, `/missions`, `/roadmaps/<slug>`, `/library…` (not a lessons or knowledge-update page) or `/review` (the list only), read as the browser resolves the address; each also with the dashboard's own address before it (`http://localhost:38472/…`, or the one the page is open at); asks before opening an `https:` link in a new tab. Another `http:` address is not opened, but shown to be copied, in the same queue as the questions. Anything else is not opened, and a notice says what to do: a file, a page of approvals, an address with a password in it. A link to a place in the document (`#…`) never gets here: the kit scrolls to it. The dashboard opens a link, not the frame: the middle button does nothing there. |
| `action` | Apps only. Forwards `{ action, input }` with the artifact it serves to `POST /api/projects/<KEY>/app/actions`, and nothing else the frame sent. A write or proposal goes only after the frame took focus through the owner's input in this page view; `project.trigger` first shows the page's own dialog with the effect and destination, and only its **Send** sends the confirm digest. A refusal for scope shows "The app has no access to …" with a link to App access until the owner grants it more of that action; the app keeps running. |

`POST /api/projects/<KEY>/app/actions` answers only a request with the dashboard page's own headers
(403 `browser-only`). A local process can forge those headers, so the lessons-hook guard blocks
an agent's tool call that posts to this route or clicks the confirm dialog's **Send** in a browser. It builds the actor and capability set from the grant store and the approved app
on every call, so a revoke or a newly approved revision takes effect on the next call. It answers
`{ ok: true, result, receipt }` or `{ ok: false, code }`; an outward action first answers
`confirm-required` with the digest and the dialog's text.

**Acceptance in a browser.** `node ops/scripts/project-isolation.acceptance.mjs` builds the
dashboard into its own dist folder, serves it over a disposable workspace with the hub fixture
(`ops/scripts/lib/project-hub-fixture.mjs`: a project with widgets, two reports and an app that
probes the sandbox and calls every action on load, a second project and an empty one) on a free
loopback port, and drives headless Chrome or Edge. It checks isolation (no request from the app
reaches a server, no script of a report runs, a navigated frame is closed), that loading and
refreshing change nothing, a save, a confirmed trigger and a revocation, axe and overflow at 390,
1024 and 1440, and saves screenshots. Opt-in, like the acceptance runner; it never opens the
owner's browser.

## Pages that Dodd renews

A page in `ui.nav[]` can name the script that makes it. Without `renew` a page is a file like any other, and nothing about renewing is shown.

```yaml
ui:
  nav:
    - id: pulls
      label: Pull requests
      path: reports/pulls.html
      renew: { run: ops/pages/build.mjs, args: [pulls], files: [ops/pages/lib.mjs] }
```

| Key | What it is |
| --- | --- |
| `run` | The script, `.js`, `.mjs` or `.cjs`, by its path from the workspace's root. |
| `args` | What it is started with: up to 20 texts, no absolute paths. |
| `files` | Every other file of the workspace that the script imports, up to 20. One that isn't named here doesn't load. |

**Update Dodd on every computer before you add `renew`.** A Dodd from before this entry doesn't know it, takes the whole `project.yaml` for not
valid, and shows none of the project's own tabs until the entry is gone. A `project.yaml` without `renew` stays as it is.

**Only what you approved runs.** The script, its `files` and how it is started (`how-it-starts.json` in Review: script, arguments, files, the
page it writes) are one approval, `view:<KEY>/page/<id>` ([activation.md](activation.md)). When one of them changes, the script doesn't run until you approve it
again, and the page says so. Node loads only these files, each with the approved bytes, and its own modules (`page-guard.mjs`), also in a thread or a
`fork` of the script. So a script can't use npm packages. What the script reads as data isn't part of the approval, and neither is another program
that it starts: look at both when you approve.

**A run.** `node <script> <args>` in the workspace's root. Its environment holds only what a Node script needs: the search path, the home and temp folders,
the language, the time zone and the system names of Windows, and Dodd's two folders, `DODD_HOME` (the workspace) and `DODD_CORE`. No other name of the
dashboard's environment goes through, so no key and no token does; a script that needs one reads it from a file of its own. It writes the page's file (`path`) itself, best in one go at its end. After two minutes it is ended with
everything it started. There is one run of a page at a time, in all of Dodd's processes: who asks meanwhile gets the result of that run.
A run made the page when the script ended with 0, the file is newer than before, it isn't empty, it is at most 16 MB, and a page with `<html>` has
its `</html>`. After any other run the page is again what it was, with its old time; where there was none, a half one is removed. When it can't be put back (no right to write there), the page says so.
A page's path may not run through a link.

**What is kept**, in `.dodd/pages/<KEY>/`: `<id>.json`, the last run with the time, the reason and the end of what the script printed (4000 characters,
through the masker for secrets, without this computer's paths); during a run `<id>.lock` and `<id>.before`, the page as it was. When Dodd is ended in the middle, or
the page couldn't be put back, that copy stays, and no other page takes its place: a later run that fails brings it back, a good one removes it. A record of the last run that can't be
read shows as "When it was renewed can't be read".

**When** is your choice in Settings, **Own pages**, kept in `.dodd/machine.yaml`, for this computer:

```yaml
pages:
  ATLAS:
    pulls: 30         # minutes, 5 to 10080; or never; or refresh, which is also the value of a page that isn't here
```

With minutes, the scheduler of the jobs looks every 30 seconds which pages are due: those whose last run, good or failed, on Refresh or not, ended so many minutes
ago, or that never ran. It runs them one after the other, beside the jobs. So it happens only while Dodd runs and its scheduler with it
(`DODD_SCHEDULER=0` turns it off), and not while the jobs are paused (`scheduler.paused`). A page whose time passed while Dodd was off is renewed once
at the next start. What it did stands in `.dodd/jobs/scheduler.log`. A script that waits for your approval isn't started. When Dodd stops during such
a run, the page is as before and is due again at the next start.

A value that can't be used, or a file that can't be read, counts as `never`, and the page and Settings say so.

| Route | What it does |
| --- | --- |
| `POST /api/projects/<KEY>/pages/<id>` | Runs the script, or waits for the run that is under way. 200 with `{ at, ok, why?, output, renewedAt }`; `ok: false` left the page as it was. 404 for a page without a script, 409 `never` or `not-approved`: nothing ran. |
| `PUT /api/projects/<KEY>/pages/<id>` | `{ every, was }`, `every` being the minutes, `refresh` or `never` (400 for anything else), `was` being what the page showed (null for one that can't be used). 409 `reason: "changed"` when it is another by now, 422 when `machine.yaml` can't be read, 503 while another writer holds it. |

`<id>` is the id in `project.yaml`. Both take only the dashboard page's own request (403 `browser-only`), and the lessons-hook guard blocks an agent's
tool call to this route and one that writes `.dodd/machine.yaml`.

## Actions a project view can be granted

Beside `task.get`, `task.update` and `knowledge.propose`
([tasks-and-mcp.md](tasks-and-mcp.md#actions-a-project-view-can-be-granted)):

| Action | Effect | What it does |
| --- | --- | --- |
| `project.data.save` | write | Checks `{ name, value, ifRevision? }` against the save's schema in the approved `app/view.yaml` and writes `_local/app/<name>.json` atomically. At most 256 KiB. `ifRevision` is the SHA-256 of the file last read, or `none`. Refused as `not-ignored` when Git would commit the file. |
| `project.feed.read` | read | The cached value of a granted feed, as `{ state, value?, fetchedAt?, reason? }`. `state`: `ok`; `pending`, not fetched yet; `error`, the last request failed: there is no value, and `reason` says why (up to 0.65.0 this was `pending`). A feed that is no longer granted or configured is refused as `out-of-scope`. |
| `project.trigger` | outward | `{ name, input }`. The input is checked against the trigger's schema first; then the call answers `confirm-required` with a digest of the action, input and destination, bound also to the project, the trigger and the full URL (query included), until the owner's click confirms that digest. Changing any of them afterwards voids it. The result comes after the request finished. |

Only a host gives these actions a capability set, computed from what the core
registers, what the approved `view.yaml` declares, what the owner granted and what this
machine configures. A view's own request never adds to it.
