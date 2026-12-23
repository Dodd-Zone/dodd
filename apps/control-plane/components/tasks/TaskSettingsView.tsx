"use client";

// The task settings editor. Changes are a draft until Save, which writes
// content/tasks/settings.yaml in one PUT with the mtime it started from (a
// change made meanwhile comes back as a conflict, not an overwrite).
//
// Removing a project, status or priority that tasks still use asks where those
// tasks go (another one, or the default) and moves them when you save. Keys and
// ids of saved entries are fixed: tasks and their keys (CSA-12) refer to them.
// A project a project.yaml registers is shown read-only: its name, description,
// folder and color live in that manifest and are edited on the project's
// Settings tab (docs/tasks-and-mcp.md), so this form never offers an edit that
// Save would refuse.
// The trash lists deleted tasks and brain-dump notes, each with Restore.

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "@/components/shell/ToastHost";
import {
  ApiError,
  restoreFromTrash,
  saveTaskSettings,
  type LinkChoice,
  type LoadedSettings,
  type SettingsRemap,
  type TaskPriorityDef,
  type TaskProject,
  type TaskStatusDef,
  type TrashList,
} from "@/lib/tasks-client";
import { CATEGORIES } from "@dodd/tasks/derive";
import { scopeHref } from "@dodd/tasks/selectors";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { Select } from "@/components/primitives/Select";
import { Combobox } from "@/components/primitives/Combobox";
import { Icon } from "@/components/ui/Icon";
import { PageHeading } from "@/components/ui/PageFrame";
import { HowThisWorks } from "@/components/ui/HowThisWorks";
import { ProjectModal } from "@/components/tasks/ProjectModal";
import { ProjectDot } from "@/components/tasks/Pickers";
import { PathList } from "@/components/tasks/PathList";
import { PROJECT_COLORS } from "@/lib/tasks-view";
import { shortDateTime } from "@/lib/format/fixed-date";

const count = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export interface TaskSettingsPageData {
  settings: LoadedSettings;
  /** How many tasks use each status, priority and project. */
  usage: { statuses: Record<string, number>; priorities: Record<string, number>; projects: Record<string, number>; /** Open tasks per project: what the Open link in the project table lists. */ openProjects: Record<string, number> };
  links: LinkChoice[];
  trash: TrashList;
}

type Kind = "statuses" | "priorities" | "projects";

const CATEGORY_HELP: Record<string, string> = {
  open: "to pick up (Up next; new tasks start in the first one)",
  active: "in progress (Doing)",
  waiting: "on someone else",
  blocked: "blocked",
  closed: "finished: left out of Overview and the counts",
};
const TONE_OPTIONS = [
  { value: "none", label: "Plain" },
  { value: "danger", label: "Red" },
  { value: "warn", label: "Amber" },
  { value: "accent", label: "Accent" },
];

function move<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

interface Draft {
  projects: TaskProject[];
  defaultProject: string;
  statuses: TaskStatusDef[];
  priorities: TaskPriorityDef[];
}

/** What the draft changes, in words for the save bar: "Atlas colour", "status Waiting", "project CSA added". */
export function changesOf(now: Draft, was: Draft): string[] {
  const out: string[] = [];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const FIELD: Record<string, string> = { name: "name", description: "description", color: "colour", link: "about", dir: "working directory", dirs: "directories" };
  const listed = <T,>(kind: string, a: T[], b: T[], id: (x: T) => string, name: (x: T) => string, fields?: (x: T, y: T) => string[]) => {
    const before = new Map(b.map((x) => [id(x), x]));
    const after = new Set(a.map(id));
    for (const x of a) {
      const old = before.get(id(x));
      if (!old || !id(x)) out.push(`${kind} ${name(x) || "new"} added`);
      else if (!same(x, old)) out.push(fields ? `${name(old)} ${fields(x, old).join(" and ")}` : `${kind} ${name(old)}`);
    }
    for (const x of b) if (!after.has(id(x))) out.push(`${kind} ${name(x)} removed`);
    const kept = a.map(id).filter((k) => before.has(k));
    if (!same(kept, b.map(id).filter((k) => after.has(k)))) out.push(`${kind} order`);
  };
  listed("project", now.projects, was.projects, (p) => p.key, (p) => p.name || p.key, (p, o) => Object.keys(FIELD).filter((f) => !same((p as unknown as Record<string, unknown>)[f], (o as unknown as Record<string, unknown>)[f])).map((f) => FIELD[f]));
  if (now.defaultProject !== was.defaultProject) out.push("default project");
  listed("status", now.statuses, was.statuses, (s) => s.id, (s) => s.label || s.id);
  listed("priority", now.priorities, was.priorities, (p) => p.id, (p) => p.label || p.id);
  return out;
}

