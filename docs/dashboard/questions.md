# Review: questions that can't be read

This text belongs to the routes for questions in [dashboard.md](../dashboard.md) and is put together with them before the release.

`GET /api/decisions` names the questions whose files can't be read in `not_read` (`id` and a fixed `reason`, without a path). It is
absent when there are none.
