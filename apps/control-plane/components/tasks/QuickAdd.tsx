"use client";

// One line to add a task, with inline shortcuts shown as chips while you type:
//   #label  @project  !p1  due:fri  on:mon  ai
// Enter creates it (written to disk before the reply) and opens it for detail. Until then the line is kept.

import { useMemo, useState } from "react";
import { ApiError, createTask, dueLabel, parseQuickAdd, type Task } from "@/lib/tasks-client";
import { useWorkspaceToday } from "@/components/shell/WorkspaceClock";
import { Icon } from "@/components/ui/Icon";
import { Combobox } from "@/components/primitives/Combobox";
import { afterSending, useTyped } from "@/lib/typed-text";

export function QuickAdd({
  projects,
  labels,
  onCreated,
}: {
  projects: { value: string; group: string; name: string }[];
  labels: string[];
  onCreated: (t: Task) => void;
}) {
  const [line, setLine] = useTyped("new-task", "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The workspace's day, not the browser's: "due:today" in a browser a day ahead is still the workspace's today.
  const today = useWorkspaceToday();
  const parsed = useMemo(() => parseQuickAdd(line, today), [line, today]);
  const badDates = parsed.badDates?.length ? `${parsed.badDates.join("; ")}. Fix it before adding.` : null;
  const knownProject = !parsed.project || projects.some((p) => p.value.toLowerCase() === parsed.project!.toLowerCase() || p.name.toLowerCase() === parsed.project!.toLowerCase());
  const hints = useMemo(
    () => [...projects.map((p) => ({ value: `@${p.value}`, hint: p.group === "project" ? p.name : "not in the settings" })), ...labels.map((l) => ({ value: `#${l}` }))],
    [projects, labels],
  );

  async function submit() {
    if (!parsed.title.trim() || busy) return;
    if (badDates) return setError(badDates);
    setBusy(true);
    setError(null);
    try {
      const t = await createTask({
        title: parsed.title,
        ...(parsed.owner ? { owner: parsed.owner } : {}),
        ...(parsed.project ? { project: parsed.project } : {}),
        ...(parsed.labels ? { labels: parsed.labels } : {}),
        ...(parsed.priority ? { priority: parsed.priority } : {}),
        ...(parsed.due ? { due: parsed.due } : {}),
        ...(parsed.scheduled ? { scheduled: parsed.scheduled } : {}),
      });
      setLine(afterSending(line, ""));
      onCreated(t);
    } catch (e) {
      setError(e instanceof ApiError && e.issues.length ? e.issues.map((i) => `${i.field}: ${i.message}`).join("; ") : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Frame 0152: the line and its committing button, then a token per shortcut it understood (and the one it did not).
  return (
    <div className="tk-quick">
      <div className="tk-quick-row">
        <label className="tk-quick-field">
          <Icon name="plus" />
          <Combobox
            className="tk-quick-input"
            value={line}
            onChange={setLine}
            options={hints}
            queryOf={(v) => /(^|\s)([@#][^\s]*)$/.exec(v)?.[2] ?? null}
            apply={(v, s) => v.replace(/([@#][^\s]*)$/, s.value + " ")}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submit();
              if (e.key === "Escape") (e.target as HTMLInputElement).blur();
            }}
            placeholder="Add a task…  #label @project due:fri"
            aria-label="Add a task. Shortcuts: #label, @project, !p1 to !p3, due:date, on:date, ai"
            disabled={busy}
          />
        </label>
        <button type="button" className="c-btn c-btn--primary tk-quick-add" disabled={busy || !parsed.title.trim()} onClick={() => void submit()}>
          {busy ? "Adding" : "Add task"}
        </button>
      </div>
      {line.trim() ? (
        <div className="tk-quick-preview" aria-live="polite">
          {parsed.title ? null : <span className="tk-token" data-tone="warn">needs a title</span>}
          {parsed.project ? (
            <span className="tk-token" title={knownProject ? "project" : "new project name"}>
              project {projects.find((p) => p.value.toLowerCase() === parsed.project!.toLowerCase())?.name ?? parsed.project}
              {knownProject ? "" : " (new)"}
            </span>
          ) : null}
          {parsed.labels?.map((l) => (
            <span key={l} className="tk-token">label {l}</span>
          ))}
          {parsed.priority ? <span className="tk-token">priority {parsed.priority.toUpperCase()}</span> : null}
          {parsed.due ? <span className="tk-token">due {dueLabel(parsed.due, today)}</span> : null}
          {parsed.scheduled ? <span className="tk-token">on {dueLabel(parsed.scheduled, today)}</span> : null}
          {parsed.owner === "ai" ? <span className="tk-token">owner AI</span> : null}
          {badDates ? <span className="tk-token" data-tone="warn"><Icon name="warning" size={12} />{badDates}</span> : null}
          {parsed.unparsed.length ? <span className="tk-token" data-tone="warn"><Icon name="warning" size={12} />not understood: {parsed.unparsed.join(" ")}</span> : null}
          <span className="tk-quick-hint">Enter to add</span>
        </div>
      ) : null}
      {error ? <div className="tk-error" role="alert"><Icon name="error" size={14} />{error}</div> : null}
    </div>
  );
}
