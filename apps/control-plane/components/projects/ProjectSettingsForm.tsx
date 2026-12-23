"use client";

// The editable parts of the Settings tab (frame 0119, contract 4.1): identity, lifecycle, branding and the
// landing tab. Each section saves on its own and sends only what changed to PUT /api/projects/<KEY>. A save
// that finds the file changed since the page loaded (409) or a value the writer refuses (422) says so beside
// the section, and nothing is written. Saving never approves anything: it edits an ordinary file.
// Styles: app/styles/projects.css. The patch is pinned by scripts/project-branding.selftest.ts.

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { useLeaveGuard } from "@/components/shell/leave-guard";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { showToast } from "@/components/ui/Toast";
import { SECTION_KEYS, settingsPatch, type SettingsSection, type SettingsValues } from "@/lib/project-settings";

/** Tab ids the host owns (contract 4.2): never offered as a landing tab. */
const RESERVED_TABS = ["overview", "settings", "access", "app"];
const FONT_CHOICES = ["Space Grotesk", "Inter", "JetBrains Mono", "serif", "sans-serif", "system-ui", "monospace"];

function Panel({ n, title, note, children }: { n: number; title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="pj-panel pj-form" aria-label={title}>
      <header><h2>{n}. {title}</h2>{note ? <span>{note}</span> : null}</header>
      <div className="pj-form-body">{children}</div>
    </section>
  );
}

