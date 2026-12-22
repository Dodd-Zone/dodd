"use client";

import { useState, type ReactNode } from "react";
import { Button, InlineAlert, InlineConfirm } from "@dodd/ui";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import { useLastView } from "@/components/page/use-last-view";
import { setJobsPaused } from "@/lib/api-client";
import type { JobsView } from "@/lib/pages/jobs";
import { counted } from "@/lib/pages/words";

interface Pause {
  /** For the toolbar: Pause all jobs, which asks first, or Resume all jobs. None where it can't be read which of them it is; an alert says so. */
  button: ReactNode;
  asking: boolean;
  setAsking: (asking: boolean) => void;
  busy: boolean;
  pauseAll: () => void;
  said: { tone: "info" | "error"; text: string } | null;
}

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

  async function change(to: boolean) {
    setBusy(true);
    setAsking(false);
    setSaid(null);
    try {
      const { paused: is, skipped } = await setJobsPaused(to);
      setNow({ since: read, paused: is });
      if (!is && skipped.length) setSaid({ tone: "info", text: `Resumed. Skipped while paused, and not run: ${skipped.join(", ")}.` });
      onChanged();
    } catch (err) {
      const why = err instanceof TypeError ? "The dashboard did not answer. Check the connection, then try again." : (err as Error).message;
      setSaid({ tone: "error", text: `The jobs could not be ${to ? "paused" : "resumed"}. ${why}` });
    } finally {
      setBusy(false);
    }
  }

  // Before the jobs are read a press is kept: the question comes with them.
  const button = failed || paused === null ? undefined : paused
    ? <Button key="resume" busy={busy} busyLabel="Resuming…" onClick={() => void change(false)}>Resume all jobs</Button>
    : <Button key="pause" onClick={() => setAsking(true)}>Pause all jobs</Button>;
  return { button, asking: asking && paused === false, setAsking, busy, said, pauseAll: () => void change(true) };
}

/** Above the rows: the question before a pause, and what a change could not do. */
export function PauseQuestion({ asking, setAsking, busy, pauseAll, said, jobs }: Omit<Pause, "button"> & { jobs: number }) {
  return (
    <>
      <InlineConfirm
        className="dodd-jobs-pause" open={asking} onOpenChange={setAsking} busy={busy} busyLabel="Saving…"
        question={`Pause all jobs? ${counted(jobs, "job")} will not start until you resume them.`} confirmLabel="Pause all" onConfirm={pauseAll}
      />
      {said ? <InlineAlert {...said} /> : null}
    </>
  );
}
