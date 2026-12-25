"use client";

// Update, restart and clearing the message of the last update. They are the page's only way to start one, whichever button is pressed.
// An update asks the server what it would do and what blocks it, asks the owner, and starts ops/scripts/update.mjs, which stops this
// dashboard, upgrades the core and every pack (or one pack alone), and starts it again. A job that runs would stop with it, so the question names that job, and
// the server starts nothing without a yes for it. While the dashboard is away this page keeps asking for it, and
// loads again when it is back. One that somebody else started is followed the same way, and never started a second time.

import { useEffect, useRef, useState } from "react";
import { triggerJobRun } from "@/lib/api-client";
import { notKnown, setWorking, whyNot, workLeft } from "@/components/page/away";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";
import type { UpdateStatus } from "@/lib/data/install";
import { answeredWith, counted, withStep } from "@/lib/pages/words";
import { stopsJob, type RunningJob } from "@/lib/restart-words";
import { RUNS_MS } from "@/lib/update-steps";
import { atWork, workInWords, type AtWork } from "@/lib/version-history";

const ADDRESS = "/api/install/update";
const ASK_EVERY = 3000;
/** How long the dashboard may be away before the owner hears of it. The page goes on asking. */
const QUIET = 10 * 60_000;

interface Plan {
  plan?: { only?: string; upToDate?: boolean; error?: string; blockers?: string[]; core?: { current: string; target: string | null }; packs?: { name: string; current: string; target: string | null }[] };
  blockers?: string[];
  mcpOnly?: boolean;
  error?: string;
  status?: UpdateStatus | null;
}
/** Whether the answer to a question about one pack is about something else: a core that does not know of one pack alone plans everything. */
export const notThatPack = (plan: Plan["plan"], asked?: string): boolean => Boolean(asked) && plan?.only !== asked;
/** What the owner is asked. An update of one pack runs no migration. */
export const updateQuestion = (what: string, one: boolean): string =>
  `This updates ${what}.${one ? " The core and the other packs stay as they are." : ""}\n\nThe dashboard stops, the update is installed, and the dashboard starts again in its own window. ${one ? "" : "A migration that needs your yes waits on this page. "}Scheduled jobs pause meanwhile. If the install fails, the code goes back to where it was.`;

/** After an update the last release check is older than what is installed: a new one is asked for before the page is read again.
 *  It is not waited for, and a check that does not start leaves the page saying "Not known" with "Check now". */
export async function checkAgain(status: Plan["status"], ask: () => Promise<unknown>, wait = 3000): Promise<void> {
  if (status?.state !== "updated") return;
  await Promise.race([ask().catch(() => {}), new Promise((r) => setTimeout(r, wait))]);
}

export type UpdateStep = "idle" | "asking" | "checking" | "starting" | "restarting" | "clearing" | "away";

const lines = (all: string[]) => all.map((one) => `- ${one}`).join("\n");
interface Refusal { error?: string; blockers?: string[]; running?: RunningJob }
const refusal = async (r: Response) => (await r.json().catch(() => ({}))) as Refusal;
const problem = (r: Response, { error, blockers }: Refusal) => `${error ?? withStep(answeredWith(r.status))}${blockers?.length ? `\n\n${lines(blockers)}` : ""}`;

const askToStop = (running: RunningJob, by: "restart" | "update") =>
  askConfirm(stopsJob(running, by), by === "restart" ? { title: "Restart Dodd now?", confirmLabel: "Restart now" } : { title: "Update now?", confirmLabel: "Update now" });

/** Starts it. While a job runs that nobody has said yes to, the server refuses and names it: then this asks, and again when another one has
 *  started by then. False: it did not start, and the owner knows why. What is at work: somebody else started that while the question was
 *  open, and nothing was started here. `yes`: the job that the owner was asked about already. `waits`: a question is open. */
async function start(by: "restart" | "update", body: object, failed: string, waits: (open: boolean) => void, yes?: RunningJob): Promise<boolean | AtWork> {
  for (;;) {
    const r = await fetch(ADDRESS, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, ...(yes ? { stopping: yes } : {}) }) }).catch(() => null);
    if (!r) {
      await showNotice(notKnown(`It isn't known whether the ${by} began.`, "Then load this page again."), { title: `No answer to the ${by}` });
      return false;
    }
    if (r.ok) return true;
    const no = await refusal(r);
    if (!no.running) {
      await showNotice(problem(r, no), { title: failed });
      return false;
    }
    waits(true);
    if (!(await askToStop(no.running, by))) return false;
    waits(false);
    const { work } = await ask();
    if (work) return work;
    yes = no.running;
  }
}

