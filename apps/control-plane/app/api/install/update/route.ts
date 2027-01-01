// GET  /api/install/update — what Update now would do, and what blocks it, without
//                            changing anything: { plan, blockers, status }.
// GET  /api/install/update?running=1 — only the job that a restart or an update would
//                            stop: { running: { job } | null }; job is null when it
//                            can't be read whether one runs (lib/data/running-job.ts).
// POST /api/install/update — start the update: ops/scripts/update.mjs, copied to
//      the temp folder and started outside this dashboard's process tree (WMI
//      Win32_Process.Create), because it stops this dashboard, upgrades the core
//      and packs, and starts it again. Answers 202 at once; the result is
//      <state>/updates/status.json, which Versions and updates reads when the dashboard
//      is back. Refused on the staging dashboard, and while something blocks it.
//      { stopMcp: true } lets the updater stop Dodd MCP servers (open Claude
//      sessions) when they are all that blocks; anything else still refuses.
//      While a job runs that would stop with the dashboard, both an update and a
//      restart answer 409 with { running }. { stopping: <that running> } is the
//      owner's yes, and it holds for the job that it names, not for another one.
// Both take one pack alone: GET ?only=<pack id> answers the plan for it, and POST { only } runs that plan
//      (update.mjs --only). The core and the other packs stay; the dashboard restarts all the same.
//      "core" is refused: the core moves together with its packs.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, restartEnv, spawn } from "@dodd/core-lib/child-process";
import { windowsPowerShell } from "@dodd/core-lib/program-paths";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { writeFileAtomic } from "@dodd/core-lib";
import { PORT, ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { runningJob } from "@/lib/data/running-job";
import { recordNotStarted } from "@/lib/data/update-history";
import { allowed, stopsJob } from "@/lib/restart-words";
import { STAGING_REFUSED, isStaging } from "@/lib/staging";
import { ONE_PACK } from "@/lib/version-rows";
import { makeLogger } from "@/lib/logger";
import { maskSecrets } from "@/lib/mask-secrets.mjs";

const run = promisify(execFile);
const log = makeLogger("install");
const UPDATER = path.join(ROOT, "ops", "scripts", "update.mjs");
const statusFile = path.join(STATE_ROOT, "updates", "status.json");

/** The pack that an update is for, when it is for one alone. Undefined: everything. Null: not a pack id. */
function onlyPack(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return undefined;
  return typeof value === "string" && ONE_PACK.test(value) ? value : null;
}
const NOT_A_PACK = "Only a pack can be updated alone: the core moves together with its packs.";
const TOOK_TOO_LONG = "Looking at what an update would do took more than 60 seconds and was stopped, so nothing is known and nothing was changed. A release server or a pack's folder is slow. Try again, or run node ops/scripts/update.mjs --check --ws <workspace> to see where it waits.";
const NOT_THAT_PLAN = "The answer is not a plan for this pack alone, so nothing was started. The installed core can't update one pack: use Update now.";

async function preflight(only?: string) {
  const { stdout } = await run(process.execPath, [UPDATER, "--check", "--ws", WORKSPACE_ROOT, "--core", ROOT, "--port", String(PORT), ...(only ? ["--only", only] : [])], { cwd: ROOT, windowsHide: true, timeout: 60_000, env: restartEnv(WORKSPACE_ROOT, ROOT) }) // it fetches the core and the packs, as the update does
    // What a killed call says is only its command line.
    .catch((e: Error & { killed?: boolean }) => { throw e.killed ? new Error(TOOK_TOO_LONG) : e; });
  return JSON.parse(stdout) as { plan: { upToDate?: boolean; only?: string; error?: string; blockers?: string[]; planId?: string; core?: { current: string; target: string | null }; packs?: { name: string; current: string; target: string | null }[] }; blockers: string[]; mcpServers?: number[]; mcpOnly?: boolean };
}

function readStatus() {
  try {
    return JSON.parse(fs.readFileSync(statusFile, "utf8"));
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  if (query.has("running")) return NextResponse.json({ running: await runningJob() });
  const only = onlyPack(query.get("only"));
  if (only === null) return NextResponse.json({ error: NOT_A_PACK }, { status: 400 });
  try {
    return NextResponse.json({ ...(await preflight(only)), status: readStatus(), staging: isStaging() });
  } catch (e) {
    return NextResponse.json({ error: maskSecrets((e as Error).message.split("\n")[0]), status: readStatus() }, { status: 500 });
  }
}

export async function POST(req: Request) {
  let body: { restartOnly?: unknown; stopMcp?: unknown; stopping?: unknown; only?: unknown } = {};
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
  // A restart installs nothing, so it has no pack of its own. A body says null only where it lost the pack's id: that is not "everything".
  const only = restartOnly ? undefined : body.only === null ? null : onlyPack(body.only);
  if (only === null) return NextResponse.json({ error: NOT_A_PACK }, { status: 400 });
  if (!restartOnly) {
    const pre = await preflight(only).catch((e: Error) => ({ error: maskSecrets(e.message) }));
    if ("error" in pre) return NextResponse.json({ error: pre.error }, { status: 500 });
    if (pre.plan.error) return NextResponse.json({ error: pre.plan.error }, { status: 409 });
    if (only && pre.plan.only !== only) return NextResponse.json({ error: NOT_THAT_PLAN }, { status: 409 });
    if (pre.plan.upToDate) return NextResponse.json({ error: "Up to date: nothing to install." }, { status: 409 });
    if (pre.plan.blockers?.length) return NextResponse.json({ error: "The update can't start yet.", blockers: pre.plan.blockers }, { status: 409 });
    if (pre.blockers.length && !(stopMcp && pre.mcpOnly)) return NextResponse.json({ error: "Close these first: they run from the folders that the update replaces.", blockers: pre.blockers, mcpOnly: pre.mcpOnly === true }, { status: 409 });
    planId = pre.plan.planId;
  }

  // Looked at last, so that as little time as possible is left for another job to start.
  const running = await runningJob();
  if (!allowed(running, body.stopping)) return NextResponse.json({ error: stopsJob(running!, restartOnly ? "restart" : "update"), running }, { status: 409 });

  // A copy outside the core: the upgrade rewrites the core while the updater runs.
  const copy = path.join(os.tmpdir(), `dodd-update-${Date.now()}.mjs`);
  fs.copyFileSync(UPDATER, copy);
  fs.mkdirSync(path.dirname(statusFile), { recursive: true });
  const attempt = `${Date.now()}-${process.pid}`;
  writeFileAtomic(statusFile, JSON.stringify({ state: "starting", attempt, at: new Date().toISOString() }, null, 2) + "\n");
  const args = [copy, "--ws", WORKSPACE_ROOT, "--core", ROOT, "--port", String(PORT), "--attempt-id", attempt,
    ...(planId ? ["--expected-plan", planId] : []), ...(restartOnly ? ["--restart-only"] : []), ...(stopMcp ? ["--stop-mcp"] : []), ...(only ? ["--only", only] : []),
  ];
  // The updater starts Dodd again, so it gets what the installed modules need, as this dashboard did.
  const env = restartEnv(WORKSPACE_ROOT, ROOT);
  try {
    if (process.platform === "win32") {
      // WMI starts it as a child of WmiPrvSE, not of this dashboard, so stopping the dashboard's tree leaves it running.
      const q = (s: string) => s.replace(/'/g, "''");
      const line = [process.execPath, ...args].map((a) => (/^--/.test(a) || /^\d+$/.test(a) ? a : `"${a}"`)).join(" ");
      const ps = `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${q(line)}'; CurrentDirectory = '${q(os.tmpdir())}' }; $r.ReturnValue`;
      const psFile = path.join(os.tmpdir(), `dodd-update-launch-${Date.now()}.ps1`);
      fs.writeFileSync(psFile, ps);
      try {
        const { stdout } = await run(windowsPowerShell(), ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psFile], { windowsHide: true, timeout: 30_000, env });
        if (stdout.trim() !== "0") throw new Error(`Win32_Process.Create returned ${stdout.trim()}`);
      } finally {
        fs.rmSync(psFile, { force: true });
      }
    } else {
      spawn(process.execPath, args, { cwd: os.tmpdir(), detached: true, stdio: "ignore", env }).unref();
    }
  } catch (e) {
    const error = maskSecrets((e as Error).message);
    recordNotStarted(attempt, error);
    return NextResponse.json({ error }, { status: 500 });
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
