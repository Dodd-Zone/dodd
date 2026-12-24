"use client";

// The last release check, then every attempt to update, newest first. What the files of the last run hold besides, such as its log, is
// folded under it. The page sends the newest ones; the older ones come from GET /api/install/history, up to its limit.

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Disclosure, InlineAlert, Row, RowList, ShowMore, TextLink, Time } from "@dodd/ui";
import type { RowClock } from "@/components/page/ListPage";
import type { VersionsPage } from "@/lib/pages/versions";
import type { UpdateHistory as Answer, UpdateHistoryRow } from "@/lib/update-history";
import { attemptInWords, type HistoryLine } from "@/lib/version-history";
import { Facts } from "./Details";

const STEP = 20;
/** As many as the route gives. */
const MOST = 100;

export function UpdateHistory({ history: { check, rows, total, details }, names, clock }: { history: NonNullable<VersionsPage["install"]>["history"]; names: Record<string, string>; clock: RowClock }) {
  const [older, setOlder] = useState<UpdateHistoryRow[]>([]);
  const [asking, setAsking] = useState<"idle" | "loading" | "failed">("idle");
  // The page may have been read again since: its own rows are the newer ones.
  const all = [...(rows ?? []), ...older.filter((o) => !rows?.some((r) => r.id === o.id))];
  const left = Math.min(total, MOST) - all.length;

  const more = async () => {
    setAsking("loading");
    try {
      const r = await fetch(`/api/install/history?limit=${Math.min(all.length + STEP, MOST)}`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      setOlder(((await r.json()) as Answer).rows);
      setAsking("idle");
    } catch {
      setAsking("failed");
    }
  };

  // The button goes with the last press, and the focus with it to what stands there instead.
  const rest = useRef<HTMLParagraphElement>(null);
  const over = left <= 0 && total > MOST;
  const pressed = older.length > 0;
  useEffect(() => {
    if (over && pressed && document.activeElement === document.body) rest.current?.focus({ preventScroll: true });
  }, [over, pressed]);

  const line = (key: string, { title, note, at, state }: HistoryLine, action?: React.ReactNode) => (
    <Row key={key} title={title} note={note} meta={[at ? <Time key="at" value={at} {...clock} format="ago" exact="row" /> : null]} status={state ?? undefined} actions={action} />
  );
  const fold = (key: string, label: string, fields = details[key]) => (fields?.length ? <li key={`${key}, details`} className="dodd-version-more"><Disclosure label={label}><Facts rows={fields} clock={clock} /></Disclosure></li> : null);

  return (
    <>
      <RowList label="Updates, newest first" layout={{ cells: [{ width: 72, end: true }], status: 176 }}>
        {line("check", check, <TextLink as={Link} href="/system?job=release-check" kind="more" label="View job" />)}
        {fold("check", "What the check found", check.fields)}
        {all.flatMap((r) => [line(r.id, attemptInWords(r, names)), fold(r.id, `Details of the last attempt from the ${r.by}`)])}
      </RowList>
      {!rows ? <p>Which updates ran here is not known.</p> : total ? null : <p>No update has run here yet.</p>}
      {asking === "failed" ? <InlineAlert tone="error" text="Older updates can't be read now." onRetry={() => void more()} /> : null}
      {over ? <p ref={rest} tabIndex={-1} className="dodd-focus">{total - all.length} older {total - all.length === 1 ? "one is" : "ones are"} in the state folder, under updates/history and upgrades.</p>
        : total > STEP ? <ShowMore state={asking === "loading" ? "loading" : left > 0 ? "idle" : "end"} count={Math.min(STEP, left)} onMore={() => void more()} /> : null}
    </>
  );
}
