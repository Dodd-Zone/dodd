"use client";

import { useRef, useState } from "react";
import { FormSection, InlineAlert } from "@dodd/ui";
import { PathsField } from "@/components/tasks/create/PathsField";
import { notKnown } from "@/components/page/away";
import { toast } from "@/components/shell/ToastHost";
import type { TabProject } from "@/lib/pages/project-tab";
import type { ProjectSettingsForm } from "@/lib/project-settings-form";
import { saveSettings } from "@/components/tasks/settings/save-settings";
import { getTaskSettings } from "@/lib/tasks-client";

/** The folders of a project without a file of its own: they stand in the task settings. A project.yaml names its folders itself (Places.tsx). */
export function Folders({ project: { key, name }, folders, onSaved }: { project: TabProject; folders: readonly string[]; onSaved: (form: ProjectSettingsForm) => void }) {
  /** What went wrong, and the change that was not made: its path would have to be typed again. */
  const [failed, setFailed] = useState<{ text: string; retry?: () => void } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const last = useRef<Promise<void>>(Promise.resolve());

  /** One after the other: a press during a save waits for it. */
  const queue = (added: string[], gone: string[]) => { last.current = last.current.then(() => save(added, gone)); };
  // Only what was pressed: a folder that somebody added elsewhere stays.
  const change = (next: string[]) => queue(next.filter((path) => !folders.includes(path)), folders.filter((path) => !next.includes(path)));
  async function save(added: string[], gone: string[], again = false) {
    if (again) setRetrying(true);
    else setFailed(null);
    try {
      const { settings } = await getTaskSettings();
      if (settings.error) throw new Error("The task settings can't be used, so nothing was saved.");
      const own = settings.projects.find((p) => p.key === key);
      if (!own) throw new Error(`${name} is not in the task settings any more. Reload the page.`);
      const stored = [own.dir, ...(own.dirs ?? [])];
      const there = added.length > 0 && added.every((path) => stored.includes(path));
      const projects = settings.projects.map((p) => {
        if (p.key !== key) return p;
        const [dir, ...dirs] = [p.dir, ...(p.dirs ?? [])].filter((path) => path !== undefined && !gone.includes(path) && !added.includes(path)).concat(added) as string[];
        const { dir: _dir, dirs: _dirs, ...rest } = p;
        return { ...rest, ...(dir ? { dir } : {}), ...(dirs.length ? { dirs } : {}) };
      });
      const { defaultProject, statuses, priorities } = settings;
      if (!there) await saveSettings({ projects, ...(defaultProject ? { defaultProject } : {}), statuses, priorities }, settings.mtime, {}, settings.identityRevision);
      toast(there ? `The folder already belongs to ${name}` : added.length ? `The folder was added to ${name}` : `The folder was taken out of ${name}. It is still on this computer.`);
    } catch (e) {
      const lost = e instanceof TypeError;
      const what = lost ? notKnown("It isn't known whether the folders were changed.", "Then look at them again before you retry.") : `The folders were not changed. ${(e as Error).message}`;
      return setFailed({
        text: `${what} ${lost ? (added.length ? "To add" : "To take out") : added.length ? "Not added" : "Not taken out"}: ${[...added, ...gone].join(", ")}`,
        retry: () => { last.current = last.current.then(() => save(added, gone, true)); },
      });
    } finally {
      setRetrying(false);
    }
    setFailed(null);
    const read = await fetch(`/api/projects/${encodeURIComponent(key)}/settings`, { cache: "no-store" }).then((r) => (r.ok ? (r.json() as Promise<ProjectSettingsForm>) : null)).catch(() => null);
    if (read) onSaved(read);
    else setFailed({ text: "It was saved, but the folders can't be read again now, so this list is from before. Reload the page." });
  }
  return (
    <FormSection title="Folders" note="Each change is saved at once">
      {failed ? <InlineAlert tone="error" text={failed.text} onRetry={failed.retry} retrying={retrying} /> : null}
      <PathsField label="Add a folder" help="The first one is where its tasks' files open; sessions in any of them belong to it" foldersOnly value={folders}
        onAgain={(path) => queue([path], []) /* the list may be older than what is stored */} onChange={change} />
    </FormSection>
  );
}
