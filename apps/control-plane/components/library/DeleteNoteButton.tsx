"use client";

// Delete a brain-dump note, after a confirmation: it moves to
// content/.trash/inbox/ (DELETE /api/inbox/note), restorable from Tasks,
// Settings, Trash. The Library then closes the note if it was open and
// re-reads the list.

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";
import { deleteInboxNote } from "@/lib/tasks-client";
import { Icon } from "@/components/ui/Icon";

export function DeleteNoteButton({ id, title, className = "s-btn", onDeleted }: { id: string; title: string; className?: string; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <button
      type="button"
      className={className}
      data-variant="ghost"
      disabled={busy}
      aria-label={`Delete note ${title}`}
      title="Delete (moves it to the trash)"
      onClick={async () => {
        const ok = await askConfirm(`"${title}" moves to the trash (content/.trash/inbox/). You can restore it from Tasks, Settings, Trash.`, {
          title: "Delete this note?",
          confirmLabel: "Delete",
        });
        if (!ok) return;
        setBusy(true);
        try {
          await deleteInboxNote(id);
          if (params.get("item") === id) {
            const next = new URLSearchParams(params.toString());
            next.delete("item");
            router.replace(next.toString() ? `${pathname}?${next}` : pathname, { scroll: false });
          }
          onDeleted();
        } catch (e) {
          await showNotice((e as Error).message, { title: "Could not delete the note" });
        } finally {
          setBusy(false);
        }
      }}
    >
      <Icon name="trash" size={14} />
    </button>
  );
}
