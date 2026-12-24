"use client";

import { useState } from "react";
import { Button, CopyButton, FormSection, InlineAlert } from "@dodd/ui";
import { Icon } from "@dodd/ui/icons/react";
import { PathsField } from "@/components/tasks/create/PathsField";
import { notKnown } from "@/components/page/away";
import { toast } from "@/components/shell/ToastHost";
import type { TabProject } from "@/lib/pages/project-tab";
import type { ProjectRepository, ProjectSettingsForm } from "@/lib/project-settings-form";

/** The end of a path: the page names no folder of this PC in full, Copy path does. */
const tail = (path: string) => path.split(/[\\/]+/).filter(Boolean).slice(-2).join("/");

function trouble({ name, path, missing }: ProjectRepository, unread: ProjectSettingsForm["unread"]): string | null {
  if (!path) return missing ? "no folder set" : "folder not known";
  if (missing) return "folder missing";
  return unread.some((u) => u.source === `repository ${name}`) ? "folder can't be read" : null;
}

/** Where a project with a file of its own is on this PC. The file names its repositories; their folders here are this computer's own
 *  (.dodd/machine.yaml), set and taken out on this page. */
export function Places({ project: { key }, form, onSaved }: { project: TabProject; form: ProjectSettingsForm; onSaved: (form: ProjectSettingsForm) => void }) {
  const { folder, repositories, unread, local } = form;
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);

  /** One change at a time: each is bound to the file as this page read it. */
  async function save(repo: string | null, change: { add: string } | { remove: string }) {
    if (busy || !local) return;
    setBusy(true);
    setFailed("");
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(key)}/settings`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: local.revision, repo, ...change }),
      });
      const answer = (await res.json().catch(() => ({}))) as ProjectSettingsForm & { error?: string; reason?: string };
      if (res.ok) {
        onSaved(answer);
        toast("add" in change ? "The folder was saved on this computer" : "The folder was taken out. It is still on this computer.");
        return;
      }
      setFailed((answer.error ?? "The dashboard gave no reason.").replace(/^folder: /, ""));
      if (answer.reason === "changed") {
        const read = await fetch(`/api/projects/${encodeURIComponent(key)}/settings`, { cache: "no-store" });
        if (read.ok) onSaved((await read.json()) as ProjectSettingsForm);
      }
    } catch {
      setFailed(notKnown("It isn't known whether the folder was changed.", "Reload the page to see it."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormSection title="Folder and repositories" note="The project file names the repositories. Their folders on this computer are saved at once">
      {folder || repositories.length || local?.dirs.length ? (
        <ul data-part="places">
          {folder ? <li><Icon name="folder" /><span data-part="place">{tail(folder)}</span><CopyButton value={folder} label="Copy path of the project's folder" words="Copy path" /></li> : null}
          {repositories.map((repo) => {
            const wrong = trouble(repo, unread);
            return (
              <li key={repo.name}>
                <Icon name="git-branch" />
                <span data-part="place">{repo.name}{repo.remote ? <span data-part="remote">{repo.remote}</span> : null}</span>
                {wrong ? <span data-part={repo.path || !repo.missing ? "trouble" : "unset"}>{wrong}</span> : null}
                {repo.path ? <CopyButton value={repo.path} label={`Copy path of ${repo.name}`} words="Copy path" /> : null}
                {local && repo.path ? <Button variant="quiet" icon="x" label={`Take out the folder of ${repo.name}`} onClick={() => void save(repo.name, { remove: repo.path! })} /> : null}
              </li>
            );
          })}
          {local?.dirs.map((dir) => (
            <li key={dir}>
              <Icon name="folder" /><span data-part="place">{tail(dir)}</span>
              <CopyButton value={dir} label={`Copy path of ${tail(dir)}`} words="Copy path" />
              <Button variant="quiet" icon="x" label={`Take out ${tail(dir)}`} onClick={() => void save(null, { remove: dir })} />
            </li>
          ))}
        </ul>
      ) : <p data-part="nothing">No folder is set</p>}
      {failed ? <InlineAlert tone="error" text={failed} /> : null}
      {local ? (
        <>
          {/* The field only adds: what is set stands in the list above, which names no folder of this PC in full. */}
          {repositories.map((repo) => (
            <PathsField key={repo.name} label={`Folder of ${repo.name} on this computer`} help="Where its clone is. A session in it belongs to this project" foldersOnly
              value={[]} onChange={([add]) => void save(repo.name, { add: add! })} />
          ))}
          {!repositories.length || local.dirs.length ? (
            <PathsField label="Folders of this project on this computer" help="A session in any of them belongs to this project" foldersOnly
              value={[]} onChange={([add]) => void save(null, { add: add! })} />
          ) : null}
        </>
      ) : null}
    </FormSection>
  );
}
