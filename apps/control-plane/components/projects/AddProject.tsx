"use client";

// Add project: a name, a key, what it is for and its folder. The colour is picked and can be changed in the project's settings. Opened from the
// Projects list. What is typed stays in this browser until the project is there or the
// form is cancelled, also after closing and a reload. Browser tests: e2e/specs/29-projects-list.spec.mjs.

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button, Dialog, Field, InlineAlert, InlineConfirm, PathPicker, Textarea, TextField } from "@dodd/ui";
import { notKnown, whyNot } from "@/components/page/away";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { leave, useKeptText } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import { KEPT, losesComments } from "@/components/tasks/settings/save-settings";
import { addProject, ApiError, listFolder, statPaths, type FsListing, type TaskProject } from "@/lib/tasks-client";
import { afterSending, useTyped } from "@/lib/typed-text";
import { asKey, bodyOf, keyProblem, NEW_PROJECT, problemsIn, refusedAt, shownIn, type FieldName, type NewProject, type Problems } from "./new-project";

const settingsOf = (key: string) => `/projects/${encodeURIComponent(key)}?tab=settings`;

/** The folders the picker shows, and what the chosen one is. */
function useFolders(dir: string) {
  const [listing, setListing] = useState<FsListing | null>(null);
  const [failed, setFailed] = useState<string>();
  /** What the path is that was looked at last. For another one it says nothing: a press may come before that one is looked at. */
  const [looked, setLooked] = useState<{ dir: string; kind?: string }>();
  const asked = useRef(0);
  const browse = async (folder?: string) => {
    const mine = ++asked.current;
    setListing(null);
    setFailed(undefined);
    try {
      const found = await listFolder(folder);
      if (mine === asked.current) setListing(found);
    } catch (e) {
      if (mine === asked.current) setFailed(whyNot(e));
    }
  };
  useEffect(() => {
    setLooked(undefined);
    if (!dir) return;
    let live = true;
    statPaths([dir]).then(({ kinds }) => { if (live) setLooked({ dir, kind: kinds[dir] }); }, () => {});
    return () => { live = false; };
  }, [dir]);
  const kind = looked?.dir === dir ? looked.kind : undefined;
  return { isFile: kind === "file", picker: { listing, browseError: failed, onBrowse: (folder?: string) => void browse(folder), missing: kind === "missing" } };
}

/**
 * Open as long as it is rendered. `name`: what somebody already typed for it. `takenKeys`: as far as the page knows them; the server looks,
 * too. `onCreated` hears of the project only while the dialog is still open; after that a toast says so and leads to it.
 */
