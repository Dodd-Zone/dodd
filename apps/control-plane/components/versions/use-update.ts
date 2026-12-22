"use client";

// Update, restart and clearing the message of the last update. They are the page's only way to start one, whichever button is pressed.
// An update asks the server what it would do and what blocks it, asks the owner, and starts ops/scripts/update.mjs, which stops this
// dashboard, upgrades the core and every pack, and starts it again. While the dashboard is away this page keeps asking for it, and
// loads again when it is back.

import { useEffect, useRef, useState } from "react";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";
import { BUSY_STATES } from "@/lib/version-history";

const ADDRESS = "/api/install/update";
const ASK_EVERY = 3000;
const GIVE_UP = 10 * 60_000;

interface Plan {
  plan?: { upToDate?: boolean; error?: string; blockers?: string[]; core?: { current: string; target: string | null }; packs?: { name: string; current: string; target: string | null }[] };
  blockers?: string[];
  mcpOnly?: boolean;
  error?: string;
}
export type UpdateStep = "idle" | "checking" | "starting" | "restarting" | "clearing" | "updating" | "coming-back";

const lines = (all: string[]) => all.map((one) => `- ${one}`).join("\n");
const said = (err: unknown) => (err instanceof TypeError ? "The dashboard did not answer. Check that it runs, then try again." : (err as Error).message);
const problem = async (r: Response) => {
  const body = (await r.json().catch(() => ({}))) as { error?: string; blockers?: string[] };
  return `${body.error ?? `The dashboard answered with error ${r.status}.`}${body.blockers?.length ? `\n\n${lines(body.blockers)}` : ""}`;
};

/** Waits until the update or restart is over, then loads the page again. False: it took too long. */
async function comeBack(from: number, stop: AbortSignal): Promise<boolean> {
  const until = Date.now() + GIVE_UP;
  let away = false;
  while (Date.now() < until && !stop.aborted) {
    await new Promise((r) => setTimeout(r, ASK_EVERY));
    if (stop.aborted) break;
    try {
      const { status } = (await (await fetch(ADDRESS, { cache: "no-store", signal: stop })).json()) as { status?: { state?: string; at?: string } };
      if (status?.state && !BUSY_STATES.includes(status.state) && (away || (status.at && Date.parse(status.at) >= from))) {
        location.reload();
        return true;
      }
    } catch {
      away = true;
    }
  }
  return stop.aborted;
}

/** `running`: the page was read while an update is at work, started here or anywhere else. */
export function useUpdate(running: boolean) {
  const [step, setStep] = useState<UpdateStep>("idle");
  const left = useRef<AbortController>(null);
  useEffect(() => {
    left.current = new AbortController();
    return () => left.current?.abort();
  }, []);

  const follow = async (now: UpdateStep, from: number, late: string) => {
    setStep(now);
    if (await comeBack(from, left.current!.signal)) return;
    setStep("idle");
    await showNotice(`The dashboard did not come back within ten minutes. ${late}`, { title: now === "updating" ? "Still updating?" : "Still restarting?" });
  };
  const followUpdate = (from: number) => follow("updating", from, "Look at its window, or start it with start.bat. The log of the update is in .dodd/updates.");

  const at = useRef(step);
  useEffect(() => { at.current = step; });
  useEffect(() => {
    if (running && at.current === "idle") void followUpdate(0);
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the page says so

  /** Does `work` unless something is at work already; what goes wrong is said, and the buttons can be pressed again. */
  const only = async (first: UpdateStep, title: string, work: () => Promise<void>) => {
    if (step !== "idle") return;
    setStep(first);
    try {
      await work();
    } catch (err) {
      await showNotice(said(err), { title });
    } finally {
      setStep((now) => (now === "updating" || now === "coming-back" ? now : "idle"));
    }
  };

  const update = () => only("checking", "Cannot check the update", async () => {
    const pre = (await (await fetch(ADDRESS, { cache: "no-store" })).json()) as Plan;
    const wrong = pre.error || pre.plan?.error;
    if (wrong) return showNotice(wrong, { title: "Cannot check the update" });
    if (pre.plan?.upToDate) return showNotice("Everything is on its newest release.", { title: "Up to date" });
    if (pre.plan?.blockers?.length) return showNotice(lines(pre.plan.blockers), { title: "Resolve these upgrade blockers first" });
    const stopMcp = Boolean(pre.blockers?.length && pre.mcpOnly);
    if (stopMcp) {
      const ok = await askConfirm(
        `${pre.blockers!.length} Claude session(s) run the Dodd MCP server from the core, which the update replaces:\n\n${lines(pre.blockers!)}\n\nStop those servers and update? The sessions stay open but lose the Dodd tools until you restart them. A session in the middle of a task may fail its next Dodd tool call.`,
        { title: "Stop the Dodd MCP servers?", confirmLabel: "Stop them and continue" },
      );
      if (!ok) return;
    } else if (pre.blockers?.length) {
      return showNotice(`These run from the folders that the update replaces, so nothing was stopped. Close them (each Claude session starts a Dodd MCP server), then try again:\n\n${lines(pre.blockers)}`, { title: "Close these first" });
    }
    const { core, packs = [] } = pre.plan ?? {};
    const what = [...(core?.target ? [`the core from ${core.current} to ${core.target}`] : []), ...packs.filter((p) => p.target).map((p) => `${p.name} from ${p.current} to ${p.target}`)].join(", ");
    const ok = await askConfirm(
      `This updates ${what}.\n\nThe dashboard stops, the upgrade runs (automatic migrations only; one that needs your yes waits here), and the dashboard starts again in its own window. Scheduled jobs pause meanwhile. If the install fails, the code goes back to where it was.`,
      { title: "Update now?", confirmLabel: "Update" },
    );
    if (!ok) return;
    setStep("starting");
    const from = Date.now() - 2000;
    const r = await fetch(ADDRESS, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stopMcp }) });
    if (!r.ok) return showNotice(await problem(r), { title: "The update did not start" });
    await followUpdate(from);
  });

  const restart = () => only("restarting", "Could not restart", async () => {
    if (!(await askConfirm("Restart the dashboard now? Scheduled jobs pause while it restarts.", { title: "Restart Dodd?", confirmLabel: "Restart" }))) return;
    const from = Date.now() - 2000;
    const r = await fetch(ADDRESS, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ restartOnly: true }) });
    if (!r.ok) return showNotice(await problem(r), { title: "Could not restart" });
    await follow("coming-back", from, "Check .dodd/updates.");
  });

  const clear = () => only("clearing", "Could not clear the message", async () => {
    const r = await fetch(ADDRESS, { method: "DELETE" });
    if (!r.ok) return showNotice(await problem(r), { title: "Could not clear the message" });
    location.reload();
  });

  return { step, away: step === "updating" || step === "coming-back", update, restart, clear };
}
export type Update = ReturnType<typeof useUpdate>;
