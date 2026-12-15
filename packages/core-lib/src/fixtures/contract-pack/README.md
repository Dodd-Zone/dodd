# Contract pack fixture

A synthetic `dodd.pack/1` pack for the pack host self-tests (v0.50 package 2.4). Tests copy
it into a temporary workspace; nothing here runs from this folder.

- `dodd.pack.yaml` declares one contribution of each module-part type: `provider`,
  `startup`, `job`, `page` and `service`, plus a `page` (`charts`) that needs the optional
  pack `fx-charts`.
- `modules/fx-notes` also declares parts the manifest does not list (the page
  `notes-extra`, the service `notes-stray` and the job `notes-stray`). The host must not load them.