export function AddProject({ name = "", takenKeys, onCreated, onClose }: { name?: string; takenKeys: readonly string[]; onCreated: (project: TaskProject) => void; onClose: () => void }) {
  const router = useRouter();
  const formId = useId();
  const [form, setForm] = useTyped<NewProject>(name ? `add-project:${name}` : "add-project", NEW_PROJECT);
  const [wrong, setWrong] = useState<Problems>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  /** The settings file would lose its comments: it asks, and the answer to that goes with a yes. */
  const [loses, setLoses] = useState<ApiError | null>(null);
  /** The folder isn't there: it asks. `anyway` is the one that got a yes. */
  const [noDir, setNoDir] = useState(false);
  const anyway = useRef<string>(undefined);
  /** No answer yet. Typing on and a yes take the question away, too, and that is no "no". */
  const asking = useRef(false);
  const ask = (about: ApiError | null) => {
    asking.current = about !== null;
    setLoses(losesComments(about) ? about : null);
    setNoDir(about?.code === "folder");
  };
  /** Counts the refusals, so that the first wrong field takes the focus once for each. */
  const [refused, setRefused] = useState(0);
  const sending = useRef(false);
  const open = useRef(true);
  const fields = useRef<HTMLFormElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  useEffect(() => { if (refused) fields.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus(); }, [refused]);

  const shown = shownIn(form, name, takenKeys);
  const typed = Object.values(form).some(Boolean);
  useKeptText(typed);
  const { isFile, picker } = useFolders(shown.dir);
  const noFolder = isFile ? "This is a file. Choose a folder." : undefined;
  const set = (field: FieldName) => (to: string) => {
    if (sending.current) return;
    setFailed(null);
    ask(null);
    // The key is suggested from the name, so another name may be another key.
    setWrong(({ [field]: _, key, ...rest }) => (key && field !== "key" && (field !== "name" || form.key !== null) ? { ...rest, key } : rest));
    // Emptied by hand, it is a form in which nothing was typed. With a given name it isn't: then the name was taken out.
    setForm((now) => {
      const next = { ...now, [field]: to };
      return name || Object.values(next).some(Boolean) ? next : NEW_PROJECT;
    });
  };
  const refuse = (what: Problems) => {
    setWrong(what);
    setRefused((n) => n + 1);
  };

  const create = async (event?: FormEvent) => {
    event?.preventDefault();
    const withoutComments = event ? undefined : loses?.mtime;
    if (sending.current) return;
    const problems = { ...problemsIn(shown, takenKeys), ...(noFolder ? { dir: noFolder } : {}) };
    if (Object.keys(problems).length) return refuse(problems);
    sending.current = true;
    setBusy(true);
    setFailed(null);
    ask(null);
    setWrong({});
    // Back changes the address at once, and this page is still there until the other one is drawn.
    const from = window.location.pathname;
    const stays = () => open.current && window.location.pathname === from;
    try {
      const project = await addProject(bodyOf(shown, takenKeys), withoutComments, anyway.current === shown.dir);
      setForm(afterSending(form, NEW_PROJECT));
      const label = `Added ${project.key} · ${project.name}`;
      if (stays()) {
        toast(label);
        onCreated(project);
      } else {
        const href = settingsOf(project.key);
        toast(label, { action: { label: "Open", onSelect: () => leave(() => router.push(href), new URL(href, window.location.href)) } });
      }
      // Also when onCreated went to another page: Back would show the list from before.
      void refreshWhenBack(router);
    } catch (e) {
      if (e instanceof ApiError && (e.code === "folder" || losesComments(e)) && stays()) return ask(e);
      const { fields: at, rest } = refusedAt(e instanceof ApiError ? e.issues : []);
      const known = Object.values(at);
      // 502 and 504 come from something between the browser and the dashboard.
      const unanswered = e instanceof TypeError || (e instanceof ApiError && [502, 504].includes(e.status));
      const why = [...known, ...rest].join(" ") || (e as Error).message;
      if (!stays()) {
        toast(unanswered ? notKnown(`It isn't known whether ${shown.key} was added.`) : `${shown.key} was not added: ${why}`, { tone: "error" });
        return;
      }
      if (known.length) refuse(at);
      if (unanswered) setFailed(notKnown("It isn't known whether the project was added.", "Then try again: if it was added, its key is refused.", true));
      else if (rest.length || !known.length) setFailed(`The project was not added: ${rest.join(" ") || why}`);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const give = () => {
    // While it is being sent there is nothing to give up any more: then it only closes.
    if (!sending.current) setForm(NEW_PROJECT);
    onClose();
  };

  return (
    <Dialog
      className="dodd-add-project" title="Add project" start={first} onClose={onClose}
      footer={(
        <>
          {failed ? <InlineAlert tone="error" text={failed} /> : null}
          <div data-part="buttons">
            {loses || noDir ? null : typed && !busy ? (
              <InlineConfirm
                question="Discard what you typed?" confirmLabel="Discard" cancelLabel="Keep editing" tone="destructive" open={discarding} onOpenChange={setDiscarding}
                trigger={<Button variant="quiet">Cancel</Button>} onConfirm={give}
              />
            ) : <Button variant="quiet" onClick={give}>Cancel</Button>}
            {loses ? (
              // Here, because the shell's own question would lie under this dialog.
              <InlineConfirm
                question="Add it without the comments? content/tasks/settings.yaml is written new for this: every value stays, but the comments in it are lost. To keep them, cancel and add it to the file by hand." confirmLabel="Add without comments" tone="destructive"
                open
                onOpenChange={() => {
                  if (!asking.current) return;
                  ask(null);
                  setFailed(`The project was not added: ${KEPT}`);
                  first.current?.focus();
                }}
                onConfirm={() => void create()}
              />
            ) : noDir ? (
              <InlineConfirm
                question="This folder is not there. Add anyway?" confirmLabel="Add anyway" open
                onOpenChange={() => {
                  if (!asking.current) return;
                  ask(null);
                  folder.current?.focus();
                }}
                onConfirm={() => {
                  anyway.current = shown.dir;
                  void create();
                }}
              />
            ) : discarding ? null : <Button variant="primary" type="submit" form={formId} busy={busy} busyLabel="Adding…">Add project</Button>}
          </div>
        </>
      )}
    >
      <form ref={fields} id={formId} noValidate onSubmit={(e) => void create(e)}>
        <Field label="Name" required error={wrong.name}>
          <TextField ref={first} value={shown.name} maxLength={80} readOnly={busy} onChange={(e) => set("name")(e.target.value)} />
        </Field>
        <Field label="Key" required error={wrong.key ?? keyProblem(shown.key, takenKeys)} help={`Tasks in it are numbered ${shown.key || "KEY"}-1, ${shown.key || "KEY"}-2 and so on. The key can't change later.`}>
          <TextField mono value={shown.key} maxLength={10} autoCapitalize="characters" spellCheck={false} readOnly={busy} onChange={(e) => set("key")(asKey(e.target.value))} />
        </Field>
        <Field label="Description" error={wrong.description} help="What belongs in this project">
          <Textarea rows={2} value={shown.description} maxLength={500} readOnly={busy} onChange={(e) => set("description")(e.target.value)} />
        </Field>
        <Field label="Folder" error={wrong.dir ?? noFolder} help="Where its files are on the computer Dodd runs on. A task's files open there.">
          <PathPicker ref={folder} foldersOnly value={shown.dir} onValueChange={set("dir")} disabled={busy} {...picker} />
        </Field>
      </form>
    </Dialog>
  );
}
