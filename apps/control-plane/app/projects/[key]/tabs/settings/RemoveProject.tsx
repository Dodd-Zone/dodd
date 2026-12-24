"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, FormSection, InlineAlert, InlineConfirm, Select } from "@dodd/ui";
import type { LoadedSettings } from "@dodd/tasks";
import { notKnown, whyNot } from "@/components/page/away";
import { forgetDraft } from "@/components/page/use-draft";
import { toast } from "@/components/shell/ToastHost";
import { saveSettings } from "@/components/tasks/settings/save-settings";
import type { TabProject } from "@/lib/pages/project-tab";
import { counted } from "@/lib/pages/words";
import { typedFor } from "./form";
import type { Removal } from ".";

const NOWHERE = { value: "", label: "No project" };

/** Takes a project without a file of its own out of the task settings. Its tasks go where the owner says. */
export function RemoveProject({ project: { key, name }, removal: { tasks, labels, others, standard, unread }, aliases }: { project: TabProject; removal: Removal; aliases: readonly string[] }) {
  const router = useRouter();
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const goal = others.find((p) => p.key === to);
  const them = tasks === 1 ? "Its task goes" : `Its ${tasks} tasks go`;

  /** The settings are written first and the tasks after that, so a failure can leave the project removed. */
  const gone = () => fetch("/api/tasks/settings", { cache: "no-store" }).then(async (res) => {
    const { settings } = (await res.json()) as { settings: LoadedSettings };
    return res.ok && !settings.error && !settings.projects.some((p) => p.key === key);
  }).catch(() => false);

  /** What was typed for it and not saved goes too, so that a new project with this key doesn't show it. */
  const left = () => {
    forgetDraft(typedFor(key));
    router.push("/projects");
  };

  async function remove() {
    setBusy(true);
    setError(null);
    let sent = false;
    try {
      const res = await fetch("/api/tasks/settings", { cache: "no-store" });
      const { settings } = (await res.json()) as { settings: LoadedSettings };
      if (!res.ok || settings.error) throw new Error("The task settings can't be read.");
      const { projects, defaultProject, statuses, priorities } = settings;
      const rest = { projects: projects.filter((p) => p.key !== key), defaultProject: defaultProject === key ? undefined : defaultProject, statuses, priorities };
      // "" clears the label, also when this save finishes one that was cut short.
      const names = Object.fromEntries([key, name, ...aliases, ...labels].map((label) => [label, goal?.key ?? ""]));
      sent = true;
      const { moved, notMoved } = await saveSettings(rest, settings.mtime, { projects: names }, settings.identityRevision);
      // A save goes through also when a task could not be moved: the answer names it.
      if (notMoved.some((task) => task.moves.some((move) => move.kind === "project"))) toast(`${name} was removed, but not all of its tasks were moved. They still name it.`, { tone: "error" });
      else toast(`${name} was removed${moved ? `, ${counted(moved, "task")} moved to ${goal?.name ?? "no project"}` : ""}`);
      left();
    } catch (err) {
      if (await gone()) {
        toast(`${name} was removed.${tasks && goal ? ` It is not known whether ${tasks === 1 ? "its task" : `all of its ${tasks} tasks`} moved to ${goal.name}: look in Tasks for what is still under ${name} or ${key}.` : ""}`, tasks && goal ? { tone: "error" } : undefined);
        return left();
      }
      setError(sent && err instanceof TypeError ? notKnown("It isn't known whether the project was removed.", "Then look in Projects.") : `The project was not removed. ${whyNot(err)}`);
      setBusy(false);
    }
  }
  return (
    <FormSection title="Remove project" note="It goes out of the task settings. Its missions and roadmaps keep its key.">
      {error ? <InlineAlert tone="error" text={error} /> : null}
      {tasks ? <Field label={`${them} to`}><Select options={[NOWHERE, ...others.map((p) => ({ value: p.key, label: p.name, recordKey: p.key }))]} value={to} onValueChange={setTo} disabled={busy} /></Field> : null}
      <InlineConfirm
        question={`Remove ${name}?${tasks ? ` ${them} to ${goal?.name ?? "no project"}.` : ""}${standard ? " New tasks then have no default project." : ""}`} confirmLabel="Remove" tone="destructive" record={to}
        busy={busy} busyLabel="Removing…" onConfirm={() => void remove()} trigger={<Button variant="secondary" disabledReason={unread ? `Not possible now. ${unread}` : undefined}>Remove project</Button>}
      />
    </FormSection>
  );
}
