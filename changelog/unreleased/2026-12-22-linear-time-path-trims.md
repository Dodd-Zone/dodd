---
type: Security
summary: "Long paths and links are read in linear time — The slash trims in paths, links and addresses no longer slow down on crafted text."
---

## What changed
These places now trim slashes with linear-time text handling: they look at the ends of the text once. The results are the same as before; only the ends are cut, and text between them is never changed:

- the session home named by a caller of the session log tool, and the lesson store's home and folder-glob matching;
- the content index's link targets;
- pack contribution file lists, the worktree-conversion preview, the brief's next-action paths;
- content moves, the MCP client config URL, the release publisher's repository comparison and the dashboard address the MCP server reads;
- the dashboard's path comparisons for jobs, today's plan, scans and page titles;
- the repository name the git guard hook compares.

Self-tests keep each former pattern as a reference and compare results on random and edge text. The cost checks of the linear-time self-tests (these and the ones for text handling) now share one helper: it compares two sizes by ratio, with no time limit, so the machine's speed does not decide the result.
