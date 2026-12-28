# Working on the Dodd core

This repo is the shareable core (code only). The conventions that apply to any
Dodd workspace are in the imported file below; this section is about changing
the core itself.

@CLAUDE.core.md

## Rules for this repo

- **How a change is made:** read `docs/shipping.md` first; the skill
  `dodd-maintainer:ship` walks through it. Decide the layer (core, pack,
  workspace, lesson), work in a worktree branched from `origin/stage`, open the
  pull request into `stage`, and release only through `release.mjs <version>
  --prepare` / `--finish`. Never push `main`, and never edit the checkouts that
  a dashboard runs from.
- **Platform and harness support:** before you edit Dodd's machinery, record the
  changed actions or capabilities, the affected pairs of Claude Code, Codex and
  Antigravity with Windows, macOS and Linux/WSL, unsupported pairs with the reason
  and a way around, and the checks you intend. Cite that record and the evidence
  of the final head in the pull request (`docs/shipping.md`).
- **Changelog:** a pull request adds one fragment,
  `changelog/unreleased/<YYYY-MM-DD>-<slug>.md` (`changelog/unreleased/README.md`),
  and never edits `CHANGELOG.md` or `changelog/unreleased.md`. What existing
  workspaces need is a migration (`migrations/`).
- **No content, config or secrets here.** Workspaces hold `content/`,
  `dodd.config.yaml`, `.env` and `.dodd/`; packs hold org-specific modules
  and plugins. `.gitignore` blocks the workspace paths in case the core is run
  as its own workspace.
- **No org or personal values in code, prompts, comments or examples.** Use
  module config (`{{config.*}}`), capabilities and generic examples. CI runs
  `node ops/scripts/leak-scan.mjs --require-denylist` with a private denylist
  secret; run it locally before pushing (`LEAK_SCAN_DENYLIST_FILE=<path>`).
- **Self-tests must pass without a pack.** Shapes the core's modules lack live
  in `services/jobs/fixtures/`.
- **Nothing the user creates or changes may live only in memory.** Write it to
  disk before the request returns, with `writeFileAtomic` from `@dodd/core-lib`
  (temp file, flush, rename): never `writeFileSync` over an existing content,
  state or config file, which a crash can leave truncated. Module-level state
  is only a rebuildable cache of what is on disk.
- Run `pnpm -r typecheck` and the six self-tests (`run-state`, `claude-runner`,
  `jobs`, `tasks`, `mcp`, `lessons`; see `docs/maintenance.md`) before committing
  a change to `packages/`, `services/`, `plugins/dodd/hooks/` or
  `apps/control-plane/`.
- **`@dodd/lessons` is plain ESM with hand-written types** (`src/index.d.ts`):
  the plugin hooks import it with no build step, so keep it free of TypeScript
  and of heavy imports, and update `index.d.ts` with any export the dashboard uses.
- **Plugin hooks fail open.** A hook must never break a user's session: no output
  and exit 0 on any error, a missing workspace or an empty store.
- **Keep `docs/` true.** A change to a config key, environment variable, route,
  page, job field or command updates the matching page in `docs/` in the same
  commit.
