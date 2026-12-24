"use client";

import { useRef, useState } from "react";
import { FormSection, InlineAlert } from "@dodd/ui";
import { PathsField } from "@/components/tasks/create/PathsField";
import { toast } from "@/components/shell/ToastHost";
import type { TabProject } from "@/lib/pages/project-tab";
import type { ProjectSettingsForm } from "@/lib/project-settings-form";
import { saveSettings } from "@/components/tasks/settings/save-settings";
import { getTaskSettings } from "@/lib/tasks-client";

/** The folders of a project without a file of its own: they stand in the task settings. A project.yaml names its folders itself (Places.tsx). */
export function Folders({ project: { key, name }, folders, onSaved }: { project: TabProject; folders: readonly string[]; onSaved: (form: ProjectSettingsForm) => void }) {
  const [error, setError] = useState<string | null>(null);
  const last = useRef<Promise<void>>(Promise.resolve());

  /** One after the other: a press during a save waits for it. */
  function change(next: string[]) {
    // Only what was pressed: a folder that somebody added elsewhere stays.
    const added = next.filter((path) => !folders.includes(path)), gone = folders.filter((path) => !next.includes(path));
    last.current = last.current.then(() => save(added, gone));
  }
  async function save(added: string[], gone: string[]) {
    setError(null);
    try {
      const { settings } = await getTaskSettings();
      if (settings.error) throw new Error("The task settings can't be used, so nothing was saved.");
      if (!settings.projects.some((p) => p.key === key)) throw new Error(`${name} is not in the task settings any more. Reload the page.`);
      const projects = settings.projects.map((p) => {
        if (p.key !== key) return p;
        const [dir, ...dirs] = [p.dir, ...(p.dirs ?? [])].filter((path) => path !== undefined && !gone.includes(path) && !added.includes(path)).concat(added) as string[];
        const { dir: _dir, dirs: _dirs, ...rest } = p;
        return { ...rest, ...(dir ? { dir } : {}), ...(dirs.length ? { dirs } : {}) };
      });
      const { defaultProject, statuses, priorities } = settings;
      await saveSettings({ projects, ...(defaultProject ? { defaultProject } : {}), statuses, priorities }, settings.mtime, {}, settings.identityRevision);
      toast(added.length ? `The folder was added to ${name}` : `The folder was taken out of ${name}. It is still on this computer.`);
    } catch (e) {
      return setError(`The folders were not changed. ${e instanceof TypeError ? "The dashboard did not answer. Check the connection, then look whether it was saved." : (e as Error).message}`);
    }
    const read = await fetch(`/api/projects/${encodeURIComponent(key)}/settings`, { cache: "no-store" }).then((r) => (r.ok ? (r.json() as Promise<ProjectSettingsForm>) : null)).catch(() => null);
    if (read) onSaved(read);
    else setError("It was saved, but the folders can't be read again now, so this list is from before. Reload the page.");
  }
  return (
    <FormSection title="Folders" note="Each change is saved at once">
      {error ? <InlineAlert tone="error" text={error} /> : null}
      <PathsField label="Add a folder" help="The first one is where its tasks' files open; sessions in any of them belong to it" foldersOnly value={folders} onChange={change} />
    </FormSection>
  );
}
