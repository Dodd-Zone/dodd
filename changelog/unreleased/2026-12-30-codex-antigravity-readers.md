---
type: Changed
summary: "The readers of Codex's and Antigravity's sessions were written anew, and a damaged line no longer hides the whole list."
---

## What changed

- A line in a transcript that is no record, such as a lone `null`, is passed over. Before, it could leave the whole list of sessions empty.
- An Antigravity transcript of any size is listed, searched and opened. Before, one above about 512 MB was missing.
- The number of calls in the timeline is right for a tool of any name, also `constructor`.
- The summary of a Codex session's tools says how many calls were refused. Before, it always said 0.
- A Codex session with a line above about 512 MB before its first message shows its title in the list. Before, it was called `(empty session)`.
- An Antigravity session that names its folder as `file:///…` shows the full path on Linux and macOS.
- An odd token count in an Antigravity transcript counts as 0, and the other sums are right.
- A message in an Antigravity session is marked as cut only when something was cut.
- Secrets in the names of tools are hidden like those in texts.
- An Antigravity session whose transcript lies behind a link is not listed.
- A folder on another computer that a message or a tool call in an Antigravity session names is shown, but not looked up.
- The search through Antigravity's sessions is faster for words that few texts hold.
