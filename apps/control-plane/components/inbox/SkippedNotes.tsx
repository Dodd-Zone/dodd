// One warning row for brain-dump notes the dashboard could not read, shown on Tasks and Inbox.
// A note written by hand with an unquoted colon in its title is the usual cause; the rest of the
// page still draws from the notes that were readable. Server-safe: no hooks.

import { Icon } from "@/components/ui/Icon";

/** The file name of a note id ("inbox/2026-12-12-ledger.md" -> "2026-12-12-ledger.md"). */
const fileOf = (id: string) => id.replace(/^inbox\//, "");

export function SkippedNotes({ skipped }: { skipped: string[] }) {
  if (!skipped.length) return null;
  const files = skipped.map(fileOf);
  return (
    <div className="ib-skipped" role="status" data-testid="skipped-notes">
      <Icon name="warning" size={14} className="ib-skipped-icon" />
      <span>
        {files.length === 1 ? "1 note could not be read" : `${files.length} notes could not be read`}: <code>{files.join(", ")}</code>. Quote its title in the file (a title with a colon needs quotes) or move it out of content/inbox/; the other notes are shown.
      </span>
    </div>
  );
}
