"use client";

// The settings of a project (frame 0053): one column of sections with one Save for all of them, and under them what is saved by itself:
// what the project's app may do (#pj-access), and removing a project that has no file of its own.
// Styles: app/styles/dodd-project.css. Pinned by scripts/project-settings-tab.selftest.ts and e2e/specs/39-project-settings.spec.mjs.

import { useState } from "react";
import { ColourField, Field, FormRow, FormSection, Select, Textarea, TextField } from "@dodd/ui";
import { DraftBar, SavedNow } from "@/components/page/DraftBar";
import { useDraft } from "@/components/page/use-draft";
import { toast } from "@/components/shell/ToastHost";
import type { PageView } from "@/lib/pages/page-view";
import type { TabProject } from "@/lib/pages/project-tab";
import type { Issue, ProjectSettingsForm, SavedProjectSettings } from "@/lib/project-settings-form";
import { AppAccess } from "./AppAccess";
import { draftOf, NAMES, refusalOf, saveOf, typedFor, untouched, type Draft } from "./form";
import { Folders } from "./Folders";
import { LogoField } from "./LogoField";
import { Places } from "./Places";
import { RemoveProject } from "./RemoveProject";
import { ToAnchor } from "./ToAnchor";
import { useNewest } from "@/components/page/use-newest";
import type { SettingsView } from ".";

const STATUS = [{ value: "active", label: "Active" }, { value: "paused", label: "Paused" }, { value: "archived", label: "Archived" }];
const EFFECT: Record<string, string> = {
  active: "It stands in the list of projects.",
  paused: "The list of projects shows it only under Paused. Its tasks, missions and files stay as they are.",
  archived: "The list of projects shows it only under Archived. Its tasks, missions and files stay as they are, and nothing is deleted.",
};

