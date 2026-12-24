"use client";

// Asks the name index (GET /api/names) while somebody types. The last answer stays until the next one is there, so the
// list does not flicker; `pending` says that it is not the answer to what stands in the field now. An answer that comes
// after a newer question is dropped.

import { useEffect, useState } from "react";
import { notAnswering } from "@/components/page/away";
import { cleanQuery, type NameKind, type NameSearch, type NameUnread } from "@/lib/names";

/** How long the typing rests before a question goes out. */
const REST_MS = 60;

interface Answer { url: string; groups: NameSearch["groups"]; unread: NameUnread[]; error: string | null }
const NONE: Pick<Answer, "groups" | "unread" | "error"> = { groups: [], unread: [], error: null };

export function useNameSearch(words: string, kind?: NameKind) {
  const q = cleanQuery(words);
  const url = q ? `/api/names?${new URLSearchParams(kind ? { q, kind, limit: "20" } : { q })}` : null;
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!url) {
      setAnswer(null);
      return;
    }
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      let next: Answer;
      try {
        const res = await fetch(url, { signal: stop.signal, cache: "no-store" });
        const body = (await res.json().catch(() => null)) as (NameSearch & { error?: string }) | null;
        next = res.ok && body ? { url, groups: body.groups, unread: body.unread, error: null } : { url, ...NONE, error: body?.error ?? `The dashboard answered ${res.status}.` };
      } catch {
        next = { url, ...NONE, error: notAnswering(false) };
      }
      if (!stop.signal.aborted) setAnswer(next);
    }, REST_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [url, tries]);
  const shown = url && answer ? answer : NONE;
  return {
    groups: shown.groups,
    unread: shown.unread,
    error: url === answer?.url ? shown.error : null,
    pending: Boolean(url) && answer?.url !== url,
    retry: () => {
      setAnswer(null);
      setTries((n) => n + 1);
    },
  };
}
