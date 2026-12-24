"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { JobLogPart, JobRun } from "@/lib/jobs-data-types";
import { whyNot } from "@/components/page/away";

/** A log up to this size is read as a whole. Of a longer one only the end is. */
export const WHOLE_LOG = 8 * 1024 * 1024;
const END_OF_LOG = 1024 * 1024;

export interface RunLog {
  run?: JobRun;
  /** Undefined: not read yet. Null: there is none, and `state` says why. */
  text?: string | null;
  state?: JobLogPart["state"];
  whole: boolean;
  path: string | null;
  /** Why the last reading failed. What was read before stays. */
  failed?: string;
  /** The job has no such run, so there is nothing to try again. */
  missing?: boolean;
}

async function readPart(job: string, run: string, from: number, signal: AbortSignal): Promise<JobLogPart> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(job)}/log?run=${encodeURIComponent(run)}&from=${from}`, { signal });
  const said = (await res.json().catch(() => ({}))) as JobLogPart & { error?: string };
  if (!res.ok) throw Object.assign(new Error(said.error || `The dashboard answered with an error (${res.status}).`), { missing: res.status === 404 });
  if (!said.about) throw new Error("The dashboard's answer can't be read.");
  return said;
}

/** Without the rest of the line it begins in, unless nothing else is there: a last line can be longer than what is read. */
const wholeLines = (end: string) => end.slice(end.indexOf("\n") + 1) || end;

async function readLog(job: string, id: string, signal: AbortSignal): Promise<RunLog> {
  const first = await readPart(job, id, 0, signal);
  const { about: run, path, state, size } = first;
  // Of a run that is still going there is no log yet.
  if (run.outcome === "running" || state !== "ok") return { run, path, state, text: null, whole: false };
  if (size > WHOLE_LOG) {
    const end = await readPart(job, id, size - END_OF_LOG, signal);
    return { run, path, state: end.state, text: end.state === "ok" ? wholeLines(end.text) : null, whole: false };
  }
  const parts = [first.text];
  for (let next = first.next; next !== null;) {
    const part = await readPart(job, id, next, signal);
    if (part.state !== "ok") return { run, path, state: part.state, text: null, whole: false };
    parts.push(part.text);
    next = part.next;
  }
  return { run, path, state, text: parts.join(""), whole: true };
}

/** One run of a job with its log. It is read again when `turn` changes: the run was still going, and has ended since. */
export function useRunLog(job: string, id: string | null, turn: string): { log: RunLog | null; reading: boolean; read: () => Promise<void> } {
  const [kept, keep] = useState<(RunLog & { id: string }) | null>(null);
  const [reading, setReading] = useState(false);
  const flight = useRef<AbortController | null>(null);
  const read = useCallback(async () => {
    if (id === null) return;
    flight.current?.abort();
    const mine = (flight.current = new AbortController());
    setReading(true);
    const got = await readLog(job, id, mine.signal).catch((err: unknown): Partial<RunLog> => ({ failed: whyNot(err), missing: (err as { missing?: boolean }).missing === true }));
    if (flight.current !== mine) return;
    setReading(false);
    keep((was) => ({ whole: false, path: null, ...(got.failed !== undefined && was?.id === id ? was : {}), failed: undefined, missing: false, ...got, id }));
  }, [job, id]);
  useEffect(() => {
    void read();
    return () => { flight.current?.abort(); flight.current = null; };
  }, [read, turn]);
  return { log: kept && kept.id === id ? kept : null, reading, read };
}
