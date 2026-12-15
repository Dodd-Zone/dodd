import { execFile, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { withoutMcpBridgeCredentials } from "./mcp-bridge-env.mjs";

const exec = promisify(execFile);
const timeFormat = "'yyyy-MM-ddTHH:mm:ss.ffffffZ', [Globalization.CultureInfo]::InvariantCulture";

export function windowsPowerShell(): string {
  const root = process.env.SystemRoot ?? process.env.WINDIR;
  return root ? join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : "powershell.exe";
}

async function powershell(script: string, members?: string): Promise<string> {
  const env = withoutMcpBridgeCredentials({ ...process.env, DODD_WINDOWS_TREE_MEMBERS: members });
  const { stdout } = await exec(windowsPowerShell(), [
    "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference = 'Stop'; " + script,
  ], { env, timeout: 5000, windowsHide: true });
  return stdout;
}

interface ProcessIdentity {
  pid: number;
  parent: number;
  created: string;
}

async function snapshot(): Promise<Map<number, ProcessIdentity>> {
  const stdout = await powershell(`
    Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate | ForEach-Object {
      $created = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString(${timeFormat}) }
      "$($_.ProcessId) $($_.ParentProcessId) $created"
    }
  `);
  const rows = new Map<number, ProcessIdentity>();
  for (const line of stdout.trimEnd().split(/\r?\n/)) {
    const [pid, parent, created = ""] = line.split(" ");
    if (/^\d+$/.test(pid) && /^\d+$/.test(parent)) {
      rows.set(Number(pid), { pid: Number(pid), parent: Number(parent), created });
    }
  }
  if (!rows.has(process.pid)) throw new Error("Windows process snapshot unavailable");
  return rows;
}

async function stopMembers(members: ProcessIdentity[]): Promise<void> {
  // Check the same process handle that Stop-Process will use. PID-only kills
  // can stop an unrelated process if Windows reuses a PID after a snapshot.
  await powershell(`
    foreach ($member in ($env:DODD_WINDOWS_TREE_MEMBERS -split [char]10)) {
      $memberId, $created = $member -split ' ', 2
      try {
        $process = Get-Process -Id $memberId -ErrorAction Stop
        $null = $process.Handle
        if ($process.StartTime.ToUniversalTime().ToString(${timeFormat}) -eq $created) {
          Stop-Process -InputObject $process -Force -ErrorAction Stop
        }
      } catch {
        # The next snapshot checks members that exited or could not be stopped.
      }
    }
  `, members.map(({ pid, created }) => `${pid} ${created}`).join("\n"));
}

// Resolve parent links inside a snapshot. Across snapshots only retain verified
// process identities. The direct child's handle is a last resort when inspection
// is blocked.
export function trackWindowsTree(child: ChildProcess, beforeSpawn: number, takeSnapshot = snapshot) {
  const rootPid = child.pid;
  const tracked = new Map<number, ProcessIdentity>();
  // Windows creation timestamps use the system clock, which can be coarser
  // than Date.now(). Allow one clock tick at the beginning of the spawn window.
  const earliestRoot = new Date(beforeSpawn - 16).toISOString().replace("Z", "000Z");
  const latestRoot = new Date().toISOString().replace("Z", "999Z");

  function collect(rows: Map<number, ProcessIdentity>): ProcessIdentity[] {
    const byParent = new Map<number, ProcessIdentity[]>();
    for (const row of rows.values()) {
      if (!byParent.has(row.parent)) byParent.set(row.parent, []);
      byParent.get(row.parent)!.push(row);
    }

    const live = new Map<number, ProcessIdentity>();
    for (const member of tracked.values()) {
      const current = rows.get(member.pid);
      if (current && !current.created) throw new Error("Windows process creation time unavailable");
      if (current?.created === member.created) live.set(member.pid, current);
    }
    for (const member of live.values()) {
      for (const descendant of byParent.get(member.pid) ?? []) {
        if (live.has(descendant.pid)) continue;
        if (!descendant.created) throw new Error("Windows process creation time unavailable");
        if (descendant.created >= member.created) live.set(descendant.pid, descendant);
      }
    }
    for (const [pid, member] of live) tracked.set(pid, member);
    return [...live.values()];
  }

  const ready = rootPid ? takeSnapshot().then((rows) => {
    const root = rows.get(rootPid);
    if (!root || root.parent !== process.pid || root.created < earliestRoot || root.created > latestRoot) return false;
    tracked.set(rootPid, root);
    collect(rows);
    return true;
  }).catch(() => false) : Promise.resolve(true);

  let inspection: Promise<boolean | undefined> | undefined;
  return {
    alive(): Promise<boolean | undefined> {
      inspection = ready.then(async (verified) => {
        if (!verified) return undefined;
        if (!rootPid) return false;
        return collect(await takeSnapshot()).length > 0;
      }).catch(() => undefined);
      return inspection;
    },
    async stop(): Promise<boolean> {
      if (!rootPid) return true;
      try {
        await inspection;
        if (await ready) {
          let live = collect(await takeSnapshot());
          for (let attempt = 0; attempt < 2 && live.length; attempt++) {
            await stopMembers(live);
            live = collect(await takeSnapshot());
          }
          if (!live.length) return true;
        }
      } catch {
        // A policy may block CIM or process handles as well as Add-Type.
      }
      try { child.kill(); } catch { /* The caller reports unverified cleanup. */ }
      return false;
    },
  };
}
