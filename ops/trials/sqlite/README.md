# SQLite persistence trial

Keep `better-sqlite3` 12.10.1 for the current Node 22+ requirement. The packaged native driver loaded on Windows x64, Ubuntu/WSL2 x64 and Debian x64 at Node 22.0.0. That Node release returns `ERR_UNKNOWN_BUILTIN_MODULE` for `node:sqlite` on all three targets. This trial has no production import or driver switch.

## Results

Each row runs the same four checks from a freshly unpacked persistence archive. **Pass** covers the copied FTS index, the content-index self-test, all 32 run-state self-test checks, and the workload below. **Scan failed** means the other three checks passed. **Unavailable** means all four commands failed to load the built-in module.

| Target | Node | Packaged better-sqlite3 | Packaged node:sqlite adapter |
| --- | --- | --- | --- |
| Windows 11 Pro build 26300, x64 | 22.0.0 | Pass | Unavailable |
| Windows 11 Pro build 26300, x64 | 22.16.0 | Scan failed | Scan failed |
| Windows 11 Pro build 26300, x64 | 25.9.0 | Pass | Pass |
| Ubuntu 22.04.5, WSL2 x64, mounted Windows volume | 22.0.0 | Pass | Unavailable |
| Ubuntu 22.04.5, WSL2 x64, mounted Windows volume | 22.16.0 | Pass | Pass |
| Debian Bookworm slim container, x64, Docker Desktop | 22.0.0 | Pass | Unavailable |
| Debian Bookworm slim container, x64, Docker Desktop | 22.16.0 | Pass | Pass |
| macOS and other CPU architectures | — | Unverified | Unverified |

The native package reported SQLite 3.53.2. The built-in driver reported 3.49.1 on Node 22.16.0 and 3.51.3 on Node 25.9.0. The trial used the locked Drizzle 0.38.4 adapter. On Windows 22.16.0, both drivers stopped at the first content rebuild with `file changed`. An independent probe on a stationary fixture found different device numbers from `lstatSync(path)` and `fstatSync(fd)`, a pair the content reader compares. The query against a copied index passed. Track this as a Windows runtime issue during candidate qualification.

The Debian run used an executable installation directory on the container filesystem. An earlier installation into a no-exec tmpfs failed when Node mapped the native library. The Windows and Linux 22.x native archives used the upstream 12.10.1 Node ABI 127 x64 prebuilds. Windows 25.9.0 used the installed ABI 141 binary. No target needed a compiler or package manager to run the unpacked archive. These results cover the persistence slice. The complete release archive, installer, independent macOS host and end-to-end dashboard, scheduler and MCP clients still need candidate qualification.

## Reproduce

Run from a checkout with the locked pnpm dependencies installed. Use a new scratch directory with the target Node executable available as `node`. For a different target, pass its extracted `better_sqlite3.node` as the last argument to the native pack command. The builder takes the JS driver and its runtime dependencies from the checkout.

```sh
node ops/trials/sqlite/pack.mjs native native-slice
node ops/trials/sqlite/pack.mjs builtin builtin-slice
node native-slice/trial.cjs seed trial-seed
tar -czf native-slice.tgz -C native-slice .
tar -czf builtin-slice.tgz -C builtin-slice .
```

Produce the seed once with a working native runtime. Give both drivers and all targets copies of that seed. It contains a synthetic old-format run database and an index built through the shipping rebuild function. A newer Windows host can generate the seed for the Windows 22.16.0 check. On each target, unpack one archive into a new directory, then run all four commands from that directory, recording each exit code. The example assumes the seed is beside the unpacked directory.

```sh
node trial.cjs index ../trial-seed
node content.cjs
node runs.cjs
node trial.cjs run ../trial-seed/old.db
```

The copied-index check exercises ranked FTS5 search, snippets, case-sensitive trigram lookup and contentless deletion. The package self-tests exercise the production search and Drizzle store entry points. The built-in artifact substitutes an adapter only while bundling the trial. It implements the named parameter, result row and nested transaction conventions used by these callers.

The workload migrates a fresh copy of the old run database, commits and rolls back Drizzle transactions, and coordinates three OS processes on the same WAL database. One process holds an uncommitted write. A second reads the committed state and observes SQLite busy on a competing write. The parent acquires the lock after the holder releases it. During a multi-page online backup, a separate process commits between backup steps. The test restores the snapshot to another path with a source write transaction open and verifies integrity, legacy and current rows, job-state pointers, a 256 KiB payload, and exclusion of a later write. Each run checks its source fixture digest.
