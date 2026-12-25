# Health `/library/health`

**Health** (`/library/health`) shows what is structurally wrong and who fixes it. It writes nothing. Its rows stand in
three groups that open and close: **Needs you**, **Agents can fix** and **For information**. A row is one check that
found something, with how many things it found and how serious it is; a check that finds nothing has no row, and with
nothing at all the page says "Nothing is wrong". A row opens its check in the panel (`?problem=<check>`): what it means,
who fixes it and how, and the affected items (at most 200, the oldest first), each with a tag that says what kind it is and a link to where it is read or
repaired.

| Group | Checks (`?problem=`) |
| --- | --- |
| Needs you | Reports unread for more than 7 days (`reports-unread`), lessons not verified for 90 days (`lessons-unverified`) |
| Agents can fix | Broken wiki-links (`wiki-links`) and links between files (`file-links`), missions without a valid status (`mission-status`), session logs missing or incomplete (`session-logs`), vault sources that don't resolve (`vault-sources`), lesson problems (`lessons`), inbox notes older than 14 days (`inbox-old`), roadmap problems (`roadmaps`), project files that can't be read (`project-files`) |
| For information | Known issues open but unseen for 90 days (`known-issues`), what loads into every session (`loaded-size`: a missing import, outside imports that aren't approved, `MEMORY.md` over its load limit), activation not delivered (`activation`) |

A check that could not run stays in its group with "–" and "Could not run". The group's number counts it as a row, and the
header says how many could not run. One that read only a part says "May be incomplete" and "at least 3". The alert above the rows names what could not be read, with the checks it
concerns. While the page is open it follows what changes in `content/` (`GET /api/health/events`), the open check too. A
change elsewhere, such as in `CLAUDE.md`, shows on Retry, when a check is opened or closed, or when the page is opened.

`/library/next` and `?tab=next` lead to [Tasks](tasks.md), `/library/knowledge` and `?tab=knowledge` to
`/library/health#health-knowledge`, the first row about lessons and session logs, and `?tab=install` to System > Versions and updates. The list of open next steps and the Repair button of a broken link are gone: a step that
is to be done is a task, and an agent repairs a link when you ask.

The monthly `maintenance-review` report covers the checks of sessions and lessons too: session logs, vault sources,
lesson problems, lessons not verified, known issues and what loads into every session ([lessons.md](../lessons.md),
"The monthly maintenance review"). The other checks are only here.

`GET /api/health/problem?id=` answers with one check for the panel. `GET /api/health/content` lists all of them as Needs
you, Agents can fix, For information or Passing, with each one's items and their addresses. Relative links between
Markdown files count as broken when they lead to a missing file, to one spelled with other upper and lower case, or to a
missing heading. Links in code or comments, `_template` and `node_modules` folders, `evidence/` folders
(copies of outside material), report files the content rules leave out and links that lead out of the workspace are not
checked (no file call follows those); snapshot copies such as `*.before.md` are. The dashboard does this check in short
pieces, so other pages are answered meanwhile. `doctor.mjs` warns with the same number of broken links.

A check is passing only when everything it depends on was read. A content folder that can't be read, lessons that were
never approved (or a damaged approval) and a damaged activation state give `count: null`; a single file that can't be
read, has damaged front matter or is over 2 MB (links only) keeps its check from passing while the items found stay.
`unread` names each (`source`) with its file or folder below `content/` (`place`), the reason and the checks it concerns (`checks`). The same holds for lessons that aren't
approved yet, a damaged `content.yaml` (mission statuses) and the skill folders, project files, `MEMORY.md` and known
issues behind the other checks. A file that isn't there is no fault.
