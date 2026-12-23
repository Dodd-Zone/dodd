"use client";

import Link from "next/link";
import { CopyButton, FormSection, TextLink } from "@dodd/ui";
import { Icon } from "@dodd/ui/icons/react";
import type { ProjectRepository, ProjectSettingsForm } from "@/lib/project-settings-form";

/** The end of a path: the page names no folder of this PC in full, Copy path does. */
const tail = (path: string) => path.split(/[\\/]+/).filter(Boolean).slice(-2).join("/");

function trouble({ name, path, missing }: ProjectRepository, unread: ProjectSettingsForm["unread"]): string | null {
  if (!path) return missing ? "no folder set" : "folder not known";
  if (missing) return "folder missing";
  return unread.some((u) => u.source === `repository ${name}`) ? "folder can't be read" : null;
}

/** Where the project is on this PC. Only shown here: its file, or the task settings, say so. */
export function Places({ form: { kind, folder, repositories, unread } }: { form: ProjectSettingsForm }) {
  return (
    <FormSection title="Folder and repositories" note={kind === "file" ? "Change these in the project file" : "Change the folder in Task settings"}>
      {folder || repositories.length ? (
        <ul data-part="places">
          {folder ? <li><Icon name="folder" /><span data-part="place">{tail(folder)}</span><CopyButton value={folder} label="Copy path of the project's folder" words="Copy path" /></li> : null}
          {repositories.map((repo) => {
            const wrong = trouble(repo, unread);
            return (
              <li key={repo.name}>
                <Icon name="git-branch" />
                <span data-part="place">{repo.name}{repo.remote ? <span data-part="remote">{repo.remote}</span> : null}</span>
                {wrong ? <span data-part="trouble">{wrong}</span> : null}
                {repo.path ? <CopyButton value={repo.path} label={`Copy path of ${repo.name}`} words="Copy path" /> : null}
              </li>
            );
          })}
        </ul>
      ) : <p data-part="nothing">No folder is set</p>}
      {kind === "settings" ? <p data-part="more"><TextLink as={Link} href="/tasks/settings" label="Task settings" /></p> : null}
    </FormSection>
  );
}
