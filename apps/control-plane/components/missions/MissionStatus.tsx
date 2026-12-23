"use client";

import { useState } from "react";
import { Select, Status, useSavedWords } from "@dodd/ui";
import { useChange } from "@/components/page/record-context";
import { askConfirm } from "@/components/shell/AppDialog";
import { moveMission } from "@/lib/api-client";
import { inOrder, statusMark, statusWord } from "@/lib/pages/mission-fields";
import type { MissionRecord } from "@/lib/pages/missions";

/** The status as it stands, with the room of the button that will be there once the mission is read. */
export const StillStatus = ({ status }: { status: string }) => <span className="dodd-status-button"><Status {...statusMark(status)} /></span>;

/** The status of a mission as a button with the list of all of them (D60). The new one shows once it is in the file; a failed change says why, beside it. */
export function MissionStatus({ mission: { slug, title, statuses }, status }: { mission: MissionRecord; status: string }) {
  const { change, busy, error } = useChange();
  const [before, setBefore] = useState(status);
  const [next, setNext] = useState(status);
  const said = useSavedWords(busy ? "saving" : error ? "failed" : "idle", `Status: ${statusWord(busy ? next : status)}`, slug);
  const move = async (to: string) => {
    const word = statusWord(to);
    if (!(await askConfirm(`“${title}” goes from ${statusWord(status)} to ${word}.\n\nThis changes the status in its README.`, { title: `Change the status to ${word}?`, confirmLabel: `Make it ${word}` }))) return;
    setBefore(status);
    setNext(to);
    await change(() => moveMission(slug, status, to), `The status of “${title}” was not changed`);
  };
  return (
    <>
      <span className="dodd-status-button">
        <span data-part="mark" aria-hidden="true"><Status {...statusMark(status)} /></span>
        <Select
          aria-label="Status" aria-busy={busy || undefined} value={status} onValueChange={(to) => void move(to)}
          // It keeps the focus while it saves, so it is not disabled.
          {...(busy ? { open: false } : {})}
          options={inOrder([...statuses, status]).map((value) => ({ value, label: statusWord(value) }))}
        />
      </span>
      <span className="sr-only" role="status">{said}</span>
      {error && !busy ? (
        <span role="alert" className="dodd-status-error">
          {status === before ? `Could not change the status: ${error}` : `The status is now “${statusWord(status)}”: it was changed elsewhere`}
        </span>
      ) : null}
    </>
  );
}
