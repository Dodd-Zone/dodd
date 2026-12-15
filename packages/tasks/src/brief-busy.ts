// Prints the snapshot brief for the busy-day fixture: `pnpm --filter @dodd/tasks run brief:busy [dashboard|files]`.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildBrief } from "./brief.ts";
import { busyBriefInput, seedBusyWorkspace } from "./brief-fixture.ts";

const ws = mkdtempSync(join(tmpdir(), "dodd-brief-busy-"));
try {
  const contentDir = join(ws, "content");
  const stateDir = join(ws, ".dodd");
  seedBusyWorkspace(contentDir, stateDir);
  for (const mode of (process.argv[2] ? [process.argv[2]] : ["dashboard", "files"]) as ("dashboard" | "files")[]) {
    const text = buildBrief(busyBriefInput(contentDir, stateDir, mode));
    console.log(`===== ${mode} (${text.length} chars)\n${text}\n`);
  }
} finally {
  rmSync(ws, { recursive: true, force: true });
}
