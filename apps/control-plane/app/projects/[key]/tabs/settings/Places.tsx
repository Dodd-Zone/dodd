"use client";

import { useEffect, useRef, useState } from "react";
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

/** The field of a repository, or of the folders of the project as a whole. */
const fieldOf = (repo: string | null) => (repo === null ? "" : `repo:${repo}`);
type Change = { add: string } | { remove: string };
interface Failure { repo: string | null; change: Change; text: string }

/** Where a project with a file of its own is on this PC. The file names its repositories; their folders here are this computer's own
 *  (.dodd/machine.yaml), set and taken out on this page. */
export function Places({ project: { key }, form, onSaved }: { project: TabProject; form: ProjectSettingsForm; onSaved: (form: ProjectSettingsForm) => void }) {
  const { folder, repositories, unread, local } = form;
  /** By field and path: each change that was not made. Its path would have to be typed again. */
  const [failed, setFailed] = useState<Record<string, Failure>>({});
  const [retrying, setRetrying] = useState<string | null>(null);
  const section = useRef<HTMLDivElement>(null);
  const last = useRef<Promise<void>>(Promise.resolve());
  /** The form as it was last read: a change that waited its turn is bound to the answer before it. */
  const latest = useRef(form);
  useEffect(() => { latest.current = form; }, [form]);

  const idOf = (repo: string | null, what: Change) => `${fieldOf(repo)}\n${"add" in what ? what.add : what.remove}`;
  /** A repository has one folder, so whatever is chosen for it takes the place of what failed before; a project's folders are each their own. */
  const settle = (repo: string | null, what: Change, failure?: Failure) => setFailed((all) => {
    const rest = Object.fromEntries(Object.entries(all).filter(([id]) => (repo === null ? id !== idOf(repo, what) : !id.startsWith(`${fieldOf(repo)}\n`))));
    return failure ? { ...rest, [idOf(repo, what)]: failure } : rest;
  });
  const took = (next: ProjectSettingsForm) => { latest.current = next; onSaved(next); };
  const readAgain = () => fetch(`/api/projects/${encodeURIComponent(key)}/settings`, { cache: "no-store" })
    .then(async (r) => { if (!r.ok) return false; took((await r.json()) as ProjectSettingsForm); return true; }).catch(() => false);

  /** One after the other: a choice made during a save waits for it. */
  function change(repo: string | null, what: Change) {
    settle(repo, what);
    last.current = last.current.then(() => save(repo, what));
  }
  function retry(repo: string | null, what: Change) {
    setRetrying(idOf(repo, what));
    last.current = last.current.then(() => save(repo, what)).then(() => setRetrying(null));
  }
  async function save(repo: string | null, what: Change): Promise<void> {
    const fail = (text: string) => settle(repo, what, { repo, change: what, text: `${repo === null ? "Folders of this project" : `Folder of ${repo}`}: ${text} ${"add" in what ? `Not saved: ${what.add}` : `Not taken out: ${tail(what.remove)}`}` });
    const { local: now, repositories: had } = latest.current;
    if (!now) return fail("The settings of this computer can't be read now.");
    const before = had.find((r) => r.name === repo)?.path;
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(key)}/settings`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: now.revision, repo, ...what }),
      });
      const answer = (await res.json().catch(() => ({}))) as ProjectSettingsForm & { error?: string; reason?: string };
      if (res.ok) {
        if (!answer.repositories) throw new TypeError("no answer");
        took(answer);
        settle(repo, what);
        toast("remove" in what ? "The folder was taken out. It is still on this computer."
          : before && before !== what.add ? `The folder of ${repo} was replaced. The old one is still on this computer.` : "The folder was saved on this computer");
        return;
      }
      if (answer.reason === "changed") {
        const read = await readAgain();
        return fail(`The settings of this computer changed since this page was read, so nothing was saved. ${read ? "The page has read them again." : "Reload the page."}`);
      }
      fail((answer.error ?? "The dashboard gave no reason.").replace(/^folder: /, ""));
    } catch {
      // The write may have been made: what is saved by now is read before anything else is sent.
      await readAgain();
      fail(notKnown("It isn't known whether the folder was changed.", "Look at the list before you retry."));
    }
  }
  /** The pressed button goes with its row: the keyboard stays in the section, at the field of that folder. */
  function takeOut(repo: string | null, path: string) {
    const stays = repo !== null || !repositories.length || (local?.dirs.length ?? 0) > 1;
    const field = section.current?.querySelector<HTMLElement>(stays ? `[data-field="${fieldOf(repo)}"] input` : "[data-field] input");
    field?.focus();
    change(repo, { remove: path });
  }
  /** The last path chosen in a field that was not saved. */
  const unsaved = (repo: string | null) => Object.values(failed).filter((f) => f.repo === repo && "add" in f.change).at(-1);
  const draft = (repo: string | null) => (unsaved(repo)?.change as { add: string } | undefined)?.add;
  const drop = (repo: string | null) => {
    const failure = unsaved(repo);
    if (failure) settle(repo, failure.change);
  };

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
                {local && repo.path ? <Button variant="quiet" icon="x" label={`Take out the folder of ${repo.name}`} onClick={() => takeOut(repo.name, repo.path!)} /> : null}
              </li>
            );
          })}
          {local?.dirs.map((dir) => (
            <li key={dir}>
              <Icon name="folder" /><span data-part="place">{tail(dir)}</span>
              <CopyButton value={dir} label={`Copy path of ${tail(dir)}`} words="Copy path" />
              <Button variant="quiet" icon="x" label={`Take out ${tail(dir)}`} onClick={() => takeOut(null, dir)} />
            </li>
          ))}
        </ul>
      ) : local ? <p data-part="nothing">No folder is set</p> : null}
      {Object.entries(failed).map(([id, f]) => (
        <InlineAlert key={id} tone="error" text={f.text} onRetry={() => retry(f.repo, f.change)} retrying={retrying === id} />
      ))}
      {local ? (
        <div ref={section} data-part="folder-fields">
          {/* A field only adds: what is set stands in the list above, which names no folder of this PC in full. */}
          {repositories.map((repo) => (
            <div key={repo.name} data-field={fieldOf(repo.name)}>
              <PathsField label={`Folder of ${repo.name} on this computer`} help="Where its clone is. A session in it belongs to this project" foldersOnly
                value={[]} draft={draft(repo.name)} onDrop={() => drop(repo.name)} onChange={([add]) => change(repo.name, { add: add! })} />
            </div>
          ))}
          {!repositories.length || local.dirs.length ? (
            <div data-field={fieldOf(null)}>
              <PathsField label="Folders of this project on this computer" help="A session in any of them belongs to this project" foldersOnly
                value={[]} draft={draft(null)} onDrop={() => drop(null)} onChange={([add]) => change(null, { add: add! })} />
            </div>
          ) : null}
        </div>
      ) : (
        <InlineAlert tone="error" text=".dodd/machine.yaml can't be read, so the folders of this computer can't be shown or set. Correct the file, then reload the page." />
      )}
    </FormSection>
  );
}
