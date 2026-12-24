"use client";

// "Check for releases": it runs the release-check job through the same call as Run now on System > Jobs, and follows the job, so a run
// that was started anywhere (Jobs, the schedule, another tab) shows here too. When a run ends the page is read again, and the versions,
// the alerts and "Waiting for a release" change without a reload. When to ask and when to read again: lib/release-check-refresh.ts.

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";
import { StagingConfirmNeeded, triggerJobRun } from "@/lib/api-client";
import { pollIntervalMs, shouldRefreshForRun } from "@/lib/release-check-refresh";

const JOB = "release-check";

export interface CheckRun {
  id: number;
  status: string;
  startedAt: string;
  endedAt: string | null;
  error: string | null;
  trigger?: string;
  logPath?: string | null;
}

/** The runs that this browser tab has read the page again for. Outside the hook, so that it survives leaving the page and coming back. */
const seen = new Set<number>();

/** `checkedAt`: the check that the page shows; undefined while the page is not read yet. */
export function useReleaseCheck(checkedAt: string | null | undefined) {
  const router = useRouter();
  const [run, setRun] = useState<CheckRun | null>(null);
  const [timeout, setTimeoutMin] = useState(3);
  const [posting, setPosting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const wasRunning = useRef(false);
  const shown = useRef(checkedAt);
  useEffect(() => { shown.current = checkedAt; });
  /** For a status line: a check has ended well. One that failed has its alert. */
  const [done, setDone] = useState("");
  const newest = useRef(0);
  /** Whose end is still to be said: a run that was seen running, and after a press here any run but the newest one of before. */
  const following = useRef<number | null>(null);
  const after = useRef<number | null>(null);

  /** A run that is older than its time limit never finished: the dashboard stopped during it. */
  const runs = (r: CheckRun | null, minutes: number) => r?.status === "running" && Date.now() - Date.parse(r.startedAt) < (minutes + 2) * 60_000;

  const ask = useCallback(async () => {
    try {
      const answer = await fetch(`/api/jobs/${JOB}`, { cache: "no-store" });
      if (!answer.ok) return false;
      const { config, recent } = (await answer.json()) as { config?: { timeoutMin?: number }; recent?: CheckRun[] };
      const r = recent?.[0] ?? null;
      const minutes = Number(config?.timeoutMin) || 3;
      setRun(r);
      setTimeoutMin(minutes);
      const now = runs(r, minutes);
      if (!now && r && shown.current !== undefined && !seen.has(r.id) && (wasRunning.current || shouldRefreshForRun(shown.current, r, seen))) {
        seen.add(r.id);
        void refreshWhenBack(router);
      }
      wasRunning.current = now;
      if (r) {
        newest.current = r.id;
        if (now) {
          following.current = r.id;
          setDone("");
        } else if (r.id === following.current || (after.current !== null && r.id !== after.current)) {
          following.current = after.current = null;
          setDone(r.status === "success" ? "Releases checked" : "");
        }
      }
      return now;
    } catch {
      return false;
    }
  }, [router]);

  useEffect(() => {
    void ask();
    fetch("/api/jobs/pause", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((p: { paused?: boolean } | null) => setPaused(Boolean(p?.paused))).catch(() => {});
  }, [ask]);

  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const look = () => {
      const now = document.visibilityState === "visible";
      setVisible(now);
      if (now) void ask();
    };
    setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [ask]);
  const running = runs(run, timeout);
  const every = pollIntervalMs({ running, posting, visible });
  useEffect(() => {
    if (every === null) return;
    const clock = setInterval(() => void ask(), every);
    return () => clearInterval(clock);
  }, [every, ask]);

  const start = async () => {
    if (posting || running) return;
    setNote(null);
    // Started elsewhere since the last look: then it is only followed.
    if (await ask()) return;
    const before = newest.current;
    setDone("");
    setPosting(true);
    let started = false;
    try {
      let answer;
      try {
        answer = await triggerJobRun(JOB);
      } catch (err) {
        if (!(err instanceof StagingConfirmNeeded)) throw err;
        setPosting(false); // nothing runs while the question is open
        const ok = await askConfirm(`${err.message}\n\nThe release check only reads the release tags and the release branch of each repository into the staging copy. Run it?`, { title: "Run on the staging copy?", confirmLabel: "Run it" });
        if (!ok) return;
        setPosting(true);
        answer = await triggerJobRun(JOB, { confirmStaging: true });
      }
      started = true;
      if (answer.ran) after.current = before;
      else setNote("The release check did not start, because another job is running and jobs run one at a time. Try again in a minute.");
    } catch (err) {
      await showNotice((err as Error).message, { title: "Could not run the release check" });
    } finally {
      setPosting(false);
      if (started) {
        wasRunning.current = true;
        await ask();
      }
    }
  };

  return { run, running: running || posting, stuck: run?.status === "running" && !running, start, note, done, paused };
}
