"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Select, TextLink } from "@dodd/ui";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { toast } from "@/components/shell/ToastHost";
import { counted, inWords } from "@/lib/pages/words";
import { ApiError, type LoadedSettings } from "@/lib/tasks-client";
import { draftOf, NO_PRIORITY, NOUN, saveOf, whyLeft, type ListName } from "./draft";
import { saveSettings } from "./save-settings";

interface Props {
  list: ListName;
  settings: LoadedSettings;
  unknown: readonly { id: string; count: number }[];
  onSaved: (now: { settings: LoadedSettings; readAt: string }) => void;
}

/** Tasks with a status or a priority that is not in the list: a save could not move them, or a file was written by hand. */
export function Strays({ list, settings, unknown, onSaved }: Props) {
  return unknown.length ? (
    <ul data-part="strays">
      {unknown.map(({ id, count }) => <Stray key={id} id={id} count={count} list={list} settings={settings} onSaved={onSaved} />)}
    </ul>
  ) : null;
}

function Stray({ list, settings, id, count, onSaved }: Omit<Props, "unknown"> & { id: string; count: number }) {
  const router = useRouter();
  const first = list === "statuses" ? settings.statuses.find((s) => s.category === "open")!.id : "";
  const [chosen, setTo] = useState(first);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = [...(list === "priorities" ? [{ value: "", label: NO_PRIORITY }] : []), ...settings[list].map((entry) => ({ value: entry.id, label: entry.label }))];
  const to = options.some((o) => o.value === chosen) ? chosen : first;
  const tasks = counted(count, "task");

  /** The settings as they are stored, so nothing that is typed above goes along. */
  const move = async () => {
    setBusy(true);
    setError(null);
    try {
      const answer = await saveSettings(saveOf(settings, draftOf(settings)).settings, settings.mtime, { [list]: { [id]: to } }, settings.identityRevision);
      onSaved(answer);
      const left = answer.notMoved.filter((task) => task.moves.some((m) => m.from === id && m.kind === NOUN[list]));
      if (left.length) setError(`${left.map((task) => task.id).join(", ")} could not be moved: ${whyLeft(left[0]!.reason, "Try again in a moment.")}`);
      else toast(`${counted(answer.movedBy.find((m) => m.from === id && m.kind === NOUN[list])?.count ?? 0, "task")} moved to ${options.find((o) => o.value === to)!.label}`);
    } catch (e) {
      setError(e instanceof TypeError ? "The dashboard did not answer. Check the connection, then try again." : e instanceof ApiError && e.status === 409 ? "The settings were changed elsewhere. They are read again; then try once more." : inWords((e as Error).message));
    } finally {
      setBusy(false);
      void refreshWhenBack(router);
    }
  };
  return (
    <li>
      <span>
        {list === "statuses" ? <TextLink as={Link} href={`/tasks?status=${encodeURIComponent(id)}`} label={tasks} /> : tasks} {count === 1 ? "has" : "have"} the {NOUN[list]} <code>{id}</code>, which is not in this list
      </span>
      <span data-part="to"><Select aria-label={`Where the tasks with ${id} go`} options={options} value={to} onValueChange={setTo} disabled={busy} /></span>
      <Button busy={busy} busyLabel="Moving…" onClick={() => void move()} aria-label={`Move the tasks with ${id}`}>Move</Button>
      {error ? <span data-part="wrong" role="alert">{error}</span> : null}
    </li>
  );
}
