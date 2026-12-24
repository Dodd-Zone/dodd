"use client";

import { useContext, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@dodd/ui";
import { RecordContext, useChange } from "@/components/page/record-context";
import { askConfirm } from "@/components/shell/AppDialog";
import { toast } from "@/components/shell/ToastHost";
import type { LessonRecord } from "@/lib/pages/lessons";
import { notDone } from "@/lib/pages/words";
import { STRONGER } from "./words";

async function post(id: string, body: Record<string, unknown>) {
  const answer = await fetch(`/api/lessons/${encodeURIComponent(id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await answer.json().catch(() => ({}))) as { error?: string; approved?: boolean };
  if (!answer.ok) throw new Error(data.error || `The dashboard answered with an error (${answer.status})`);
  return data;
}

/** Whether something can be done with a lesson here. Both presses write into its file, so they are there only where that works. */
export const canChange = ({ writable, state }: LessonRecord) => writable && state !== "waiting" && state !== "inactive";

/** Mark verified, which makes today its date, and what would make the lesson stronger, where one press can do that and no other change of it waits. */
export function LessonActions({ lesson: { id, title, proposal, waits, setOff } }: { lesson: LessonRecord }) {
  const { change, busy, error } = useChange();
  const [pressed, setPressed] = useState<"verify" | "strengthen">("verify");
  const verified = useRef<HTMLButtonElement>(null);
  const next = proposal?.auto && !waits ? proposal.next : null;
  const stronger = next === null ? undefined : STRONGER[next];

  // The buttons go when the lesson is gone, and the focus on them would be lost.
  const { gone, footer } = useContext(RecordContext) ?? {};
  useLayoutEffect(() => {
    if (gone && document.activeElement === document.body) footer?.closest(".dodd-panel")?.querySelector<HTMLElement>("[data-part='sections']")?.focus({ preventScroll: true });
  }, [gone, footer]);

  // The button goes with the proposal, and the focus on it would be lost. Somebody who went on keeps theirs.
  const strengthened = useRef(false);
  useLayoutEffect(() => {
    if (stronger || !strengthened.current) return;
    strengthened.current = false;
    if (document.activeElement === document.body) verified.current?.focus();
  }, [stronger]);

  const verify = async () => {
    if (busy) return;
    setPressed("verify");
    // The date can be today's already, and then nothing on the page says that it worked. Another lesson can be open by now.
    if (await change(() => post(id, { action: "verify" }), `“${title}” was not marked verified`, notDone)) toast(`“${title}” is verified today.`);
  };
  const strengthen = async () => {
    if (busy || !stronger || !(await askConfirm(`“${title}”: ${stronger.then(setOff.folders.length > 0)}\n\nThis changes the lesson's file.`, { title: `${stronger.label}?`, confirmLabel: stronger.label }))) return;
    setPressed("strengthen");
    strengthened.current = true;
    let approved: boolean | undefined;
    const done = await change(async () => { ({ approved } = await post(id, { action: "escalate", rung: next })); }, `“${title}” was not made stronger`, notDone);
    if (!done) strengthened.current = false;
    // A change that waits looks like one that was refused.
    else if (approved === false) toast(`The change of “${title}” is saved. It now waits for your approval.`);
  };
  // No press can help a lesson that is gone. After an outage the buttons stay: the same press is how to try again.
  if (gone) return null;
  return (
    <div className="lesson-actions">
      {error && !busy ? <p role="alert">{notDone(pressed === "verify" ? "Not marked verified" : "Not made stronger", error)}</p> : null}
      <Button ref={verified} busy={busy && pressed === "verify"} onClick={() => void verify()}>Mark verified</Button>
      {stronger ? <Button busy={busy && pressed === "strengthen"} onClick={() => void strengthen()}>{stronger.label}</Button> : null}
    </div>
  );
}