export function SettingsTab({ project, view }: { project: TabProject; view: PageView<SettingsView> }) {
  const { hint, first, widgets, unused, access, removal } = view;
  const [form, setForm] = useNewest(view.form);
  const [wrong, setWrong] = useState<Partial<Draft>>({});
  const url = `/api/projects/${encodeURIComponent(project.key)}/settings`;

  async function save(changed: Partial<Draft>, from: Partial<Draft>) {
    const refuse = (issues: readonly Issue[], error = "") => {
      const { fields, words } = refusalOf(issues, error);
      setWrong(fields);
      throw new Error(words);
    };
    if (changed.name !== undefined && !changed.name.trim()) refuse([{ field: "name", message: "a project needs a name" }]);
    const put = async (over: ProjectSettingsForm) => {
      const res = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(saveOf(over, changed)) });
      return { ok: res.ok, ...((await res.json().catch(() => ({}))) as Partial<SavedProjectSettings> & { error?: string; reason?: string; issues?: Issue[] }) };
    };
    let answer = await put(form);
    if (answer.reason === "changed") {
      const read = await fetch(url, { cache: "no-store" });
      if (read.ok) {
        const now = (await read.json()) as ProjectSettingsForm;
        // Somebody changed something else: that stays, and this is saved beside it. If it was the same field, the Save bar asks.
        if (untouched(now, from)) answer = await put(now);
        else setForm(now);
      }
    }
    if (!answer.ok) refuse(answer.issues ?? [], answer.reason === "changed" ? "the project was changed elsewhere" : (answer.error ?? "the dashboard gave no reason").replace(/\.$/, ""));
    setWrong({});
    setForm(answer as SavedProjectSettings);
    for (const warning of answer.warnings ?? []) toast(warning);
    return draftOf(answer as SavedProjectSettings);
  }

  const stored = draftOf(form);
  const { values, set, dirty, theirs, discard, bar } = useDraft(stored, NAMES, save, { keep: typedFor(project.key) });
  const change = (name: keyof Draft, value: string) => {
    setWrong(({ [name]: _, ...rest }) => rest);
    set(name, value);
  };
  /** The label of a field says that it holds something unsaved. */
  const field = (name: keyof Draft, label: string) => ({ label: values[name] === stored[name] ? label : <>{label} <span data-part="changed">Changed</span></>, error: wrong[name] });
  const text = (name: keyof Draft) => ({ value: values[name], onChange: (e: { target: { value: string } }) => change(name, e.target.value) });
  const may = (name: string) => form.editable.includes(name);
  const file = form.kind === "file";
  // The file of the project is damaged: what is read in its place was not written by anybody, so there is nothing to choose between.
  const locked = !form.editable.length && dirty && bar.state !== "saving";
  const typed = (Object.keys(NAMES) as (keyof Draft)[]).filter((name) => values[name] !== stored[name]).map((name) => NAMES[name]).join(", ");
  const { aliases } = form.values;
  const tabs = first.map(({ id, name }) => ({ value: id, label: name }));

  return (
    <div className="dodd-project-settings">
      <div data-part="column">
        {hint ? <p data-part="hint">{hint}</p> : null}
        <FormSection title="Identity">
          <FormRow>
            <Field label="Key" help="The key cannot change"><TextField value={project.key} readOnly mono /></Field>
            <Field {...field("name", "Name")} help={may("name") ? undefined : "It can't change now"}><TextField {...text("name")} maxLength={80} readOnly={!may("name")} /></Field>
          </FormRow>
          <SavedNow show={!locked && theirs.includes("name")} label="The name as it is saved now" text={stored.name} />
          <Field {...field("description", "Description")}><Textarea {...text("description")} maxLength={file ? 4000 : 500} readOnly={!may("description")} /></Field>
          <SavedNow show={!locked && theirs.includes("description")} label="The description as it is saved now" text={stored.description} />
          {may("aliases") ? (
            <Field {...field("alias", "Add another name")} help={`Tasks filed under another name are its tasks, too.${aliases.length ? ` So far: ${aliases.join(", ")}.` : ""} A saved name stays.`}><TextField {...text("alias")} maxLength={120} /></Field>
          ) : aliases.length ? <Field label="Other names" help="They can't change now"><TextField value={aliases.join(", ")} readOnly /></Field> : null}
        </FormSection>

        {may("status") ? (
          <FormSection title="Lifecycle">
            <Field {...field("status", "Status")} help={EFFECT[values.status]}><Select options={STATUS} value={values.status} onValueChange={(v) => change("status", v)} /></Field>
          </FormSection>
        ) : null}

        <FormSection title="Branding">
          <FormRow>
            {may("logo") ? <LogoField {...field("logo", "Logo")} value={values.logo} href={form.logo?.href ?? null} unread={view.partial.find((p) => p.name === "The logo")?.reason} onChange={(v) => change("logo", v)} onRefuse={(why) => setWrong((was) => ({ ...was, logo: why }))} /> : null}
            <Field {...field("color", "Colour")} help="For marks and lines on the pages of this project"><ColourField value={values.color} onValueChange={(v) => change("color", v)} disabled={!may("color")} /></Field>
          </FormRow>
          {unused.map((why) => <p key={why} data-part="trouble">{why}</p>)}
        </FormSection>

        {may("defaultTab") ? (
          <FormSection title="Presentation">
            <Field {...field("defaultTab", "Default tab")} help="The project opens with it">
              <Select options={tabs.some((t) => t.value === values.defaultTab) ? tabs : [{ value: values.defaultTab, label: values.defaultTab === "settings" ? "Settings (the project opens with Overview)" : `${values.defaultTab} (not there now)` }, ...tabs]} value={values.defaultTab} onValueChange={(v) => change("defaultTab", v)} />
            </Field>
            <dl data-part="shown">
              <dt>Widgets shown</dt>
              <dd>{widgets.join(", ") || "None"}</dd>
              <dd data-part="note">Change these in the project file</dd>
            </dl>
          </FormSection>
        ) : null}

        {file ? <Places form={form} /> : <Folders project={project} folders={form.folders ?? []} onSaved={setForm} />}
        {access ? (
          <section id="pj-access" className="dodd-pj-access dodd-focus" aria-label="App access" tabIndex={-1}>
            <AppAccess project={project} access={access} />
            <ToAnchor id="pj-access" />
          </section>
        ) : null}
        {removal ? <RemoveProject project={project} removal={removal} aliases={aliases} /> : null}
      </div>
      <DraftBar
        bar={{
          ...bar, saveLabel: "Save changes",
          ...(locked ? { state: "conflict", message: "This can't be saved until the project file is repaired", change: `Unsaved: ${typed}`, warns: false, onKeep: undefined } : {}),
          onDiscard: () => { setWrong({}); (locked ? discard : bar.onDiscard)?.(); },
        }}
      />
    </div>
  );
}
