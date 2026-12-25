"use client";

import { useState, type ReactNode } from "react";
import { Button, Disclosure, InlineAlert, InlineConfirm } from "@dodd/ui";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import { useLastView } from "@/components/page/use-last-view";
import { setJobsPaused } from "@/lib/api-client";
import type { JobsView } from "@/lib/pages/jobs";
import { counted, withStep } from "@/lib/pages/words";
import { whyNot } from "@/components/page/away";

interface Pause {
  /** For the toolbar: Pause all jobs, which asks first, or Resume all jobs. None where it can't be read which of them it is, and none while the
   *  file that holds the pause can't be used; an alert says so. */
  button: ReactNode;
  asking: boolean;
  setAsking: (asking: boolean) => void;
  busy: boolean;
  pauseAll: () => void;
  /** What came of the last change. `missed`: the ids of the jobs with a run that will not be made up. */
  said: { tone: "info" | "error"; text: string; missed?: string[] } | null;
}

/** Whether the question can still be answered: while the jobs are read for the first time, and as long as they can be paused. */
export const canAsk = (read: Pick<JobsView, "paused" | "configError"> | null, paused: boolean | null | undefined, failed: boolean): boolean => (read ? paused === false && !read.configError : !failed);

/** The switch for all jobs of this scheduler. `onChanged` reads the page again. */
export function usePauseAll(view: Loading<JobsView>, onChanged: () => void): Pause {
  const read = useLastView<object>(view, {}) as JobsView | null;
  const failed = Boolean(usePageView<object>(view, {})?.error) && !read;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Pause["said"]>(null);
  // What the answer to the last change was, until the page has been read again.
  const [now, setNow] = useState<{ since: JobsView | null; paused: boolean } | null>(null);
  const paused = now && now.since === read ? now.paused : read?.paused;
  // A question that has lost its button is over. Only hidden, it would ask again by itself once the page can be read, the file is repaired or the jobs are resumed.
  if (asking && !canAsk(read, paused, failed)) setAsking(false);

  async function change(to: boolean) {
    setBusy(true);
    setAsking(false);
    setSaid(null);
    try {
      const { paused: is, skipped } = await setJobsPaused(to);
      setNow({ since: read, paused: is });
      if (!is && skipped.length) setSaid({ tone: "info", text: `Resumed. Missed runs that will not be made up: ${counted(skipped.length, "job")}`, missed: skipped });
      onChanged();
    } catch (err) {
      setSaid({ tone: "error", text: `The jobs could not be ${to ? "paused" : "resumed"}. ${withStep(whyNot(err))}` });
    } finally {
      setBusy(false);
    }
  }

  // One button with two names, so that the focus stays on it. A key that is still held from "Pause all" does not resume.
  // Before the jobs are read a press is kept: the question comes with them.
  const button = failed || paused === null || read?.configError ? undefined : (
    <Button busy={busy} busyLabel={paused ? "Resuming…" : "Pausing…"} onKeyDown={(e) => { if (e.repeat) e.preventDefault(); }} onClick={() => (paused ? void change(false) : setAsking(true))}>
      {paused ? "Resume all jobs" : "Pause all jobs"}
    </Button>
  );
  return { button, asking: asking && read !== null && canAsk(read, paused, failed), setAsking, busy, said, pauseAll: () => void change(true) };
}

/** Above the rows: the question before a pause, and what came of the last change. `on`: how many jobs start here by themselves. */
export function PauseQuestion({ asking, setAsking, busy, pauseAll, said, rows, on, elsewhere }: Omit<Pause, "button"> & { rows: JobsView["rows"]; on: number; elsewhere: string }) {
  return (
    <>
      <InlineConfirm
        className="dodd-jobs-pause" open={asking} onOpenChange={setAsking} busy={busy} busyLabel="Saving…"
        question={`Pause all jobs? ${counted(on, "job")} will not start until you resume them. Runs that fall due until then are not made up for.${elsewhere}`} confirmLabel="Pause all" onConfirm={pauseAll}
      />
      {said ? <InlineAlert tone={said.tone} text={said.text} /> : null}
      {said?.missed ? (
        <Disclosure label="Jobs with a missed run" detail={String(said.missed.length)}>
          <p className="dodd-jobs-missed">{said.missed.map((id) => rows.find((j) => j.id === id)?.name ?? id).join(", ")}</p>
        </Disclosure>
      ) : null}
    </>
  );
}