/** What an update would do, and what is at work by the server's own clock: null for nothing, undefined where the answer does not say.
 *  `only`: the plan of an update of that pack alone. */
async function ask(signal?: AbortSignal, only?: string): Promise<Plan & { work?: AtWork | null }> {
  const r = await fetch(only ? `${ADDRESS}?only=${encodeURIComponent(only)}` : ADDRESS, { cache: "no-store", signal });
  const answer = (await r.json()) as Plan;
  return { ...answer, work: answer.status === undefined ? undefined : atWork(answer.status, Date.parse(r.headers.get("date") ?? "") || Date.now()) };
}

/** Waits until nothing is at work any more, then loads the page again. False: nobody answered for as long as an update is taken to run.
 *  `show` gets what the server says meanwhile, `quiet` is called once when it has said nothing for a while. */
async function comeBack(show: (work: AtWork) => void, quiet: () => void, stop: AbortSignal): Promise<boolean> {
  let heard = Date.now();
  let told = false;
  while (Date.now() - heard < RUNS_MS && !stop.aborted) {
    await new Promise((r) => setTimeout(r, ASK_EVERY));
    if (stop.aborted) break;
    try {
      const { work, status } = await ask(stop);
      if (work !== undefined) heard = Date.now();
      if (work) show(work);
      if (work === null) {
        await checkAgain(status, () => triggerJobRun("release-check"));
        location.reload();
        return true;
      }
    } catch {
      // It is away.
    }
    if (!told && !stop.aborted && Date.now() - heard > QUIET) {
      told = true;
      quiet();
    }
  }
  return stop.aborted;
}

