"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useState, type RefObject } from "react";

/** What a list tells the record beside it. ListPage provides it. */
export const ListContext = createContext<{ list?: RefObject<HTMLElement | null>; rows: readonly unknown[]; asOf?: string }>({ rows: [] });

interface OpenedRecord {
  id: string;
  /** Its name in the address, where it stands beside a list. */
  param?: string;
  read: () => Promise<void>;
  /** The record's pinned footer, once it is there. */
  footer: HTMLElement | null;
}
/** The record that a control stands in. RecordPanel and RecordPage provide it; null on a page without one, such as settings. */
export const RecordContext = createContext<OpenedRecord | null>(null);

/**
 * One change of the record around it: `await change(() => moveMission(…))`, true when it is done. Afterwards the record, its row and the
 * counts are read again, also after a failure, because the record may have been changed elsewhere. `busy` lasts until the new state
 * is in the record. `error` says why it failed; what was typed is the caller's, and stays.
 */
export function useChange() {
  return useChangeOf(useContext(RecordContext)?.read);
}

/** For the kit, which stands around the record. */
export function useChangeOf(read?: () => Promise<void>) {
  const router = useRouter();
  const [{ busy, error }, set] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const change = async (send: () => Promise<unknown>): Promise<boolean> => {
    set({ busy: true, error: null });
    const failed = await send().then(() => null, (err: unknown) => (err instanceof Error && err.message) || "The change did not go through");
    router.refresh();
    await read?.();
    set({ busy: false, error: failed });
    return failed === null;
  };
  return { change, busy, error, forget: () => set({ busy: false, error: null }) };
}
