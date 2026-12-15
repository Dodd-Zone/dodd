"use client";

// The new-project dialog, opened from the project picker's "Add project" and
// from Tasks, Settings. A project needs a name and a key (2 to 10 capitals or
// digits: CSA); the key is suggested from the name until you edit it. It can
// point at a content folder (a project folder, a mission or an initiative) and
// have a color for its chip and lane, a working directory and other
// directories it uses (paths on this machine, from the path picker). Saved to content/tasks/settings.yaml
// (POST /api/tasks/projects) before the dialog closes.

import { useEffect, useMemo, useRef, useState } from "react";
import { useModalFocus } from "@/lib/use-modal-focus";
import { ApiError, addProject, getTaskSettings, type LinkChoice, type TaskProject } from "@/lib/tasks-client";
import { PROJECT_COLORS, suggestKey } from "@/lib/tasks-view";
import { Combobox } from "@/components/primitives/Combobox";
import { Icon } from "@/components/ui/Icon";
import { PathList } from "@/components/tasks/PathList";

export function ProjectModal({ initialName = "", takenKeys, onCreated, onClose }: {
  initialName?: string;
  takenKeys: string[];
  onCreated: (p: TaskProject) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [key, setKey] = useState(() => (initialName ? suggestKey(initialName, takenKeys) : ""));
  const [keyEdited, setKeyEdited] = useState(false);
  const [description, setDescription] = useState("");
  const [link, setLink] = useState("");
  const [color, setColor] = useState(PROJECT_COLORS[takenKeys.length % PROJECT_COLORS.length]);
  const [dir, setDir] = useState<string[]>([]);
  const [dirs, setDirs] = useState<string[]>([]);
  const [links, setLinks] = useState<LinkChoice[]>([]);
  const [busy, setBusy] = useState(false);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useModalFocus<HTMLDivElement>(true, onClose);

  useEffect(() => {
    getTaskSettings().then((r) => setLinks(r.links)).catch(() => setLinks([]));
  }, []);

  const keyProblem = useMemo(() => {
    if (!key) return "";
    if (!/^[A-Z][A-Z0-9]{1,9}$/.test(key)) return "2 to 10 capital letters or digits, starting with a letter";
    if (takenKeys.includes(key)) return "another project has this key";
    return "";
  }, [key, takenKeys]);

  const nameError = submitted && !name.trim() ? "a project needs a name" : issues.name;
  const keyError = submitted && !key ? "a project needs a key" : keyProblem || issues.key;

  async function submit() {
    if (busy) return;
    setSubmitted(true);
    if (!name.trim() || !key || keyProblem) {
      (name.trim() ? keyInput : nameInput).current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    setIssues({});
    try {
      const p = await addProject({ key, name: name.trim(), description: description.trim() || undefined, link: link.trim() || undefined, color, dir: dir[0], dirs: dirs.length ? dirs : undefined });
      onCreated(p);
    } catch (e) {
      if (e instanceof ApiError && e.issues.length) {
        const errors = Object.fromEntries(e.issues.map((i) => [i.field, i.message]));
        setIssues(errors);
        if (errors.name) nameInput.current?.focus();
        else if (errors.key) keyInput.current?.focus();
      } else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      ref={ref}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tk-project-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        className="modal tk-modal"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="capture-header">
          <strong id="tk-project-title">New project</strong>
          <button type="button" className="tk-close" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        <div className="capture-body tk-modal-body">
          <div className="tk-field">
            <label htmlFor="tk-project-name">Name</label>
            <input
              id="tk-project-name"
              ref={nameInput}
              autoFocus
              value={name}
              maxLength={80}
              placeholder="e.g. Customer support automation"
              onChange={(e) => {
                setName(e.target.value);
                setIssues({ ...issues, name: "", key: keyEdited ? issues.key : "" });
                if (!keyEdited) setKey(e.target.value.trim() ? suggestKey(e.target.value, takenKeys) : "");
              }}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? "tk-name-error" : undefined}
            />
            {nameError ? <em id="tk-name-error" className="tk-late">{nameError}</em> : null}
          </div>
          <div className="tk-field">
            <label htmlFor="tk-project-key">Key</label>
            <input
              id="tk-project-key"
              ref={keyInput}
              value={key}
              maxLength={10}
              placeholder="CSA"
              className="tk-key-input"
              onChange={(e) => {
                setKeyEdited(true);
                setIssues({ ...issues, key: "" });
                setKey(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""));
              }}
              aria-invalid={keyError ? true : undefined}
              aria-describedby="tk-key-help"
            />
            <em id="tk-key-help" className={keyError ? "tk-late" : "tk-dim"}>
              {keyError || (key ? `Tasks in it are numbered ${key}-1, ${key}-2, ...` : "Tasks in it are numbered KEY-1, KEY-2, ...")}
            </em>
          </div>
          <label className="tk-field">
            <span>Description</span>
            <textarea value={description} maxLength={500} rows={2} placeholder="optional: what belongs here" onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label className="tk-field">
            <span>About</span>
            <Combobox
              value={link}
              onChange={(value) => {
                setLink(value);
                setIssues({ ...issues, link: "" });
              }}
              options={links.map((l) => ({ value: l.value, hint: l.group }))}
              placeholder="optional: a project folder, mission or initiative"
            />
            {issues.link ? <em className="tk-late">{issues.link}</em> : null}
          </label>
          <div className="tk-field">
            <span>Working directory</span>
            <PathList paths={dir} onChange={setDir} mode="dir" max={1} addLabel="Choose a folder" pickerTitle="The project's working directory" />
          </div>
          <div className="tk-field">
            <span>Other directories</span>
            <PathList paths={dirs} onChange={setDirs} mode="dir" max={20} addLabel="Add folders" pickerTitle="Other directories the project uses" start={dir[0]} />
          </div>
          <div className="tk-field">
            <span>Color</span>
            <div className="tk-swatches" role="radiogroup" aria-label="Color">
              {PROJECT_COLORS.map((c) => (
                <input key={c} type="radio" name="color" value={c} checked={color === c} aria-label={c} className="tk-swatch" style={{ background: c }} onChange={() => setColor(c)} />
              ))}
            </div>
          </div>
          {error ? <div className="tk-error" role="alert"><Icon name="error" size={14} />{error}</div> : null}
        </div>
        <div className="capture-footer">
          <button type="button" className="abtn" onClick={onClose}>Cancel</button>
          <button type="submit" className="abtn abtn--primary" disabled={busy}>
            {busy ? "Adding" : "Add project"}
          </button>
        </div>
      </form>
    </div>
  );
}
