"use client";

// Update now, Restart, and UpdateFailureBar on Dodd status (/status).
// Update now asks the server what an update would do and what blocks it, confirms,
// and starts ops/scripts/update.mjs, which stops this dashboard, upgrades the core
// and packs, and starts it again in its own window. While the dashboard is down
// this page keeps asking for it, and reloads when it is back.

import { useState } from "react";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";

type Pre = {
  plan?: { upToDate?: boolean; error?: string; blockers?: string[]; core?: { current: string; target: string | null }; packs?: { name: string; current: string; target: string | null }[] };
  blockers?: string[];
  mcpOnly?: boolean;
  error?: string;
};

async function pollUntilBack(clickedAt: number): Promise<boolean> {
  const until = Date.now() + 10 * 60_000;
  let wentDown = false;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 3000));
    try {
      const r = await fetch("/api/install/update", { cache: "no-store" });
      const st = ((await r.json()) as { status?: { state?: string; at?: string } }).status;
      const fresh = st?.at ? Date.parse(st.at) >= clickedAt : false;
      if (st?.state && fresh && !["preparing", "starting", "stopping", "upgrading", "rolling-back"].includes(st.state)) {
        location.reload();
        return true;
      }
      if (wentDown && st?.state && !["preparing", "starting", "stopping", "upgrading", "rolling-back"].includes(st.state)) {
        location.reload();
        return true;
      }
    } catch {
      wentDown = true;
    }
  }
  return false;
}

async function triggerRestart(
  setState: (s: "idle" | "restarting" | "waiting") => void,
  confirmText = "Restart the dashboard now? Scheduled jobs pause while it restarts.",
) {
  const ok = await askConfirm(confirmText, { title: "Restart Dodd?", confirmLabel: "Restart" });
  if (!ok) return;
  setState("restarting");
  const clickedAt = Date.now() - 2000;
  try {
    const r = await fetch("/api/install/update", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ restartOnly: true }),
    });
    if (!r.ok) {
      const body = (await r.json().catch(() => ({}))) as { error?: string };
      setState("idle");
      await showNotice(body.error ?? `HTTP ${r.status}`, { title: "Could not restart" });
      return;
    }
    setState("waiting");
    const back = await pollUntilBack(clickedAt);
    if (!back) {
      setState("idle");
      await showNotice("The dashboard did not come back within ten minutes. Check .dodd/updates/.", { title: "Still restarting?" });
    }
  } catch (e) {
    setState("idle");
    await showNotice((e as Error).message, { title: "Could not restart" });
  }
}

