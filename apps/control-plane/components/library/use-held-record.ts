"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { askConfirm } from "@/components/shell/AppDialog";
import { keepNoteDraft, noteDraft } from "@/lib/note-draft";

/** Whether the editor of the note `id` may close: at once when nothing is typed in it, else the owner is asked, and "yes" throws the text away. */
export async function mayDiscard(id: string): Promise<boolean> {
  const draft = noteDraft(id);
  if (!draft) return true;
  const yes = await askConfirm(`"${draft.doc.title}" has text that is not saved. It can't be brought back.`, { title: "Discard what you typed?", confirmLabel: "Discard", cancelLabel: "Keep editing" });
  if (yes) keepNoteDraft(id, null);
  return yes;
}

const inAddress = (param: string) => new URL(window.location.href).searchParams.get(param);

/** The address of this page with another open record. */
export function recordHref(param: string, id: string): string {
  const u = new URL(window.location.href);
  u.searchParams.set(param, id);
  return `${u.pathname}${u.search}`;
}

/**
 * The record that is on the screen. It is the one of the address (`id`), but text that is typed and not saved holds it there: the owner is
 * asked first, however the address came to name another one (a row, a key, Back, closing). With "Keep editing" the address names it again.
 */
export function useHeldRecord(param: string, id: string | null): string | null {
  const [held, setHeld] = useState(id);
  const asking = useRef(false);
  const holds = id !== held && held !== null && noteDraft(held) !== null;
  // While it is drawn, not after: the panel and the rows change together, and focus stays on the row the keys moved to.
  if (id !== held && !holds) setHeld(id);
  useLayoutEffect(() => {
    if (!holds || asking.current) return;
    asking.current = true;
    void mayDiscard(held!).then((yes) => {
      asking.current = false;
      const now = inAddress(param);
      if (yes) setHeld(now);
      else if (now !== held) window.history[now ? "replaceState" : "pushState"](null, "", recordHref(param, held!));
    });
  }, [param, id, held, holds]);
  return holds ? held : id;
}
