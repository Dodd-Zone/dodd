---
type: Fixed
summary: "The content check before a PASS reads a large release completely: up to 300 MB of file versions instead of 100."
---

## What changed

`council-scan.mjs` and `leak-scan.mjs --push` read the file versions of a branch in batches of at most 32 MB instead of all at once, so the limit is higher (300 MB together, 20,000 file versions) while the memory stays about the same. Every content is still read, and what can't be read completely still ends as "not checked".
