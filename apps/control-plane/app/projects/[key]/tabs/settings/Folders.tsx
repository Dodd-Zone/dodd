"use client";

import { useRef, useState } from "react";
import { FormSection, InlineAlert } from "@dodd/ui";
import { PathsField } from "@/components/tasks/create/PathsField";
import { toast } from "@/components/shell/ToastHost";
import type { TabProject } from "@/lib/pages/project-tab";
import type { ProjectSettingsForm } from "@/lib/project-settings-form";
import { getTaskSettings, saveTaskSettings } from "@/lib/tasks-client";

/** The folders of a project without a file of its own: they stand in the task settings. A project.yaml names its folders itself (Places.tsx). */
export function Folders({ project: { key, name }, folders, onSaved }: { project: TabProject; folders: readonly string[]; onSaved: (form: ProjectSettingsForm) => void }) {
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);

  async function change(next: string[]) {
    if (sending.current) return;
    sending.current = true;
    setError(null);
    // Only what was pressed: a folder that somebody added elsewhere stays.
    const added = next.filter((path) => !folders.includes(path)), gone = folders.filter((path) => !next.includes(path));
    try {
      const { settings } = await getTaskSettings();
      if (settings.error) throw new Error("The task settings can't be used, so nothing was saved.");
      const projects = settings.projects.map((p) => {
        if (p.key !== key) return p;
        const [dir, ...dirs] = [p.dir, ...(p.dirs ?? [])].filter((path) => path !== undefined && !gone.includes(path) && !added.includes(path)).concat(added) as string[];
        const { dir: _dir, dirs: _dirs, ...rest } = p;
        return { ...rest, ...(dir ? { dir } : {}), ...(dirs.length ? { dirs } : {}) };
      });
      const { defaultProject, statuses, priorities } = settings;
      await saveTaskSettings({ projects, ...(defaultProject ? { defaultProject } : {}), statuses, priorities }, settings.mtime, {}, settings.identityRevision);
      toast(added.length ? `The folder was added to ${name}` : `The folder was taken out of ${name}. It is still on this computer.`);
      const read = await fetch(`/api/projects/${encodeURIComponent(key)}/settings`, { cache: "no-store" });
      if (read.ok) onSaved((await read.json()) as ProjectSettingsForm);
    } catch (e) {
      setError(e instanceof TypeError ? "The dashboard did not answer. Check the connection, then look whether it was saved." : (e as Error).message);
    } finally {
      sending.current = false;
    }
  }
  return (
    <FormSection title="Folders" note="Each change is saved at once">
      {error ? <InlineAlert tone="error" text={`The folders were not changed. ${error}`} /> : null}
      <PathsField label="Add a folder" help="The first one is where its tasks' files open; sessions in any of them belong to it" foldersOnly value={folders} onChange={(next) => void change(next)} />
    </FormSection>
  );
}
