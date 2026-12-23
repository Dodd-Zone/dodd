"use client";

// The controls of App access, in the Settings tab (frame 0121): each capability the approved app asks for, nothing ticked, with the
// Grant button, then the grants in force with a Revoke button each. Granting and revoking are the owner's click on this
// page: the request goes to POST /api/projects/<KEY>/app/grants, which refuses anything that is not a
// browser request from this dashboard, so no script in the project's frame can send it. A stale page
// (the app or the grants changed) is refused and nothing is granted. Styles: app/styles/projects.css.

import { useRouter } from "next/navigation";
import { useState } from "react";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { Button } from "@/components/ui/Button";
import { showToast } from "@/components/ui/Toast";
import { KIND_WORD, nextGrant, type AccessRow } from "@/lib/project-access";

type Artifact = { algorithm: "sha256"; digest: string; bytes: number };

export function ProjectAccessForm({ projectKey, artifact, revision, rows, canGrant }: {
  projectKey: string; artifact: Artifact; revision: string | null; rows: AccessRow[]; canGrant: boolean;
}) {
  const router = useRouter();
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ text: string; stale?: boolean } | null>(null);
  const granted = rows.filter((r) => r.granted);
  const requested = rows.filter((r) => !r.granted && r.declared);

  async function send(add: Set<string>, remove: Set<string>, what: string, done: string) {
    setBusy(what);
    setProblem(null);
    try {
      const res = await fetch(`/api/projects/${projectKey}/app/grants`, {
        method: "POST", headers: { "content-type": "application/json" },
        // Clicking the button is the confirmation; the route refuses a request without it.
        body: JSON.stringify({ ...nextGrant(rows, add, remove), artifact, ifRevision: revision, confirmed: true }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setTicked(new Set());
        showToast(done);
        void refreshWhenBack(router);
      } else if (res.status === 409) {
        setProblem({ stale: true, text: "The app or its grants changed since this page loaded, so nothing was changed. Reload to see what it asks for now." });
      } else {
        setProblem({ text: `${String(body.error ?? "The access could not be changed").replace(/\.$/, "")}. Nothing was changed.` });
      }
    } catch {
      setProblem({ text: "The dashboard could not be reached, so nothing was changed." });
    } finally {
      setBusy(null);
    }
  }
  const toggle = (id: string) => setTicked((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const chosen = requested.filter((r) => ticked.has(r.id));

  return (
    <>
      <section className="pj-panel" aria-label="Requested capabilities">
        <header><h2>Requested, not granted ({requested.length})</h2><span>No capability is preselected. A request is not a grant.</span></header>
        {requested.length ? (
          <>
            <ul className="pj-caps">
              {requested.map((r) => (
                <li key={r.id}>
                  <label className="pj-cap-pick">
                    <input type="checkbox" checked={ticked.has(r.id)} disabled={busy !== null || !canGrant} onChange={() => toggle(r.id)} />
                    <span className="pj-cap-main">
                      <span className="pj-cap-name"><b>{r.name}</b> <small>{KIND_WORD[r.kind]}</small></span>
                      <span className="pj-cap-state"><span aria-hidden="true">○</span> Requested · Not granted</span>
                      <span className="pj-cap-effect">{r.effect}</span>
                      {r.earlier ? <span className="pj-cap-note">You granted this for an earlier revision of the app. Tick it to grant it again.</span> : null}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="pj-form-actions pj-access-actions">
              <Button variant="primary" disabled={!chosen.length || busy !== null || !canGrant} onClick={() => send(new Set(chosen.map((r) => r.id)), new Set(), "grant", `Granted ${chosen.length} ${chosen.length === 1 ? "capability" : "capabilities"}`)}>
                {busy === "grant" ? "Granting…" : chosen.length ? `Grant ${chosen.length} selected` : "Grant selected capabilities"}
              </Button>
            </div>
          </>
        ) : (
          <p className="pj-quiet">{rows.length ? "Everything the app asks for is granted." : "The approved app asks for nothing."}</p>
        )}
        {problem ? (
          <p className="pj-problem pj-problem--panel" role="alert">
            {problem.text}
            {problem.stale ? <> <button type="button" className="pj-linkish" onClick={() => { setProblem(null); void refreshWhenBack(router, true); }}>Reload</button></> : null}
          </p>
        ) : null}
      </section>

      <section className="pj-panel" aria-label="Granted capabilities">
        <header><h2>Granted now ({granted.length})</h2><span>Each can be taken back at any time</span></header>
        {granted.length ? (
          <ul className="pj-caps">
            {granted.map((r) => (
              <li key={r.id} data-on={r.on || undefined}>
                <div className="pj-cap-main">
                  <span className="pj-cap-name"><b>{r.name}</b> <small>{KIND_WORD[r.kind]}</small></span>
                  <span className="pj-cap-state" data-on={r.on || undefined}><span aria-hidden="true">{r.on ? "●" : "○"}</span> {r.on ? "On" : "Off"}</span>
                  <p>{r.effect}</p>
                  {r.note ? <p className="pj-cap-note">{r.note}</p> : null}
                </div>
                <Button variant="danger" disabled={busy !== null || !canGrant} aria-label={`Revoke ${r.name}`}
                  onClick={() => send(new Set(), new Set([r.id]), r.id, `Revoked ${r.name}`)}>
                  {busy === r.id ? "Revoking…" : "Revoke"}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="pj-quiet">Nothing is granted, so the app can only show its page.</p>
        )}
      </section>
    </>
  );
}
