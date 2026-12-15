// A core CLI name that a pack provides (`dodd wt`): run the active pack's
// `command` contribution, or say plainly that the pack is not installed or is
// off and exit 2. Uses @dodd/core-lib/pack-commands, so the pack gate decides:
// a held or disabled pack has no command.
//
// The workspace is `--home <dir>` in the arguments (left in place for the
// command), else DODD_HOME or JARVIS_HOME. `pack` names the only pack that may
// provide the name; a held folder of it (a damaged manifest included) is off, not
// absent.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CORE = fileURLToPath(new URL("../../../", import.meta.url));

export function workspaceOf(argv, env = process.env) {
  const i = argv.indexOf("--home");
  const home = (i >= 0 ? argv[i + 1] : undefined) ?? env.DODD_HOME ?? env.JARVIS_HOME;
  return home?.trim() ? path.resolve(home.trim()) : null;
}

/** Returns the exit code. `say` receives the one-line refusal. */
export async function packCommandMain(name, argv, { missing, pack = null, env = process.env, core = CORE, say = (s) => console.error(s) }) {
  const ws = workspaceOf(argv, env);
  if (!ws || !fs.existsSync(ws)) {
    say(`dodd ${name}: ${missing} (no workspace: set DODD_HOME or pass --home).`);
    return 2;
  }
  let commands;
  try {
    commands = await import("../../../packages/core-lib/src/pack-commands.mjs");
  } catch {
    say(`dodd ${name}: ${missing} (the pack host cannot load; run pnpm install in the core).`);
    return 2;
  }
  const r = commands.resolvePackCommand({ name, pack, workspaceRoot: ws, coreRoot: core });
  if (r.ok) return commands.runPackCommand(r.command, argv, { workspaceRoot: ws, coreRoot: core, env });
  say(`dodd ${name}: ${missing} (${r.message}).`);
  return 2;
}
