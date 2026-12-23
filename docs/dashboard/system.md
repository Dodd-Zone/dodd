# System: filters in old addresses of the Jobs page

This text belongs to [System](../dashboard.md#system-system) and is put together with it before the release. Until then
it counts where the two differ: `?jcat=` is no longer dropped.

System > Jobs has no filter for a job's category and none for jobs that run elsewhere. An address from Dodd 0.65.0 that
holds one says so or shows the nearest:

- `?jcat=<category>` becomes a search for that word (`q`), added to what `?jq=` searched for. The search reads the
  category, so it finds every job of that category, and also a job that has the word elsewhere, such as in its name.
- `?jstate=elsewhere` becomes `status=elsewhere`. The page shows no job and says `Status has no "elsewhere"`, with
  **Clear filters**. A job that runs elsewhere reads "Runs elsewhere" in its row.
- `?jgroup=` is dropped. The list is grouped by where a job comes from and what it is for.
