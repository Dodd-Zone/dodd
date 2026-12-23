// Made-up homes of the agent tools, with every state that Providers shows, for e2e/specs/35-providers-list.spec.mjs. Only names of files
// count there, so the sessions are empty files. All of it lies under `root`, also the user's home folder: no real home is read.
import fs from "node:fs";
import path from "node:path";

const MIN = 60_000;
const file = (at, ago = 0) => {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, "");
  const when = new Date(Date.now() - ago);
  fs.utimesSync(at, when, when);
};
/** `n` sessions, the newest changed `ago` ms before now. */
const claude = (home, n, ago) => { for (let i = 0; i < n; i++) file(path.join(home, "projects", `P-${i % 7}`, `s-${i}.jsonl`), ago + i * MIN); };
const codex = (home, n, ago) => { for (let i = 0; i < n; i++) file(path.join(home, "sessions", "2026", "12", String(1 + (i % 28)).padStart(2, "0"), `rollout-${i}.jsonl`), ago + i * MIN); };

export const machineFile = (ws) => path.join(ws, ".dodd", "machine.yaml");
const listOf = (dirs) => JSON.stringify(dirs);

/** The homes, and the variables a dashboard needs to see these and no others. */
export function writeHomes(root) {
  const ws = path.join(root, "ws");
  const user = path.join(root, "users", "avery-lane");
  const at = (...parts) => path.join(user, ...parts);
  claude(at(".claude"), 1284, 12 * MIN);
  claude(at("profiles", "t3", "claude"), 312, 65 * MIN);
  claude(path.join(root, "shared", "ATLAS", "claude"), 1, 3 * 24 * 60 * MIN);
  fs.mkdirSync(at("profiles", "new", "claude", "projects"), { recursive: true }); // read, and empty
  file(at("profiles", "locked", "claude", "projects")); // a file where the folder should be: it can't be listed, on every system
  codex(at(".codex"), 96, 5 * 24 * 60 * MIN);
  fs.mkdirSync(at("NOVA", "codex", "notes"), { recursive: true });
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  fs.mkdirSync(path.dirname(machineFile(ws)), { recursive: true });
  const claudeHomes = [at("profiles", "t3", "claude"), path.join(root, "shared", "ATLAS", "claude"), at("profiles", "new", "claude"), at("profiles", "old", "claude"), at("profiles", "locked", "claude")];
  const machine = (more = []) => `version: 1\nagentHomes:\n  claude:\n    extraHomes: ${listOf([...claudeHomes, ...more])}\n  codex:\n    extraHomes: ${listOf([at("NOVA", "codex")])}\n`;
  fs.writeFileSync(machineFile(ws), machine());
  // Antigravity's home is not there: the tool isn't used on this computer.
  const agy = at(".gemini");
  return { ws, user, machine, env: { HOME: user, USERPROFILE: user, CLAUDE_CONFIG_DIR: at(".claude"), CODEX_HOME: at(".codex"), AGY_HOME: agy, ANTIGRAVITY_HOME: agy } };
}