export function UpdateButton({ waiting }: { waiting: string[] }) {
  const [state, setState] = useState<"idle" | "checking" | "starting" | "waiting">("idle");

  async function start() {
    setState("checking");
    try {
      const pre = (await (await fetch("/api/install/update", { cache: "no-store" })).json()) as Pre;
      if (pre.error || pre.plan?.error) return void (await showNotice(pre.error || pre.plan?.error || "", { title: "Cannot check the update" }));
      if (pre.plan?.upToDate) return void (await showNotice("Everything is on its newest release.", { title: "Up to date" }));
      if (pre.plan?.blockers?.length) {
        return void (await showNotice(pre.plan.blockers.map((b) => `- ${b}`).join("\n"), { title: "Resolve these upgrade blockers first" }));
      }
      let stopMcp = false;
      if (pre.blockers?.length && pre.mcpOnly) {
        stopMcp = await askConfirm(
          `${pre.blockers.length} Claude session(s) run the Dodd MCP server from the core, which the update replaces:\n\n${pre.blockers.map((b) => `- ${b}`).join("\n")}\n\nStop those servers and update? The sessions stay open but lose the Dodd tools until you restart them. A session in the middle of a task may fail its next Dodd tool call.`,
          { title: "Stop the Dodd MCP servers?", confirmLabel: "Stop them and continue" },
        );
        if (!stopMcp) return;
      } else if (pre.blockers?.length) {
        return void (await showNotice(
          `These run from the checkouts the update replaces, so nothing was stopped. Close them (each Claude session starts a Dodd MCP server), then try again:\n\n${pre.blockers.map((b) => `- ${b}`).join("\n")}`,
          { title: "Close these first" },
        ));
      }
      const what = [pre.plan?.core?.target ? `the core ${pre.plan.core.current} -> ${pre.plan.core.target}` : null, ...(pre.plan?.packs ?? []).filter((p) => p.target).map((p) => `${p.name} ${p.current} -> ${p.target}`)].filter(Boolean).join(", ");
      const ok = await askConfirm(
        `This updates ${what}.\n\nThe dashboard stops, the upgrade runs (automatic migrations only; one that needs your yes waits here), and the dashboard starts again in its own window. Scheduled jobs pause meanwhile. If the install fails, the code goes back to where it was.`,
        { title: "Update now?", confirmLabel: "Update" },
      );
      if (!ok) return;
      setState("starting");
      const clickedAt = Date.now() - 2000;
      const r = await fetch("/api/install/update", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stopMcp }) });
      const body = (await r.json().catch(() => ({}))) as { error?: string; blockers?: string[] };
      if (!r.ok) return void (await showNotice(`${body.error ?? `HTTP ${r.status}`}${body.blockers?.length ? `\n\n${body.blockers.map((b) => `- ${b}`).join("\n")}` : ""}`, { title: "The update did not start" }));
      setState("waiting");
      const back = await pollUntilBack(clickedAt);
      if (!back) {
        setState("idle");
        await showNotice("The dashboard did not come back within ten minutes. Look at its window, or start it with start.bat; the update log is in .dodd/updates/.", { title: "Still updating?" });
      }
    } finally {
      setState((s) => (s === "waiting" ? s : "idle"));
    }
  }

  if (state === "waiting") return <span className="upd-wait" role="status">Updating: the dashboard is restarting. This page reloads when it is back.</span>;
  return (
    <button type="button" className="abtn abtn--primary" disabled={state !== "idle"} onClick={() => void start()} title={waiting.join(", ")}>
      {state === "checking" ? "Checking…" : state === "starting" ? "Starting…" : "Update now"}
    </button>
  );
}

export function RestartButton() {
  const [state, setState] = useState<"idle" | "restarting" | "waiting">("idle");
  if (state === "waiting") return <span className="upd-wait" role="status">Restarting: this page reloads when the dashboard is back.</span>;
  return (
    <button
      type="button"
      className="abtn"
      disabled={state !== "idle"}
      onClick={() => void triggerRestart(setState)}
      title="Stop and restart the dashboard (via start.bat / start.sh)"
    >
      {state === "restarting" ? "Restarting…" : "Restart"}
    </button>
  );
}

export function UpdateFailureBar({ error, canRestart }: { error: string; canRestart: boolean }) {
  const [state, setState] = useState<"idle" | "restarting" | "clearing" | "waiting">("idle");

  async function clearMessage() {
    setState("clearing");
    try {
      const r = await fetch("/api/install/update", { method: "DELETE" });
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        setState("idle");
        await showNotice(body.error ?? `HTTP ${r.status}`, { title: "Could not clear message" });
        return;
      }
      location.reload();
    } catch (e) {
      setState("idle");
      await showNotice((e as Error).message, { title: "Could not clear message" });
    }
  }

  return (
    <div className="upd-bar">
      <span>
        <b>Last update failed:</b> {error}
      </span>
      <span style={{ display: "inline-flex", gap: "0.5rem" }}>
        {state === "waiting" ? (
          <span className="upd-wait" role="status">Restarting: this page reloads when the dashboard is back.</span>
        ) : (
          <>
            {canRestart ? (
              <button
                type="button"
                className="abtn abtn--primary"
                disabled={state !== "idle"}
                onClick={() => void triggerRestart((s) => setState(s))}
              >
                {state === "restarting" ? "Restarting…" : "Retry restart"}
              </button>
            ) : null}
            <button type="button" className="abtn" disabled={state !== "idle"} onClick={() => void clearMessage()}>
              {state === "clearing" ? "Clearing…" : "Clear message"}
            </button>
          </>
        )}
      </span>
    </div>
  );
}
