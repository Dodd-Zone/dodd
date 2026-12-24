"use client";

import { useEffect, useState } from "react";
import type { TextHits } from "@/lib/pages/library-fields";
import { answeredWith } from "@/lib/pages/words";

const TYPING_MS = 180;

/**
 * The documents that hold what is searched for in their text. The browser has only their titles, so the server looks. The answer before stays
 * until the next one is there (`searching`). It looks again when `read`, the page's data, is read again. `failed`: why the text could not be searched.
 */
export function useTextHits(typed: string, read: unknown): { hits?: TextHits; failed?: string; searching: boolean; retry: () => void } {
  const term = typed.trim();
  const [answer, setAnswer] = useState<{ term?: string; hits?: TextHits; failed?: string }>({});
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!term) return setAnswer({});
    const stop = new AbortController();
    const soon = setTimeout(async () => {
      try {
        const r = await fetch(`/api/search?only=ids&q=${encodeURIComponent(term)}`, { signal: stop.signal });
        if (!r.ok) throw new Error(answeredWith(r.status));
        const { ids } = (await r.json()) as { ids: string[] };
        setAnswer({ term, hits: { term, ids: new Set(ids) } });
      } catch (e) {
        if (!stop.signal.aborted) setAnswer((before) => ({ ...before, term, failed: e instanceof TypeError ? "The dashboard did not answer." : (e as Error).message }));
      }
    }, TYPING_MS);
    return () => {
      clearTimeout(soon);
      stop.abort();
    };
  }, [term, read, tries]);
  const retry = () => {
    setAnswer((before) => ({ ...before, term: undefined }));
    setTries((n) => n + 1);
  };
  return { hits: answer.hits, failed: answer.failed, searching: Boolean(term) && answer.term !== term, retry };
}
