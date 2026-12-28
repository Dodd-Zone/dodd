# Health `/library/health`

What is wrong in your files, and who repairs it. The page writes nothing. A row is a check that found something; it opens with what it means and the files concerned (`?problem=<check>`).

| Group | Checks |
| --- | --- |
| Needs you | Reports unread for 7 days (`reports-unread`), items that wait in Review for 7 days (`review-waiting`), lessons not verified for 90 (`lessons-unverified`) |
| Agents can fix | Broken links (`wiki-links`, `file-links`), missions without a valid status (`mission-status`), session logs (`session-logs`), sources that lead nowhere (`vault-sources`), lessons (`lessons`), notes older than 14 days (`inbox-old`), roadmaps (`roadmaps`), project files (`project-files`) |
| For information | Known issues not seen for 90 days (`known-issues`), what loads into every session (`loaded-size`), skills and checks that aren't approved (`activation`) |

- **"–" is not 0:** the check could not run. "At least 3" means that something couldn't be read. A check passes only when everything it needs was read.
- **Links** in code, `_template`, `node_modules` and `evidence/` folders are not checked, nor those that lead out of the workspace, nor the memory links that a report of `maintenance-review` lists.
- `GET /api/health/content` has all checks, `GET /api/health/problem?id=` one. The job `maintenance-review` reports on sessions and lessons once a month ([lessons.md](../lessons.md), "The monthly maintenance review").
- **A session folder** needs a `summary.md`, or a `handoff.md` for unfinished work.
