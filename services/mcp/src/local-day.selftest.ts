// Self-test: a new session folder is named by the local day of this machine, at
// night too. A temp workspace only; each check sets its own time zone.
//
//   node --import tsx services/mcp/src/local-day.selftest.ts

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NIGHTS, inZone } from "../../../packages/core-lib/src/night-clock.mjs";
import { writeSessionLog } from "./session-log-tools.ts";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = ""): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${detail})` : ""}`);
}

const ws = mkdtempSync(join(tmpdir(), "dodd-mcp-day-"));
mkdirSync(join(ws, "content"));
for (const [i, night] of NIGHTS.entries()) {
  const session = `${i + 1}111abcd-0000-1111-2222-333344445555`;
  const result = inZone(night.zone, () => writeSessionLog(ws, { session_id: session, kind: "summary", content: "# Night\n", dry_run: true }, new Date(night.at)));
  const text = (result.content[0] as { text: string }).text;
  check(
    `${night.zone}: the session folder has the local day`,
    !result.isError && JSON.parse(text).folder.endsWith(`/sessions/${night.day}-s-${session.slice(0, 8)}`),
    text,
  );
}
rmSync(ws, { recursive: true, force: true });

console.log(`\n${pass}/${total} local-day checks passed`);
process.exit(pass === total ? 0 : 1);
