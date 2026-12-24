"use client";

// App access (`?tab=settings#pj-access`): what the project's approved app asks to do, and the owner's Grant and Revoke for each of it.
// The guard of the plugin (PROJECT_ACCESS_CLICK_RE in lessons-hook.mjs) knows the names of the buttons and the pj-access names of the markup:
// a new name here has to be one that it catches.
// Approving an app grants it nothing. Each press is one question and one request to POST /api/projects/<KEY>/app/grants, which takes only
// the page's own request and refuses one that was read before the app or its grants changed.

import Link from "next/link";
import { useState } from "react";
import { Button, FormSection, InlineAlert, InlineConfirm, LinkButton, Status } from "@dodd/ui";
import { notKnown } from "@/components/page/away";
import { useChange } from "@/components/page/record-context";
import type { TabProject } from "@/lib/pages/project-tab";
import { accessRows, closedApp, nextGrant, type AccessRow } from "@/lib/project-access";
import type { ReadCapabilities } from "@/lib/project-app-api";
import { useNewest } from "@/components/page/use-newest";

/** `waits`: another change is being saved. Without `onSend` it is only shown. */
function Capability({ row, app, version, busy, waits, onSend }: { row: AccessRow; app: string; version: string; busy: boolean; waits: boolean; onSend?: () => void }) {
  const { title, effect, note, granted, earlier } = row;
  const act = granted ? "Revoke access" : "Grant selected capabilities";
  return (
    <li>
      <div data-part="what">
        <b>{title}</b>
        <span>{effect}</span>
        {note ? <span data-part="trouble">{note}</span> : earlier ? <span>You granted this to an earlier version of the app.</span> : null}
      </div>
      <Status kind={granted ? "done" : "todo"} label={granted ? "Granted" : "Not granted"} />
      {onSend ? <InlineConfirm
        question={granted ? `Revoke “${title}”? ${app} can't do it any more.` : `Grant “${title}” to ${app}?`} confirmLabel={act} tone={granted ? "destructive" : "plain"} record={`${granted}:${version}`}
        busy={busy} busyLabel="Saving…" onConfirm={onSend} trigger={<Button variant="secondary" busy={waits} aria-label={`${act}: ${title}`}>{granted ? "Revoke" : act}</Button>}
      /> : null}
    </li>
  );
}

export function AppAccess({ project: { key }, access: read }: { project: TabProject; access: ReadCapabilities }) {
  const { change, busy, error } = useChange();
  const [sent, setSent] = useState("");
  const [access, setAccess] = useNewest(read);
  const { app, revision, storeError, capabilities, earlier } = access;
  const at = `/api/projects/${encodeURIComponent(key)}/app`;
  if (app.status !== "ok") {
    const { words, href } = closedApp(key, app);
    return (
      <FormSection title="App access">
        <p data-part="closed"><span>{words}</span> <LinkButton as={Link} href={href} label="Review" /></p>
      </FormSection>
    );
  }
  const rows = accessRows(capabilities, earlier).filter((r) => r.declared || r.granted);
  const send = (row: AccessRow) => {
    setSent(row.id);
    const none = new Set<string>(), one = new Set([row.id]);
    return change(async () => {
      const res = await fetch(`${at}/grants`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...nextGrant(rows, row.granted ? none : one, row.granted ? one : none), artifact: app.artifact, ifRevision: revision, confirmed: true }),
      }).catch(() => { throw new Error(notKnown("It isn't known whether this was saved.", "The rows show it once Dodd is back.")); });
      if (!res.ok) throw new Error(`Nothing was changed. ${res.status === 409 ? "The app or its access changed meanwhile. This is how it stands now." : String((await res.json().catch(() => ({}))).error ?? "The dashboard gave no reason.")}`);
      // It is saved. If this doesn't arrive, the page reads it by itself.
      const now = await fetch(`${at}/capabilities`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null), () => null).catch(() => null);
      if (now) setAccess(now);
    });
  };
  return (
    <FormSection title="App access" note={rows.length ? `${app.label} asks for these. Each change is saved at once.` : `${app.label} asks for nothing`}>
      {storeError ? <InlineAlert tone="error" text="What the app may do can't be read. Until that is repaired it may do nothing, and nothing can be granted." sources={[{ name: ".dodd/project-grants.json", reason: "It is damaged, or can't be opened." }]} /> : null}
      {error ? <InlineAlert tone="error" text={error} /> : null}
      {rows.length ? (
        <ul data-part="pj-access-list">
          {rows.map((row) => <Capability key={row.id} row={row} app={app.label} version={app.artifact.digest} busy={busy && sent === row.id} waits={busy} onSend={storeError ? undefined : () => void send(row)} />)}
        </ul>
      ) : null}
      <p data-part="nothing">The app sees only this project, and has no network, files or programs of its own. This is version {app.artifact.digest.slice(0, 12)}; a new one has to be granted again.</p>
    </FormSection>
  );
}
