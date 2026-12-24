---
type: Fixed
summary: "Sessions and Feed no longer wait 20 seconds on every visit for a slow transcript folder, and a shell command's output is no longer a title."
---

## What changed

A transcript folder that takes longer than 20 seconds to read is waited for once. After that the Sessions list and the Feed answer at once
with what was read before, the list says "Reading its folder took too long.", and the folder is read again in the background, at most twice a
minute. A reader that ended by chance with an error is still asked again on the next visit.

A session of Claude Code that began with a shell command ("!") was called `<bash-input>…` or `<bash-stdout>…`. It now has the words you wrote,
or the command as you typed it ("! git status"). In the transcript and the search the output of such a command no longer stands as your words;
text that was indexed before stays. A session with nothing but shell commands is left out, as one with only slash
commands is.