export function TaskSettingsView({ data }: { data: TaskSettingsPageData }) {
  const router = useRouter();
  const saved = data.settings;
  const [projects, setProjects] = useState<TaskProject[]>(saved.projects);
  const [defaultProject, setDefaultProject] = useState<string>(saved.defaultProject ?? "");
  const [statuses, setStatuses] = useState<TaskStatusDef[]>(saved.statuses);
  const [priorities, setPriorities] = useState<TaskPriorityDef[]>(saved.priorities);
  /** Entries removed in this draft that tasks use: old id -> where they go ("" = the default). */
  const [remap, setRemap] = useState<Record<Kind, Record<string, string>>>({ statuses: {}, priorities: {}, projects: {} });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const savedIds = useMemo(
    () => ({ statuses: new Set(saved.statuses.map((s) => s.id)), priorities: new Set(saved.priorities.map((p) => p.id)), projects: new Set(saved.projects.map((p) => p.key)) }),
    [saved],
  );
  const dirty =
    JSON.stringify({ projects, defaultProject, statuses, priorities }) !==
    JSON.stringify({ projects: saved.projects, defaultProject: saved.defaultProject ?? "", statuses: saved.statuses, priorities: saved.priorities });

  const changes = useMemo(
    () => changesOf({ projects, defaultProject, statuses, priorities }, { projects: saved.projects, defaultProject: saved.defaultProject ?? "", statuses: saved.statuses, priorities: saved.priorities }),
    [projects, defaultProject, statuses, priorities, saved],
  );

  const remove = (kind: Kind, id: string) => {
    if (data.usage[kind][id]) setRemap((r) => ({ ...r, [kind]: { ...r[kind], [id]: "" } }));
    if (kind === "statuses") setStatuses((l) => l.filter((s) => s.id !== id));
    if (kind === "priorities") setPriorities((l) => l.filter((p) => p.id !== id));
    if (kind === "projects") {
      setProjects((l) => l.filter((p) => p.key !== id));
      if (defaultProject === id) setDefaultProject("");
    }
  };

  async function save() {
    setBusy(true);
    setError(null);
    setNotice(null);
    const r: SettingsRemap = {};
    for (const k of ["statuses", "priorities", "projects"] as Kind[]) {
      // A removed project without a target is sent too: a second save of a cut-short one then clears its tasks.
      const entries = Object.entries(remap[k]).filter(([, to]) => to || k === "projects");
      if (entries.length) r[k] = Object.fromEntries(entries);
    }
    try {
      const res = await saveTaskSettings({ projects, defaultProject: defaultProject || undefined, statuses, priorities }, saved.mtime, r, saved.identityRevision);
      setRemap({ statuses: {}, priorities: {}, projects: {} });
      setNotice(`Saved.${res.moved ? ` ${res.moved} task${res.moved === 1 ? "" : "s"} moved.` : ""}`);
      // A toast: the page starts anew after a save, and a task left behind must not go unsaid.
      if (res.notMoved.length) toast(`Saved, but not every task was moved: ${res.notMoved.map((t) => t.id).join(", ")}. Change ${res.notMoved.length === 1 ? "it" : "them"} on the Tasks page.`, { tone: "error" });
      void refreshWhenBack(router);
    } catch (e) {
      if (e instanceof ApiError && e.issues.length) setError(e.issues.map((i) => `${i.field}: ${i.message}`).join("; "));
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function discard() {
    setProjects(saved.projects);
    setDefaultProject(saved.defaultProject ?? "");
    setStatuses(saved.statuses);
    setPriorities(saved.priorities);
    setRemap({ statuses: {}, priorities: {}, projects: {} });
    setError(null);
  }

  /** "Move N tasks to [ ]" lines for removed entries that tasks use. */
  const RemapRows = ({ kind, options, fallback }: { kind: Kind; options: { value: string; label: string }[]; fallback: string }) => {
    const entries = Object.keys(remap[kind]);
    if (!entries.length) return null;
    return (
      <div className="ts-remap">
        {entries.map((id) => (
          <div key={id} className="tk-filters">
            <Icon name="warning" size={14} />
            <span>
              Removing <b>{id}</b>: {data.usage[kind][id]} task{data.usage[kind][id] === 1 ? "" : "s"} move to
            </span>
            <Select
              aria-label={`Where the tasks of ${id} go`}
              value={remap[kind][id]}
              options={[{ value: "", label: fallback }, ...options]}
              onChange={(v) => setRemap((r) => ({ ...r, [kind]: { ...r[kind], [id]: v } }))}
            />
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="ts-page">
      <PageHeading
        title="Task settings"
        sub={`${count(projects.length, "project")} · ${count(statuses.length, "status", "statuses")} · ${count(priorities.length, "priority", "priorities")}`}
        trail={[{ href: "/tasks", label: "Tasks" }]}
      />
      <HowThisWorks>
        The projects tasks are filed under, their statuses and priorities, and the trash. Changes are a draft until you save.
      </HowThisWorks>
      {saved.identityError ? (
        <div className="tk-error" role="alert">
          <Icon name="warning" size={14} />
          {saved.identityError}
        </div>
      ) : null}
      {saved.error && saved.error !== saved.identityError ? (
        <div className="tk-error" role="alert">
          <Icon name="warning" size={14} />
          content/tasks/settings.yaml could not be used, so the built-in settings are shown: {saved.error}. Nothing can be saved until the file is repaired.
        </div>
      ) : null}

      <div className="ts-layout">
      {/* Frame 0155: the sections in a side list (a chip row on a phone, 0156), each with its count. */}
      <nav className="ts-nav" aria-label="Task settings sections">
        {[
          { id: "ts-projects", label: "Projects", n: projects.length },
          { id: "ts-default", label: "Default project" },
          { id: "ts-statuses", label: "Statuses", n: statuses.length },
          { id: "ts-priorities", label: "Priorities", n: priorities.length },
          { id: "trash", label: "Trash", n: data.trash.tasks.length + data.trash.notes.length },
        ].map((s) => (
          <a key={s.id} href={`#${s.id}`} className="ts-nav-item">
            <span>{s.label}</span>
            {s.n !== undefined ? <span className="ts-nav-n">{s.n}</span> : null}
          </a>
        ))}
      </nav>
      <div className="ts-body">
      <section className="ts-sec" aria-labelledby="ts-projects">
        <header>
          <h2 id="ts-projects">Projects</h2>
          <button type="button" className="c-btn" onClick={() => setAdding(true)} disabled={dirty} title={dirty ? "Save or discard your changes first" : undefined}>
            <Icon name="plus" size={14} /> Add project
          </button>
        </header>
        <p>Each task in a project gets the project&apos;s key and a number, like <code>CSA-12</code>. The key of a saved project is fixed. A project can point at a content folder (a project or a mission), and has a working directory and other directories on this machine; a task&apos;s references open in its project&apos;s working directory.</p>
        {projects.length ? (
          <table className="ts-table">
            <thead>
              <tr><th>Color</th><th>Key</th><th>Name</th><th>Description</th><th>About</th><th>Open tasks</th><th><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody>
              {projects.map((p, i) => {
                const set = (patch: Partial<TaskProject>) => setProjects((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                const manifest = saved.registered?.[p.key];
                if (manifest) {
                  return (
                    <Fragment key={p.key}>
                    <tr data-registered="">
                      <td data-label="Color">
                        <span className="ts-icon"><ProjectDot color={p.color} /></span>
                        <span className="sr-only">{p.color ?? "none"}</span>
                      </td>
                      <td data-label="Key"><code>{p.key}</code></td>
                      <td data-label="Name">{p.name}</td>
                      <td data-label="Description">{p.description ?? <span className="ts-note">none</span>}</td>
                      <td data-label="About">{p.link ?? <span className="ts-note">none</span>}</td>
                      <td data-label="Open tasks"><Link href={scopeHref("open", { project: p.key })} className="tk-link" title={`${data.usage.projects[p.key] ?? 0} in all, finished ones included`}>{data.usage.openProjects[p.key] ?? 0}</Link></td>
                      <td className="ts-actions" />
                    </tr>
                    <tr className="ts-subrow">
                      <td colSpan={7}>
                        <p className="ts-note ts-registered">
                          Registered in <code>{manifest}/project.yaml</code>, so it is read-only here.{" "}
                          <Link className="tk-link" href={`/projects/${encodeURIComponent(p.key)}?tab=settings`}>Edit {p.key} in its project settings</Link>
                        </p>
                      </td>
                    </tr>
                    </Fragment>
                  );
                }
                return (
                  <Fragment key={p.key}>
                  <tr>
                    <td data-label="Color">
                      <button
                        type="button"
                        className="ts-icon"
                        title="Next color"
                        aria-label={`Color of ${p.name}: ${p.color ?? "none"}. Change`}
                        onClick={() => set({ color: PROJECT_COLORS[(PROJECT_COLORS.indexOf(p.color ?? "") + 1) % PROJECT_COLORS.length] })}
                      >
                        <ProjectDot color={p.color} />
                      </button>
                    </td>
                    <td data-label="Key"><code>{p.key}</code></td>
                    <td data-label="Name"><input aria-label={`Name of ${p.key}`} value={p.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} /></td>
                    <td data-label="Description"><input aria-label={`Description of ${p.key}`} value={p.description ?? ""} maxLength={500} onChange={(e) => set({ description: e.target.value || undefined })} /></td>
                    <td data-label="About">
                      <Combobox
                        aria-label={`What ${p.key} is about`}
                        value={p.link ?? ""}
                        onChange={(v) => set({ link: v || undefined })}
                        options={data.links.map((l) => ({ value: l.value, hint: l.group }))}
                        placeholder="none"
                      />
                    </td>
                    <td data-label="Open tasks">{savedIds.projects.has(p.key) ? <Link href={scopeHref("open", { project: p.key })} className="tk-link" title={`${data.usage.projects[p.key] ?? 0} in all, finished ones included`}>{data.usage.openProjects[p.key] ?? 0}</Link> : "new"}</td>
                    <td className="ts-actions">
                      <button type="button" className="ts-icon" data-tone="danger" aria-label={`Remove project ${p.key}`} title="Remove" onClick={() => remove("projects", p.key)}>
                        <Icon name="trash" size={15} />
                      </button>
                    </td>
                  </tr>
                  <tr className="ts-subrow">
                    <td colSpan={7}>
                      <div className="ts-dirs">
                        <div>
                          <span className="ts-dirs-label">Working directory</span>
                          <PathList paths={p.dir ? [p.dir] : []} onChange={(v) => set({ dir: v[0] })} mode="dir" max={1} addLabel="Choose a folder" pickerTitle={`Working directory of ${p.key}`} />
                        </div>
                        <div>
                          <span className="ts-dirs-label">Other directories</span>
                          <PathList paths={p.dirs ?? []} onChange={(v) => set({ dirs: v.length ? v : undefined })} mode="dir" max={20} addLabel="Add folders" pickerTitle={`Other directories of ${p.key}`} start={p.dir} />
                        </div>
                      </div>
                    </td>
                  </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="ts-note">No projects yet. Add one here or from a task&apos;s Project field.</p>
        )}
        <RemapRows kind="projects" fallback="No project" options={projects.map((p) => ({ value: p.key, label: `${p.name} (${p.key})` }))} />
      </section>

      <section className="ts-sec" aria-labelledby="ts-default">
        <header><h2 id="ts-default">Default project</h2></header>
        {projects.length ? (
          <div className="tk-filters">
            <span>New tasks that name no project go to</span>
            <Select
              aria-label="Default project"
              value={defaultProject}
              options={[{ value: "", label: "No project" }, ...projects.map((p) => ({ value: p.key, label: `${p.name} (${p.key})` }))]}
              onChange={setDefaultProject}
            />
          </div>
        ) : (
          <p className="ts-note">Add a project first; until then new tasks have none.</p>
        )}
      </section>

      <section className="ts-sec" aria-labelledby="ts-statuses">
        <header>
          <h2 id="ts-statuses">Statuses</h2>
          <button
            type="button"
            className="abtn"
            onClick={() => setStatuses((l) => [...l, { id: "", label: "", category: "open" }])}
          >
            <Icon name="plus" size={14} /> Add status
          </button>
        </header>
        <p>In board and menu order. The category says what a status means; Overview, the board and what counts as finished follow it. Keep at least one open and one closed status.</p>
        <p className="ts-note">{CATEGORIES.map((c) => `${c}: ${CATEGORY_HELP[c]}`).join(" · ")}</p>
        <table className="ts-table">
          <thead>
            <tr><th>Label</th><th>Id</th><th>Category</th><th>On the board</th><th>Tasks</th><th><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {statuses.map((s, i) => {
              const set = (patch: Partial<TaskStatusDef>) => setStatuses((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              const fixed = savedIds.statuses.has(s.id);
              return (
                <tr key={fixed ? s.id : `new-${i}`}>
                  <td data-label="Label">
                    <input
                      aria-label={`Label of status ${s.id || "new"}`}
                      value={s.label}
                      maxLength={40}
                      placeholder="e.g. In review"
                      onChange={(e) => set({ label: e.target.value, ...(fixed ? {} : { id: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^[0-9-]+/, "").slice(0, 24) }) })}
                    />
                  </td>
                  <td data-label="Id"><input aria-label="Status id" value={s.id} readOnly={fixed} maxLength={24} onChange={(e) => set({ id: e.target.value.toLowerCase() })} /></td>
                  <td data-label="Category">
                    <Select
                      aria-label={`Category of ${s.id || "the new status"}`}
                      value={s.category}
                      options={CATEGORIES.map((c) => ({ value: c, label: c }))}
                      onChange={(v) => set({ category: v as TaskStatusDef["category"] })}
                    />
                  </td>
                  <td data-label="On the board"><input type="checkbox" aria-label={`Show ${s.id} on the board`} checked={s.board !== false} onChange={(e) => set({ board: e.target.checked ? undefined : false })} /></td>
                  <td data-label="Tasks">{fixed ? data.usage.statuses[s.id] ?? 0 : "new"}</td>
                  <td className="ts-actions">
                    <button type="button" className="ts-icon" aria-label={`Move ${s.id} up`} disabled={i === 0} onClick={() => setStatuses((l) => move(l, i, -1))}><Icon name="chevron" size={15} className="ts-up" /></button>
                    <button type="button" className="ts-icon" aria-label={`Move ${s.id} down`} disabled={i === statuses.length - 1} onClick={() => setStatuses((l) => move(l, i, 1))}><Icon name="chevron" size={15} className="ts-down" /></button>
                    <button type="button" className="ts-icon" data-tone="danger" aria-label={`Remove status ${s.id}`} onClick={() => remove("statuses", s.id)}><Icon name="trash" size={15} /></button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <RemapRows kind="statuses" fallback="The first open status" options={statuses.filter((s) => s.id).map((s) => ({ value: s.id, label: s.label }))} />
      </section>

      <section className="ts-sec" aria-labelledby="ts-priorities">
        <header>
          <h2 id="ts-priorities">Priorities</h2>
          <button type="button" className="abtn" onClick={() => setPriorities((l) => [...l, { id: "", label: "" }])}>
            <Icon name="plus" size={14} /> Add priority
          </button>
        </header>
        <p>Highest first: tasks with the same due date sort in this order.</p>
        <table className="ts-table">
          <thead>
            <tr><th>Label</th><th>Id</th><th>Color</th><th>Tasks</th><th><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {priorities.map((p, i) => {
              const set = (patch: Partial<TaskPriorityDef>) => setPriorities((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              const fixed = savedIds.priorities.has(p.id);
              return (
                <tr key={fixed ? p.id : `new-${i}`}>
                  <td data-label="Label"><input aria-label={`Label of priority ${p.id || "new"}`} value={p.label} maxLength={40} placeholder="e.g. Urgent" onChange={(e) => set({ label: e.target.value })} /></td>
                  <td data-label="Id"><input aria-label="Priority id" value={p.id} readOnly={fixed} maxLength={16} placeholder="e.g. p0" onChange={(e) => set({ id: e.target.value.toLowerCase() })} /></td>
                  <td data-label="Color">
                    <Select aria-label={`Color of ${p.id || "the new priority"}`} value={p.tone ?? "none"} options={TONE_OPTIONS} onChange={(v) => set({ tone: v === "none" ? undefined : (v as TaskPriorityDef["tone"]) })} />
                  </td>
                  <td data-label="Tasks">{fixed ? data.usage.priorities[p.id] ?? 0 : "new"}</td>
                  <td className="ts-actions">
                    <button type="button" className="ts-icon" aria-label={`Move ${p.id} up`} disabled={i === 0} onClick={() => setPriorities((l) => move(l, i, -1))}><Icon name="chevron" size={15} className="ts-up" /></button>
                    <button type="button" className="ts-icon" aria-label={`Move ${p.id} down`} disabled={i === priorities.length - 1} onClick={() => setPriorities((l) => move(l, i, 1))}><Icon name="chevron" size={15} className="ts-down" /></button>
                    <button type="button" className="ts-icon" data-tone="danger" aria-label={`Remove priority ${p.id}`} onClick={() => remove("priorities", p.id)}><Icon name="trash" size={15} /></button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <RemapRows kind="priorities" fallback="No priority" options={priorities.filter((p) => p.id).map((p) => ({ value: p.id, label: p.label }))} />
      </section>

      <section className="ts-sec ts-trash" id="trash" aria-labelledby="ts-trash">
        <header><h2 id="ts-trash">Trash</h2></header>
        <p>Deleted tasks and brain-dump notes, in <code>content/.trash/</code>. A restored task keeps its id and key.</p>
        {data.trash.tasks.length || data.trash.notes.length ? (
          <ul>
            {data.trash.tasks.map((t) => (
              <li key={t.id}>
                <Icon name="task" size={15} />
                <span><b>{t.key ?? t.id}</b> {t.title}</span>
                <TrashRestore kind="task" id={t.id} label={`${t.key ?? t.id} ${t.title}`} onDone={() => void refreshWhenBack(router)} />
              </li>
            ))}
            {data.trash.notes.map((n) => (
              <li key={n.id}>
                <Icon name="inbox" size={15} />
                <span>{n.title}</span>
                <span className="tk-dim">{shortDateTime(new Date(n.deleted))}</span>
                <TrashRestore kind="note" id={n.id} label={n.title} onDone={() => void refreshWhenBack(router)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="ts-note">The trash is empty.</p>
        )}
      </section>
      </div>
      </div>

      {/* The save bar (frames 0155, 0156): pinned to the bottom of the screen while there is something to save, above the
          phone's tab bar, naming the changes (B06: it used to sit between two sections, far from the edited field). */}
      {dirty || error || notice ? (
        <div className="ts-bar" role="status">
          {error ? <span className="tk-late">{error}</span> : notice && !dirty ? <span className="ts-note">{notice}</span> : <span className="ts-bar-what">{changes.length} unsaved change{changes.length === 1 ? "" : "s"}{changes.length ? `: ${changes.slice(0, 4).join(", ")}${changes.length > 4 ? ` and ${changes.length - 4} more` : ""}` : ""}</span>}
          {dirty ? (
            <span className="ts-bar-actions">
              <button type="button" className="abtn" disabled={busy} onClick={discard}>Discard</button>
              <button type="button" className="abtn abtn--primary" disabled={busy} onClick={() => void save()}>{busy ? "Saving" : "Save changes"}</button>
            </span>
          ) : null}
        </div>
      ) : null}

      {adding ? (
        <ProjectModal
          takenKeys={projects.map((p) => p.key)}
          onClose={() => setAdding(false)}
          onCreated={() => {
            setAdding(false);
            void refreshWhenBack(router);
          }}
        />
      ) : null}
    </div>
  );
}

function TrashRestore({ kind, id, label, onDone }: { kind: "task" | "note"; id: string; label: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="abtn"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await restoreFromTrash(kind, id);
          onDone();
        } finally {
          setBusy(false);
        }
      }}
    >
      Restore
    </button>
  );
}