export function ProjectSettingsForm({ projectKey, revision, initial, tabs }: { projectKey: string; revision: string; initial: SettingsValues; tabs: string[] }) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState(initial);
  const savedRef = useRef(initial);
  savedRef.current = saved;
  const [rev, setRev] = useState(revision);
  const [busy, setBusy] = useState<SettingsSection | null>(null);
  const [problem, setProblem] = useState<{ section: SettingsSection; text: string; stale?: boolean } | null>(null);
  // A refresh after a save (or an edit to the file) brings a new revision: take its values for every field
  // the owner has not touched, and keep what they have typed and not saved.
  useEffect(() => {
    setRev(revision);
    setValues((cur) => Object.fromEntries((Object.keys(cur) as (keyof SettingsValues)[]).map((k) => [k, cur[k] !== savedRef.current[k] ? cur[k] : initial[k]])) as unknown as SettingsValues);
    setSaved(initial);
  }, [revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof SettingsValues>(k: K, v: SettingsValues[K]) => setValues((cur) => ({ ...cur, [k]: v }));

  async function save(section: SettingsSection) {
    const patch = settingsPatch(section, values, saved);
    if (!Object.keys(patch).length) return;
    setBusy(section);
    setProblem(null);
    try {
      const res = await fetch(`/api/projects/${projectKey}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ patch, ifRevision: rev }) });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setRev(body.revision);
        setSaved((cur) => ({ ...cur, ...Object.fromEntries(SECTION_KEYS[section].map((k) => [k, values[k]])) }));
        const warnings: string[] = body.warnings ?? [];
        if (warnings.length) showToast(`Project saved. ${warnings.join(", ")} could not be read and was left alone.`, "warning");
        else showToast("Project saved");
        void refreshWhenBack(router);
      } else if (res.status === 409 && body.reason === "stale") {
        setProblem({ section, stale: true, text: "project.yaml changed since this page loaded, so nothing was saved. Reload to see the current values, then edit again." });
      } else if (res.status === 409 || res.status === 503) {
        // A shadowing alias, a name that waits for an unreadable file, or a held lock: the server's words name it.
        setProblem({ section, text: `${String(body.error ?? "The project could not be saved").replace(/\.$/, "")}. Nothing was saved.` });
      } else if (res.status === 422) {
        // The writer's own words name the cause: a value that would make project.yaml invalid, or another project's broken file.
        setProblem({ section, text: `${String(body.error ?? "The values are not valid.").replace(/\.$/, "")}. Nothing was saved.` });
      } else {
        setProblem({ section, text: body.error ?? "The project could not be saved." });
      }
    } catch {
      setProblem({ section, text: "The dashboard could not be reached, so nothing was saved." });
    } finally {
      setBusy(null);
    }
  }
  const dirty = (section: SettingsSection) => Object.keys(settingsPatch(section, values, saved)).length > 0;
  const typed = (Object.keys(SECTION_KEYS) as SettingsSection[]).filter(dirty);
  useLeaveGuard(typed.length ? typed.join(", ") : null, "tab");
  const actions = (section: SettingsSection, label: string, ok = true) => (
    <div className="pj-form-actions">
      {problem?.section === section ? (
        <p className="pj-problem" role="alert">
          {problem.text}
          {problem.stale ? <> <button type="button" className="pj-linkish" onClick={() => { setProblem(null); void refreshWhenBack(router, true); }}>Reload</button></> : null}
        </p>
      ) : null}
      <Button variant="primary" disabled={!ok || !dirty(section) || busy !== null} onClick={() => save(section)}>
        {busy === section ? "Saving…" : label}
      </Button>
    </div>
  );
  const input = (p: object) => p as React.InputHTMLAttributes<HTMLInputElement>;
  const accentBad = values.accent.trim() !== "" && !/^#[0-9a-fA-F]{6}$/.test(values.accent.trim());
  const fontOptions = (current: string) => [...(current && !FONT_CHOICES.includes(current) ? [current] : []), ...FONT_CHOICES];

  return (
    <>
      <Panel n={1} title="Project identity" note="project.yaml">
        <div className="pj-grid">
          <Field label="Key" hint="Fixed: tasks and links refer to it.">{(p) => <input {...input(p)} value={projectKey} readOnly />}</Field>
          <Field label="Display name" required error={values.name.trim() === "" ? "A project needs a name." : undefined}>
            {(p) => <input {...input(p)} value={values.name} maxLength={80} onChange={(e) => set("name", e.target.value)} />}
          </Field>
          <Field label="Kind" hint="For example software, research or writing.">{(p) => <input {...input(p)} value={values.kind} maxLength={120} onChange={(e) => set("kind", e.target.value)} />}</Field>
        </div>
        <Field label="Purpose">{(p) => <textarea {...p} rows={3} value={values.purpose} maxLength={4000} onChange={(e) => set("purpose", e.target.value)} />}</Field>
        {actions("identity", "Save identity", values.name.trim() !== "")}
      </Panel>
      <Panel n={2} title="Project lifecycle" note="Separate from identity and branding">
        <Field label="Status" hint="A paused or archived project stays listed, with its status.">
          {(p) => (
            <select {...p} value={values.status} onChange={(e) => set("status", e.target.value as SettingsValues["status"])}>
              <option value="active">Active</option><option value="paused">Paused</option><option value="archived">Archived</option>
            </select>
          )}
        </Field>
        {actions("lifecycle", "Save status")}
      </Panel>
      <Panel n={3} title="Branding" note="Dark only; a field that cannot be used falls back alone">
        <div className="pj-grid">
          <Field label="Accent colour" hint="Six-digit hex. Marks and borders on this project’s pages; never text or status colours." error={accentBad ? "Use a colour like #f3b15d." : undefined}>
            {(p) => <input {...input(p)} value={values.accent} placeholder="#f3b15d" maxLength={7} spellCheck={false} onChange={(e) => set("accent", e.target.value)} />}
          </Field>
          <Field label="Logo" hint="A path inside the project folder, such as assets/logo.svg. PNG, JPEG, WebP, GIF or SVG, up to 256 KiB, no links.">
            {(p) => <input {...input(p)} value={values.logo} maxLength={500} spellCheck={false} onChange={(e) => set("logo", e.target.value)} />}
          </Field>
          {([["fontDisplay", "Display font"], ["fontBody", "Body font"], ["fontMono", "Monospace font"]] as const).map(([k, label]) => (
            <Field key={k} label={label} hint="Only fonts the dashboard ships. Nothing is loaded from the project or the network.">
              {(p) => (
                <select {...p} value={values[k]} onChange={(e) => set(k, e.target.value)}>
                  <option value="">Default</option>
                  {fontOptions(values[k]).map((f) => (<option key={f} value={f}>{f}</option>))}
                </select>
              )}
            </Field>
          ))}
        </div>
        {actions("branding", "Save branding", !accentBad)}
      </Panel>
      <Panel n={4} title="Workspace presentation" note="Opening a page never grants it anything">
        <Field label="Open this tab first" hint="Used only when the tab is available; otherwise the Overview opens.">
          {(p) => (
            <select {...p} value={values.defaultTab} onChange={(e) => set("defaultTab", e.target.value)}>
              <option value="">Overview (default)</option>
              {[...new Set([...(values.defaultTab && values.defaultTab !== "overview" ? [values.defaultTab] : []), ...tabs.filter((t) => !RESERVED_TABS.includes(t))])].map((t) => (<option key={t} value={t}>{t}</option>))}
            </select>
          )}
        </Field>
        {actions("landing", "Save landing tab")}
      </Panel>
    </>
  );
}
