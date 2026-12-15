// The agent-integration shim: `dodd sync <host>` and the three sync scripts
// (claude-sync, codex-sync, agy-sync) hand their work to the agent-integration pack
// when it is installed and active, and run the built-in code otherwise. The built-in
// code stays until setup installs the pack by default (package B), so installing,
// disabling or removing the pack never leaves a host without sync.
//
// The pack provides the command `agent-sync`; it is run as `agent-sync <harness> <the
// script's arguments>` with the usual pack environment, plus DODD_AGENT_SYNC_BUILTIN=1.
// The shim sets that itself, so any built-in script the pack's command runs (directly or
// further down) runs its own code and is never handed back, whatever the pack does.
//
// Fails open: anything that is not a clean "an active pack provides it" runs the built-in
// code (no workspace, an unreadable pack host, a held or conflicting pack). When the pack
// is installed but not used (off, held, damaged, two folders claim it), one line on stderr
// says so; stdout stays the script's own, so a --json caller is not affected.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PACK_ID = "agent-integration";
export const PACK_COMMAND = "agent-sync";
const CORE = fileURLToPath(new URL("../../../", import.meta.url));

/** The workspace the script will use: the last --ws (as the scripts read it), else DODD_HOME. */
function workspaceOf(argv, env) {
  const i = argv.lastIndexOf("--ws");
  const raw = (i >= 0 ? argv[i + 1] : undefined) ?? env.DODD_HOME ?? env.JARVIS_HOME;
  return raw && !raw.startsWith("--") && raw.trim() ? path.resolve(raw.trim()) : null;
}

/**
 * The exit code of the pack's `agent-sync` command when it handled this call, or null when the
 * built-in script should run. `harness` is "claude-code", "codex" or "antigravity". A bare
 * agy-sync that finds its workspace by itself (the sibling `../dodd`) is not delegated.
 */
export async function delegateToPack({ harness, argv, env = process.env, core = CORE, say = (s) => process.stderr.write(`${s}\n`) }) {
  if (env.DODD_AGENT_SYNC_BUILTIN === "1" || argv.includes("--help") || argv.includes("-h")) return null;
  const ws = workspaceOf(argv, env);
  if (!ws || !fs.existsSync(ws)) return null;
  try {
    const commands = await import("../../../packages/core-lib/src/pack-commands.mjs");
    const r = commands.resolvePackCommand({ name: PACK_COMMAND, pack: PACK_ID, workspaceRoot: ws, coreRoot: core });
    if (!r.ok) {
      if (r.declared) say(`${PACK_ID} pack not used (${r.code}: ${r.message}); running the built-in sync`);
      return null;
    }
    return commands.runPackCommand(r.command, [harness, ...argv], { workspaceRoot: ws, coreRoot: core, env: { ...env, DODD_AGENT_SYNC_BUILTIN: "1" } });
  } catch {
    return null;
  }
}
