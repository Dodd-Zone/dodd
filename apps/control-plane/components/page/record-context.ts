"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { toast } from "@/components/shell/ToastHost";
import { inWords } from "@/lib/pages/words";
import { refreshWhenBack } from "./use-refresh";

/** What a page tells the record on it. ListPage and RecordPage provide it. `found`: the rows that the filters leave, in the order on the page.
 *  `changed`: something was changed, read the page again. */
export const ListContext = createContext<{ list?: RefObject<HTMLElement | null>; rows: readonly unknown[]; found?: readonly unknown[]; asOf?: string; changed?: () => void }>({ rows: [] });

/** The link of a row whose record opens on the page it stands on, as useRecordPanel() makes it. */
export interface RecordLink { href: string; selected: boolean; linkProps: { onClick: (e: MouseEvent) => void } }
/** A page on which tasks and missions open wherever one is named, also inside an open record: the page of a project. null: each has its usual address. */
export const RecordLinks = createContext<Record<"task" | "mission", (id: string) => RecordLink> | null>(null);

interface OpenedRecord {
  id: string;
  /** What it is called, for words about it once it is no longer on the screen. */
  title: string;
  /** Its name in the address, where it stands beside a list. */
  param?: string;
  read: () => Promise<void>;
  /** False while what stands here is from before: the record is gone, or can't be read now. Nothing may then be decided from it. */
  current: boolean;
  /** It was there while it was open and is not any more. Unlike after an outage, no second press can help. */
  gone: boolean;
  /** It lies in the trash. */
  trashed: boolean;
  /** Leaves the record: closes the panel, or goes from its own page to the list. */
  leave: () => void;
  /** The record's pinned footer, once it is there. */
  footer: HTMLElement | null;
}
/** The record that a control stands in. RecordPanel and RecordPage provide it; null on a page without one, such as settings. */
export const RecordContext = createContext<OpenedRecord | null>(null);

/**
 * One change of the record around it: `await change(() => moveMission(…))`, true when it is done. Afterwards the record, its row and the
 * counts are read again, also after a failure, because the record may have been changed elsewhere. `busy` lasts until the new state
 * is in the record. `error` says why it failed; what was typed is the caller's, and stays. A failure that comes when somebody has already
 * moved on is a toast.
 */
export function useChange() {
  return useChangeOf(useContext(RecordContext));
}

/** Why a change failed, in words. A browser's own for "no answer" are "Failed to fetch" and the like. */
export const reasonOf = (err: unknown): string => (err instanceof TypeError ? "The dashboard did not answer. Check the connection, then try again." : (err instanceof Error && inWords(err.message)) || "The change did not go through");

/** For the kit, which stands around the record. */
export function useChangeOf(record: Pick<OpenedRecord, "id" | "title" | "read"> | null) {
  const router = useRouter();
  const { changed } = useContext(ListContext);
  const [{ busy, error }, set] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const id = record?.id ?? "";
  const here = useRef<string | null>(null);
  const last = useRef(0);
  useEffect(() => {
    here.current = id;
    return () => { here.current = null; };
  }, [id]);
  /** `words`: how the toast begins, "“Payouts” was not changed"; a function where that depends on how it failed. `say`: how they stand with the reason; `notDone` also says to try again. `again`: the toast then has Retry. */
  const change = async (send: () => Promise<unknown>, words: string | (() => string) = record ? `“${record.title}” was not changed` : "The change was not saved", say = (what: string, why: string) => `${what}: ${why}`, again?: () => void): Promise<boolean> => {
    const mine = ++last.current;
    set({ busy: true, error: null });
    const failed = await send().then(() => null, reasonOf);
    if (changed) changed();
    else void refreshWhenBack(router);
    await record?.read();
    if (failed !== null && here.current !== id) toast(say(typeof words === "function" ? words() : words, failed), { tone: "error", action: again && { label: "Retry", onSelect: again } });
    if (mine === last.current) set({ busy: false, error: failed });
    return failed === null;
  };
  return { change, busy, error, forget: () => set({ busy: false, error: null }) };
}
