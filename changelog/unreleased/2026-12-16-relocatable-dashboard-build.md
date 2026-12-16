---
type: Fixed
summary: "A dashboard built in one folder now runs from another: core files are found where the server runs, not where it was built."
---

## What changed
- Webpack used to bake each `import.meta.url` in server code into the build as the build folder's `file://` URL. A `.next` served from another folder (a release artifact, a moved core) then read core files from the build folder: `/api/health` showed `buildId: null` and the wrong version while pages still answered 200.
- `apps/control-plane/runtime-import-meta.mjs` (wired in `next.config.mjs` for production server builds only) replaces each one with the module's path relative to the dashboard folder, resolved at run time from the folder the server runs in. `next dev` and source checkouts behave as before.
- New `ops/scripts/relocated-build-smoke.mjs`, run in CI after the core-only smoke: it fails when the server bundle names the build folder as a `file://` URL, then serves the build from a moved copy of the core and checks `/api/health` (`buildId`, version) and every page.
