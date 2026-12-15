// Test driver: hard-kill this process part-way through a restore or a backup, the
// way a crash or a closed terminal would stop it (SIGKILL: no cleanup runs).
//   node state-restore-interrupt.mjs after-file    <backup> <state-dir> <n>   killed after file n is in place
//   node state-restore-interrupt.mjs before-rename <backup> <state-dir> <n>   killed with file n written to its temp name
//   node state-restore-interrupt.mjs create <state-dir> <dest>               killed while copying the first database
import { createStateBackup, restoreState } from "../state-backup.mjs";

const [mode, ...args] = process.argv.slice(2);
const kill = () => process.kill(process.pid, "SIGKILL");
if (mode === "create") {
  await createStateBackup(args[0], args[1], { backupDb: async () => kill() });
} else {
  const [backup, stateDir, n] = args;
  const at = (i) => { if (i >= Number(n)) kill(); };
  restoreState(backup, stateDir, mode === "before-rename" ? { beforeRename: at } : { afterFile: at });
}
process.exitCode = 3; // reached only when the kill point was never reached
