---
type: Security
summary: "Linear-time trimming of trailing slashes in paths, links and addresses."
---

## What changed
Trimming a trailing run of slashes with a pattern such as `/\/+$/` rescans a long run from every position. These places now trim by looking at the end of the text once, so the cost is linear in its length. The results are the same as before; only the ends are cut, and text between them is never changed:

- the session home named by a caller of the session log tool, and the lesson store's home and folder-glob matching;
- the content index's link targets;
- pack contribution file lists, the worktree-conversion preview, the brief's next-action paths;
- content moves, the MCP client config URL, the release publisher's repository comparison and the dashboard address the MCP server reads;
- the dashboard's path comparisons for jobs, today's plan, scans and page titles;
- the repository name the git guard hook compares.

New self-tests keep each former pattern as a reference, compare results on random and edge text, and check that cost scales linearly while the same check fails on the former pattern.
