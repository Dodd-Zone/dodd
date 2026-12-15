// The Settings tab (frame 0119 H5, contract 4.1): the metadata editor, the branding fallbacks and the scope
// the project is wired to. A project without a project.yaml has nothing to edit and says what it needs.
// The form is the client component; the rest is read-only. Server-safe: no hooks.

import Link from "next/link";
import { ProjectSettingsForm } from "@/components/projects/ProjectSettingsForm";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import { ToastRegion } from "@/components/ui/Toast";
import type { Branding } from "@/lib/project-branding";
import type { SettingsValues } from "@/lib/project-settings";
import type { ProjectDetail } from "@/lib/projects-model";

export function ProjectSettings({ project: p, values, tabs, branding }: { project: ProjectDetail; values: SettingsValues | null; tabs: string[]; branding: Branding }) {
  if (!values || !p.revision) {
    return (
      <EmptyBlock title="There is nothing to edit yet" className="pj-empty">
        <code>{p.key}</code> exists only in the task settings. Add <code>content/projects/&lt;name&gt;/project.yaml</code> with this key and a name to edit its identity and branding here.
      </EmptyBlock>
    );
  }
  return (
    <div className="pj-settings">
      <ToastRegion />
      <div className="pj-col">
        <ProjectSettingsForm projectKey={p.key} revision={p.revision} initial={values} tabs={tabs} />
      </div>
      <div className="pj-col">
        {branding.fallbacks.length ? (
          <section className="pj-panel" aria-label="Branding fallbacks">
            <header><h2>Branding fallbacks ({branding.fallbacks.length})</h2><span>The default is used for these fields</span></header>
            <ul className="pj-list">
              {branding.fallbacks.map((f) => (<li key={f.field}><code>{f.field}</code><span>{f.reason}</span></li>))}
            </ul>
          </section>
        ) : null}
        <section className="pj-panel" aria-label="Repository and scope">
          <header><h2>5. Repository and knowledge scope</h2><span>Edited in project.yaml</span></header>
          <dl className="pj-facts pj-facts--panel">
            <dt>Repositories</dt><dd>{p.repos.length ? p.repos.join(", ") : "None"}</dd>
            <dt>Names it answers to</dt><dd>{p.aliases.length ? p.aliases.join(", ") : "None"}</dd>
            <dt>Missions</dt>
            <dd>{p.missions.length ? p.missions.map((m, i) => (<span key={m.slug}>{i ? ", " : ""}<Link href={m.href}>{m.title}</Link></span>)) : "None"}</dd>
          </dl>
        </section>
        <section className="pj-panel" aria-label="Pages and apps">
          <header><h2>6. Integration and trusted actions</h2><span>Read-only</span></header>
          <p className="pj-quiet">
            Mounted reports and trusted apps appear as tabs once they exist. Nothing here grants a page any permission.
            {tabs.includes("app") ? <> Grants and revocations are managed on the <Link href={`/projects/${p.key}?tab=access`}>Access tab</Link>.</> : null}
          </p>
        </section>
      </div>
    </div>
  );
}