/** `running`: what was at work when the page was read, started here or anywhere else. `names`: of the packs, by their name in the updater's answers. */
export function useUpdate(running: AtWork | null, names: Record<string, string>) {
  const [step, setStep] = useState<UpdateStep>("idle");
  /** The id of the row whose own Update was pressed; null for the update of everything. */
  const [one, setOne] = useState<string | null>(null);
  /** What is followed, and whether a press on this page led to it. */
  const [work, setWork] = useState<(AtWork & { pressed: boolean }) | null>(null);
  const left = useRef<AbortController>(null);
  useEffect(() => {
    left.current = new AbortController();
    return () => {
      left.current?.abort();
      workLeft();
    };
  }, []);

  const follow = async (now: AtWork, pressed: boolean) => {
    setStep("away");
    setWork({ ...now, pressed });
    const restart = now.kind === "restart";
    // The first second does not say which of the two it is: what was known before stays.
    const show = (w: AtWork) => setWork((was) => (w.kind === "either" && was ? was : { ...w, pressed }));
    const quiet = () => void showNotice(`The dashboard has not answered for ten minutes. This page goes on asking. ${restart ? "Check .dodd/updates." : "Look at its window, or start it with start.bat. The log of the update is in .dodd/updates."}`, { title: restart ? "Still restarting?" : "Still updating?" });
    if (!(await comeBack(show, quiet, left.current!.signal))) setStep("idle");
  };

  // What is asked for meanwhile says the same as this page, also after leaving it: the dashboard is meant to be away.
  const words = step === "away" && work ? /^.+?\.(?= )/.exec(workInWords(work, names))![0] : null;
  useEffect(() => { if (words) setWorking(words, RUNS_MS); else if (step === "idle") setWorking(null); }, [words, step]);

  const at = useRef(step);
  useEffect(() => { at.current = step; });
  useEffect(() => {
    if (running && at.current === "idle") void follow(running, false);
  }, [Boolean(running)]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the page says so

  /** Does `todo` unless something is at work already; what goes wrong is said, and the buttons can be pressed again. */
  const only = async (first: UpdateStep, title: string, todo: () => Promise<void>) => {
    if (step !== "idle") return;
    setStep(first);
    try {
      await todo();
    } catch (err) {
      // Only a look that ended because the page was left is not worth a word.
      if ((err as Error).name !== "AbortError") await showNotice(whyNot(err), { title });
    } finally {
      setStep((now) => (now === "away" ? now : "idle"));
    }
  };

  /** Everything, or `pack` alone: then the core and the other packs stay. */
  const update = (pack?: { id: string; name: string }) => only("checking", "Cannot check the update", async () => {
    setOne(pack?.id ?? null);
    const pre = await ask(left.current!.signal, pack?.id);
    if (pre.work) return follow(pre.work, true);
    const wrong = pre.error || pre.plan?.error;
    if (wrong) return showNotice(wrong, { title: "Cannot check the update" });
    if (notThatPack(pre.plan, pack?.id)) return showNotice(`The answer is not a plan for ${pack!.name} alone, so nothing was started. Load this page again.`, { title: "Cannot check the update" });
    if (pre.plan?.upToDate) return showNotice(pack ? `No newer release of ${pack.name} can be installed.` : "Everything is on its newest release.", { title: "Up to date" });
    if (pre.plan?.blockers?.length) return showNotice(lines(pre.plan.blockers), { title: "The update can't start yet" });
    const stopMcp = Boolean(pre.blockers?.length && pre.mcpOnly);
    if (stopMcp) {
      const ok = await askConfirm(
        `${counted(pre.blockers!.length, "Claude session runs", "Claude sessions run")} the Dodd MCP server from the core, which the update replaces:\n\n${lines(pre.blockers!)}\n\nStop those servers and update? The sessions stay open but lose the Dodd tools until you restart them. A session in the middle of a task may fail its next Dodd tool call.`,
        { title: "Stop the Dodd MCP servers?", confirmLabel: "Stop them and continue" },
      );
      if (!ok) return;
    } else if (pre.blockers?.length) {
      return showNotice(`These run from the folders that the update replaces, so nothing was stopped. Close them (each Claude session starts a Dodd MCP server), then try again:\n\n${lines(pre.blockers)}`, { title: "Close these first" });
    }
    const { core, packs = [] } = pre.plan ?? {};
    const what = [...(core?.target ? [`the core from ${core.current} to ${core.target}`] : []), ...packs.filter((p) => p.target).map((p) => `${names[p.name] ?? p.name} from ${p.current} to ${p.target}`)].join(", ");
    const ok = await askConfirm(
      updateQuestion(what, Boolean(pack)),
      { title: "Update now?", confirmLabel: "Update" },
    );
    if (!ok) return;
    setStep("starting");
    // The question may have been open for long. It was answered with yes, so opening another page does not stop this look or the start after it.
    const { work: other } = await ask();
    if (other) return follow(other, true);
    const started = await start("update", { stopMcp, ...(pack ? { only: pack.id } : {}) }, "The update did not start", (open) => setStep(open ? "asking" : "starting"));
    if (started) await follow(started === true ? { kind: "update", what: [] } : started, true);
  });

  const restart = () => only("asking", "Could not restart", async () => {
    const looked = await fetch(`${ADDRESS}?running=1`, { cache: "no-store", signal: left.current!.signal });
    if (!looked.ok) return showNotice(problem(looked, await refusal(looked)), { title: "Could not restart" });
    const { running } = await refusal(looked);
    const ok = running ? await askToStop(running, "restart") : await askConfirm("Restart the dashboard now? Scheduled jobs pause while it restarts.", { title: "Restart Dodd?", confirmLabel: "Restart" });
    if (!ok) return;
    setStep("restarting");
    const { work: other } = await ask();
    if (other) return follow(other, true);
    const started = await start("restart", { restartOnly: true }, "Could not restart", (open) => setStep(open ? "asking" : "restarting"), running);
    if (started) await follow(started === true ? { kind: "restart", what: [] } : started, true);
  });

  const clear = () => only("clearing", "Could not clear the message", async () => {
    const r = await fetch(ADDRESS, { method: "DELETE" });
    if (!r.ok) return showNotice(problem(r, await refusal(r)), { title: "Could not clear the message" });
    location.reload();
  });

  return { step, one, work: step === "away" ? work : null, names, update, restart, clear };
}
export type Update = ReturnType<typeof useUpdate>;
