// Synthetic .dodd/ tree for the state-layout self-test and for the converter to
// replay: fake names, tiny fixed contents, no real data. `build(dir)` writes it;
// state-inventory.expected.json is the inventory it must produce.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const FIXTURE_FILES = Object.freeze({
  "machine.yaml": "version: 1\n",
  "jobs/run-state.db": "db",
  "jobs/run-state.db-wal": "wal",
  "jobs/scheduler.log": "log",
  "jobs/inbox-digest/state.json": "{}",
  "lessons/queue.json": "[]",
  "lessons/index.json": "{}",
  "decisions/Q-aaaaaaaa.json": "{}",
  "tasks/ids/T-1": "1",
  "sessions/s1/checkpoint.md": "c",
  "presence/s1.json": "{}",
  "cache/ci/teamcity.json": "{}",
  "cache/somepack/x.json": "{}",
  "remote/config.json": "{}",
  "remote/tunnel-token": "x",
  "cache/exchange/read.json": "{}",
  "inbound/archive.json": "{}",
  "packs/slack/state.json": "{}",
  "packs/slack/queue/pending.json": "{}",
  "packs/Bad_ID/x.txt": "x",
  "packs/stray": "x",
  "packs/stray.txt": "x",
  "mystery-dir/a.txt": "aa",
  "mystery-dir/deep/b.txt": "bbb",
  "stray-note.txt": "n",
});

export function build(dir) {
  for (const [rel, text] of Object.entries(FIXTURE_FILES)) {
    const abs = join(dir, ...rel.split("/"));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
}
