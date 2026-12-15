# Core capability catalog

Run `node ops/parity/capabilities.selftest.mjs` in a checkout with its frozen dependencies installed. The fixture enumerates the selected core's CLI registry, native Claude plugin, skills, agents, declared mods, literal MCP tool names, runner schema, job definitions and module manifests. The MCP package self-test also compares the SDK's public tool list with the catalog. Packs keep their own registrations.

## Reader contract

Import from `ops/parity/capabilities.mjs`. Paths may be absolute. All operations below are synchronous and read-only.

- `readCatalog(file?)` reads version 1, checks the schema and throws for malformed declarations. Its default is the JSON beside the reader. Pass the selected core's `ops/parity/capabilities.json` when inspecting a different install.
- `validateCatalog(catalog, coreRoot?)` returns `{ok, errors: [{code, detail}], source, declared}`. It compares the declared IDs and source paths to registrations, including the dispatcher and native Claude hook mappings. Source enumeration needs the reader checkout's installed YAML parser. `enumerateCapabilities(coreRoot?)` returns sorted source records directly.
- `supportFor(catalog, id, harness, os)` returns `{support, exception}` or `null` for an unknown ID or pair. A limited pair has an exception with `reasonCode`, `support`, `explanation`, `workaround` and `check`. Harness keys are `claude-code`, `codex` and `antigravity`. OS keys are `windows`, `macos` and `linux`. Linux-side WSL installs share the Linux declaration.
- `catalogAllows(catalog, id, harness, platform)` accepts Node platform names. It selects supported and partial pairs from the adapter's own implementations. Unknown platforms and missing pairs are excluded.

The JSON has `schemaVersion: 1`, `evidence: "source"`, sorted `capabilities`, named `profiles` and named `exceptions`. Each ID occurs once with a kind, repository-relative source path and profile. A profile contains all nine harness/OS pairs. Each pair is either `supported` or an exception key. Hook records also pin CLI handlers and native Claude registrations. Job-definition records pin the runner selected by the definition. Module records describe discovery of the manifest, while individual jobs describe executor and host prerequisites.

## Acceptance evidence

Consumers report configured installations and observed results separately. Record a test receipt outside the source catalog with the full tested commit, test command, harness, OS, architecture, UTC timestamp and local outcome or CI run link. A matching source record cannot attest to an installed plugin, trusted command, enabled runner, native architecture or successful host interaction. A missing installation and an undeclared capability are distinct states.
