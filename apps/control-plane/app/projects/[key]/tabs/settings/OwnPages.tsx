"use client";

// When the project's own pages are renewed (`?tab=settings#pj-pages`), one row for each page that names its script. It is kept for this
// computer, in .dodd/machine.yaml, so it isn't part of the form above it: each choice is saved at once, the minutes with their own Save.

import { useState } from "react";
import { Button, FormSection, InlineAlert, Select, TextField } from "@dodd/ui";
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
  /** The minutes as they are typed; null while nobody changes them. */
  const [typed, setTyped] = useState<string | null>(null);
  const choose = async (next: Every) => {
    setChosen(next);
    if (await change(async () => {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectKey)}/pages/${encodeURIComponent(id)}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ every: next, was: every }),
      }).catch(() => { throw new Error(notKnown("It isn't known whether this was saved.", "The row shows it once Dodd is back.")); });
      if (!res.ok) throw new Error(`Nothing was changed. ${res.status === 409 ? "The setting was changed meanwhile. This is how it stands now." : ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "The dashboard gave no reason."}`);
    })) setTyped(null);
    setChosen(null);
  };
  const now = (busy ? chosen : null) ?? every, minutes = typed ?? (typeof now === "number" ? String(now) : null);
  const value = minutes === null ? (now as "refresh" | "never" | null) ?? "" : "minutes";
  const pick = (v: string) => {
    if (busy || v === value) return;
    setTyped(v === "minutes" ? "60" : null);
    if (v !== "minutes" && v !== every) void choose(v as Every);
  };
  return (
    <li>
      <div data-part="what">
        <b>{label}</b>
        <span>{path}</span>
        {problem ? <span data-part="trouble">{problem} Choose again.</span> : null}
      </div>
      <Select aria-label={`Renew ${label}`} options={value ? EVERY : [{ value: "", label: "Choose" }, ...EVERY]} value={value} onValueChange={(v) => { if (v) pick(v); }} />
      {minutes === null ? null : (
        <form data-part="minutes" onSubmit={(e) => { e.preventDefault(); if (!busy) void choose(/^\d+$/.test(minutes.trim()) ? Number(minutes) : NaN); }}>
          <TextField inputMode="numeric" autoComplete="off" aria-label={`Minutes between two renewals of ${label}`} value={minutes} onChange={(e) => setTyped(e.target.value)} />
          <Button type="submit" variant="secondary" busy={busy}>Save</Button>
        </form>
      )}
      {error ? <InlineAlert tone="error" text={error} /> : null}
    </li>
  );
}

export function OwnPages({ project: { key }, pages }: { project: TabProject; pages: PageRow[] }) {
  return (
    <FormSection title="Own pages" note="When Dodd renews them, on this computer. “Every … minutes” works while Dodd runs, and has its own Save. The other choices are saved at once.">
      <ul data-part="pj-access-list">{pages.map((page) => <Row key={page.id} projectKey={key} page={page} />)}</ul>
    </FormSection>
  );
}
