---
type: Fixed
summary: "Add project takes a pasted folder — a full path that you paste or type replaces the folder that the list put into the field, and a folder that isn't there is asked about before it is saved."
---

## What changed

- **A full path** (`/…`, `~/…`, `C:\…`, `\\server\…`) that is typed or pasted behind the folder that the list put into the field takes its place. Before, it was put behind it. This holds for every field with a list of folders or files.
- **`~/…`** in Add project is the home folder of the user Dodd runs as. The project is saved with the whole path.
- **A folder that isn't there:** Add project asks "This folder is not there. Add anyway?". A folder on a network share is not looked at.
- **A folder that the list doesn't show:** it says that only folders near the workspace are listed and that the full path can be typed or pasted.
