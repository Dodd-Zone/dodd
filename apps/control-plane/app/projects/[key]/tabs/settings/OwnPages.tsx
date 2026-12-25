"use client";

// When the project's own pages are renewed (`?tab=settings#pj-pages`), one row for each page that names its script. It is kept for this
// computer, in .dodd/machine.yaml, so it isn't part of the form above it: each choice is saved at once.

import { useState } from "react";
import { FormSection, InlineAlert, Select } from "@dodd/ui";
import { notKnown } from "@/components/page/away";
import { useChange } from "@/components/page/record-context";
import type { Every } from "@dodd/project-context/page-renew";
import type { TabProject } from "@/lib/pages/project-tab";
import { EVERY } from "@/lib/page-renewal";
import type { PageRow } from "../custom/load";

function Row({ projectKey, page: { id, label, path, every, problem } }: { projectKey: string; page: PageRow }) {
  const { change, busy, error } = useChange();
  /** What was chosen, until the page has read it. */
  const [chosen, setChosen] = useState<Every | null>(null);
  const choose = async (next: Every) => {
    setChosen(next);
    await change(async () => {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectKey)}/pages/${encodeURIComponent(id)}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ every: next, was: every }),
      }).catch(() => { throw new Error(notKnown("It isn't known whether this was saved.", "The row shows it once Dodd is back.")); });
      if (!res.ok) throw new Error(`Nothing was changed. ${res.status === 409 ? "The setting was changed meanwhile. This is how it stands now." : ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "The dashboard gave no reason."}`);
    });
    setChosen(null);
  };
  const value = (busy ? chosen : null) ?? every ?? "";
  return (
    <li>
      <div data-part="what">
        <b>{label}</b>
        <span>{path}</span>
        {problem ? <span data-part="trouble">{problem} Choose again.</span> : null}
      </div>
      <Select aria-label={`Renew ${label}`} options={value ? EVERY : [{ value: "", label: "Choose" }, ...EVERY]} value={value} onValueChange={(v) => { if (v && v !== every && !busy) void choose(v as Every); }} />
      {error ? <InlineAlert tone="error" text={error} /> : null}
    </li>
  );
}

export function OwnPages({ project: { key }, pages }: { project: TabProject; pages: PageRow[] }) {
  return (
    <FormSection title="Own pages" note="When Dodd renews them, on this computer. Each change is saved at once.">
      <ul data-part="pj-access-list">{pages.map((page) => <Row key={page.id} projectKey={key} page={page} />)}</ul>
    </FormSection>
  );
}
