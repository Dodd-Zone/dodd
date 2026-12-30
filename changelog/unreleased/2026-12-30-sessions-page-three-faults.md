---
type: Fixed
summary: "The sessions page shows the name a session was given instead of its first message, lists sessions with a very long beginning, and counts the tokens of each reply once. Some titles and token sums can change after the update."
---

## What changed
- **Names:** a Claude Code session shows the name it was given instead of its first message. Before, names saved the way Claude Code saves them now were not read. A session that was renamed shows the last name. The list and the tree look at the start and the end of a file. In a large file they can miss a new name that stands only in the middle. The search and the opened session read the whole file.
- **Long beginnings:** the list shows these sessions too. It reads up to 8 MB of a file to find the first message.
- **Tokens:** Claude Code saves one reply as several records. Its tokens now count once, so the sums of Claude Code sessions are often much smaller than before.
