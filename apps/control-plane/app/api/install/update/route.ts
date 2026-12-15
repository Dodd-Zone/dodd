// GET  /api/install/update — what Update now would do, and what blocks it, without
//                            changing anything: { plan, blockers, status }.
// POST /api/install/update — start the update: ops/scripts/update.mjs, copied to
//      the temp folder and started outside this dashboard's process tree (WMI
//      Win32_Process.Create), because it stops this dashboard, upgrades the core
//      and packs, and starts it again. Answers 202 at once; the result is
//      <state>/updates/status.json, which Dodd status (/status) reads when the dashboard
//      is back. Refused on the staging dashboard, and while something blocks it.
//      { stopMcp: true } lets the updater stop Dodd MCP servers (open Claude
//      sessions) when they are all that blocks; anything else still refuses.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { writeFileAtomic } from "@dodd/core-lib";
import { withoutMcpBridgeCredentials } from "@dodd/core-lib/mcp-bridge-env";
import { PORT, ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { STAGING_REFUSED, isStaging } from "@/lib/staging";
import { makeLogger } from "@/lib/logger";

const run = promisify(execFile);
const log = makeLogger("install");
const UPDATER = path.join(ROOT, "ops", "scripts", "update.mjs");
const statusFile = path.join(STATE_ROOT, "updates", "status.json");

async function preflight() {
  const { stdout } = await run(process.execPath, [UPDATER, "--check", "--ws", WORKSPACE_ROOT, "--core", ROOT, "--port", String(PORT)], { cwd: ROOT, windowsHide: true, timeout: 60_000, env: withoutMcpBridgeCredentials(process.env) });
  return JSON.parse(stdout) as { plan: { upToDate?: boolean; error?: string; blockers?: string[]; planId?: string; core?: { current: string; target: string | null }; packs?: { name: string; current: string; target: string | null }[] }; blockers: string[]; mcpServers?: number[]; mcpOnly?: boolean };
}

function readStatus() {
  try {
    return JSON.parse(fs.readFileSync(statusFile, "utf8"));
  } catch {
    return null;
  }
}

export async function GET() {
  try {
    return NextResponse.json({ ...(await preflight()), status: readStatus(), staging: isStaging() });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message.split("\n")[0], status: readStatus() }, { status: 500 });
  }
}

export async function POST(req: Request) {
  let body: { restartOnly?: unknown; stopMcp?: unknown } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    /* no body */
  }
  // { restartOnly: true } stops and starts this dashboard through the same path,
  // nothing else: how the staging dashboard tests it. Staging refuses a real update.
  const restartOnly = body.restartOnly === true;
  const stopMcp = body.stopMcp === true;
  let planId: string | undefined;
  if (isStaging() && !restartOnly) return NextResponse.json({ error: STAGING_REFUSED }, { status: 403 });
  if (!restartOnly) {
    const pre = await preflight().catch((e: Error) => ({ error: e.message }));
    if ("error" in pre) return NextResponse.json({ error: pre.error }, { status: 500 });
    if (pre.plan.error) return NextResponse.json({ error: pre.plan.error }, { status: 409 });
    if (pre.plan.upToDate) return NextResponse.json({ error: "Up to date: nothing to install." }, { status: 409 });
    if (pre.plan.blockers?.length) return NextResponse.json({ error: "Resolve these upgrade blockers first.", blockers: pre.plan.blockers }, { status: 409 });
    if (pre.blockers.length && !(stopMcp && pre.mcpOnly)) return NextResponse.json({ error: "Close these first: they run from the checkouts being updated.", blockers: pre.blockers, mcpOnly: pre.mcpOnly === true }, { status: 409 });
    planId = pre.plan.planId;
  }

  // A copy outside the core: the upgrade rewrites the core while the updater runs.
  const copy = path.join(os.tmpdir(), `dodd-update-${Date.now()}.mjs`);
  fs.copyFileSync(UPDATER, copy);
  fs.mkdirSync(path.dirname(statusFile), { recursive: true });
  const attempt = `${Date.now()}-${process.pid}`;
  writeFileAtomic(statusFile, JSON.stringify({ state: "starting", attempt, at: new Date().toISOString() }, null, 2) + "\n");
  const args = [copy, "--ws", WORKSPACE_ROOT, "--core", ROOT, "--port", String(PORT), "--attempt-id", attempt,
    ...(planId ? ["--expected-plan", planId] : []), ...(restartOnly ? ["--restart-only"] : []), ...(stopMcp ? ["--stop-mcp"] : []),
  ];
  const env = withoutMcpBridgeCredentials(process.env);
  try {
    if (process.platform === "win32") {
      // WMI starts it as a child of WmiPrvSE, not of this dashboard, so stopping the dashboard's tree leaves it running.
      const q = (s: string) => s.replace(/'/g, "''");
      const line = [process.execPath, ...args].map((a) => (/^--/.test(a) || /^\d+$/.test(a) ? a : `"${a}"`)).join(" ");
      const ps = `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${q(line)}'; CurrentDirectory = '${q(os.tmpdir())}' }; $r.ReturnValue`;
      const psFile = path.join(os.tmpdir(), `dodd-update-launch-${Date.now()}.ps1`);
      fs.writeFileSync(psFile, ps);
      try {
        const { stdout } = await run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psFile], { windowsHide: true, timeout: 30_000, env });
        if (stdout.trim() !== "0") throw new Error(`Win32_Process.Create returned ${stdout.trim()}`);
      } finally {
        fs.rmSync(psFile, { force: true });
      }
    } else {
      spawn(process.execPath, args, { cwd: os.tmpdir(), detached: true, stdio: "ignore", env }).unref();
    }
  } catch (e) {
    writeFileAtomic(statusFile, JSON.stringify({ state: "failed", attempt, at: new Date().toISOString(), error: `could not start the updater: ${(e as Error).message}` }, null, 2) + "\n");
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  log.info("update started", { copy });
  return NextResponse.json({ started: true }, { status: 202 });
}

export async function DELETE() {
  const cur = readStatus();
  if (!cur) return NextResponse.json({ cleared: false });
  if (["preparing", "starting", "stopping", "upgrading", "rolling-back"].includes(cur.state)) {
    return NextResponse.json({ error: "An update is currently in progress." }, { status: 409 });
  }
  fs.rmSync(statusFile, { force: true });
  log.info("update status cleared", { state: cur.state, attempt: cur.attempt });
  return NextResponse.json({ cleared: true });
}
