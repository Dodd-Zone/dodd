# Tests of the dashboard

| You want | Run |
| --- | --- |
| Know whether the dashboard still works | [End-to-end suite](#end-to-end-suite), in CI on every change of the interface |
| See one page in one state, or take its picture | [The lab](#every-state-of-a-page) |
| Check a page's accessibility and width | [Acceptance runner](#acceptance-runner), by hand |

All of them build the dashboard and make workspaces with invented data; none touches your own. They use Chrome or Edge from your computer and download none.

## Every state of a page

```bash
node apps/control-plane/e2e/lab.mjs list                  # every page and its states
node apps/control-plane/e2e/lab.mjs check P16             # is each state reached?
node apps/control-plane/e2e/lab.mjs pictures P16 loading empty --widths 1920,390
node apps/control-plane/e2e/lab.mjs texts P05,P16         # every text, also those for screen readers
node apps/control-plane/e2e/lab.mjs open P16 empty        # serve it and print the address
```

- **States** are in `e2e/lab/states/<page>.mjs`; the file is found by itself. One has `url`, `change` (in the files), `act` (on the page), `expect` and `never` (words), and if needed `only: "phone"` or `"wide"`, `height`,
  `hold`, or `breaks: "<message>"` for the one error that belongs to it.
- **No picture of a wrong state:** when the expected words are missing, there is no file and the exit code is 1. The clock stands still, so the same state gives the same picture.
- **Opening writes nothing:** a page that sends a writing request or changes a file before `act` fails. `CACHES` in `e2e/lab/open.mjs` names the exceptions.
- CI runs each page's usual state. All states: `gh workflow run browser-specs.yml --ref <branch> -f specs=lab-all-1`, and the same with `-2` to `-4`.

## Acceptance runner

`pnpm --filter @dodd/control-plane acceptance` opens every page, or `--routes /a,/b`, and fails on serious axe-core findings and on a page wider than the window. On `--dialog-routes` it checks that the focus stays in the
palette and comes back. It saves pictures and `summary.md` (`--out <folder>`). `--skip-build` needs an earlier run with `--keep`. In Git Bash set `MSYS_NO_PATHCONV=1`, or `/` becomes a Windows path.

It doesn't see a region that is cut off or scrolls inside, nor the Tab order of a page.

## End-to-end suite

`pnpm --filter @dodd/control-plane e2e` uses the dashboard like a person, at 390x844 with touch and at 1440x900. It serves three workspaces on free ports, with scheduler, MCP and widget off: `ro` (nobody writes),
`rw` and `empty`.

| Flag | What it does |
| --- | --- |
| `--skip-build` | Use `.next-e2e` of the last run |
| `--only <words>` | Only files whose name has one of the words: `--only system,ui-rows` |
| `--shard 2/4` | One part of the files, a long file in pieces (`38-review-list.spec.mjs#2/7`). In a pull request only the specs near the change count, in as many parts as they are worth |
| `--list` | Print the files and stop; the first lines of a file say what it covers |
| `--serve-only` | Build, serve, print the addresses, wait for Ctrl-C; `--examples` adds things to review |
| `--keep`, `--out`, `--browser`, `--concurrency` | Keep the workspaces; folder for pictures and logs; the browser; files at once (2 to 6, by the number of processor cores) |

**On GitHub instead:** `gh workflow run browser-specs.yml --ref <branch> -f specs=08-settings`, then `gh run download <run> -n browser-specs`. It doesn't count as the test of a pull request.

**A large workspace:** in `apps/control-plane`, `node --import tsx e2e/fixtures/e2e-workspace.ts lab <folder> [<scenario>...]` prints the environment to start a dashboard with. Take all of it: `DODD_SCHEDULER=0` keeps the
invented jobs from running for real.

**Time zone:** on Linux and macOS a run sets a zone where midnight is far away; a `TZ` you set stays. On Windows the computer's own applies, so a run near midnight can fail.

**A second try in the merge queue:** when at most three files failed, each runs once more, alone. One that passes then leaves a warning with its name: repair it, it
fails by chance. In a pull request and on your computer red stays red.

### Write a spec

```js
flow(name, { server: "ro" | "rw" | "empty", kinds, parallel }, async ({ page, kind, phone, go, bug, write }) => { … })
```

From `e2e/lib/spec.mjs`; it runs once per size.

- Open with `go(url)`: it waits until the page is ready. Save with `write(() => …)`: it waits for the answer. Wait for a condition (`eventually`), never a fixed time.
- On `rw`, use records of your own. Find things by role and visible text.
- Give a new file its seconds in `e2e/lib/shard.mjs`: the run prints them. A self-test asks for them, because a long file without an entry starts last and the whole run waits for it.
- No step may need the one before it: a file of more than 90 seconds runs in pieces on GitHub, each with every n-th step. `flow` does that by itself; a file with plain tests takes `describe` and `test` from
  `e2e/lib/pieces.mjs`. One piece on your computer: `E2E_PIECE=2/7` before the command, with `--only <file>`.
- **Shared rules** in `e2e/lib/assertions.mjs`: `expectNotClipped`, `expectReachable` (nothing under a fixed bar), `expectTargets` (44 px on a phone), `expectDetailPattern` (a record has an address, closes with Escape and
  Back), `expectSingleFrame`, `expectPersisted`.
- `await shot("name")` keeps a picture. A spec that only takes pictures stays on a branch of its own.
- One file against a running server: `E2E_RO=<address> E2E_RW=<address> node --test e2e/specs/<file>`.

**A known bug** is a step in `bug("B01", title, fn, { on, reason })` with its id in `e2e/known-bugs.json`. It must fail, for that `reason`; when it passes, the run fails until you take the id out. An id is never used again.

**Not covered:** a real phone, Safari, Firefox, swiping, jobs that ask Claude, and whether a page looks right.
