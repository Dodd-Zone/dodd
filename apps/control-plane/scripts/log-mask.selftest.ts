// Self-test: the dashboard's own log hides keys and passwords and stays readable (lib/logger.ts). Made-up keys
// are joined from pieces. Run in apps/control-plane:
//   node --conditions=react-server --import tsx scripts/log-mask.selftest.ts
import assert from "node:assert/strict";
import { makeLogger } from "../lib/logger";

const key = ["gh", "p_", "aB3dE6gH9kLm4TqW".repeat(3).slice(0, 36)].join("");
const password = ["Zq7", "mK2x", "Wp9L"].join("");

/** What the dashboard prints while `work` runs, without the time in front of each line. */
function printed(work: () => void): string[] {
  const lines: string[] = [];
  const real = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = (line: string) => void lines.push(line);
  try {
    work();
  } finally {
    Object.assign(console, real);
  }
  assert.ok(lines.every((line) => /^\d\d:\d\d:\d\d\.\d{3} /.test(line)), lines.join("\n"));
  return lines.map((line) => line.slice(13));
}

const log = makeLogger("install");
assert.deepEqual(printed(() => {
  log.error("fetch failed", { error: `unable to access 'https://user:${password}@example.test/r.git/'`, status: 500 });
  log.warn(`refused ${key}`);
  log.info("settings", { API_TOKEN: password, port: 38472 });
}), [
  "ERROR [install] fetch failed {\"error\":\"unable to access 'https://<redacted>@example.test/r.git/'\",\"status\":500}",
  "WARN  [install] refused <redacted>",
  "INFO  [install] settings {\"API_TOKEN\":\"<redacted>\",\"port\":38472}",
]);

// What a log is read for stays: paths, commits, ids, numbers, addresses, ordinary errors.
const plain = {
  copy: "/tmp/dodd-update-1735459200000.mjs", core: "0.66.3 (9f8e7d6c5)", run: 1204, tokens: 18233, key: "dodd",
  id: "c1aude00-0000-4000-8000-0000000000ff", page: "http://localhost:38472/jobs?run=12",
  error: "EACCES: permission denied, open 'C:\\\\Users\\\\user\\\\dodd.config.yaml'",
};
assert.deepEqual(printed(() => log.info("update started", plain)), [`INFO  [install] update started ${JSON.stringify(plain)}`]);

console.log("log-mask selftest: the dashboard's log hides keys and passwords, and nothing else");
