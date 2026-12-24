---
type: Fixed
summary: "Add project says in words what stopped the write, for example that the disk is full."
---

## What changed
- When the list of projects can't be written, Add project says why in words: for example that the disk is full or that Dodd isn't allowed to write there. It no longer tells you to check who may write the file when that isn't the reason.
- An error inside Dodd no longer shows its own words there. The message says to try again, and the log of the dashboard has the details.
- When the task settings can't be read, a project's Overview calls them "Task settings" in both places. "Recent tasks" named the file instead.
