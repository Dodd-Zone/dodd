"use client";

// The Investigations workbench detail pane. TOP: a "Superseded" banner when the
// README names a newer item, then the editable TRIAGE controls (status, pin,
// linked tickets, "Mark reviewed", a save state). BELOW:
// the rendered markdown body (symptom / candidate causes / evidence /
// resolution), read-only here; the prose is edited in VS Code. The footer has
// Copy file path, Edit in VS Code and Open in Library (frame 0184).
//
// Triage is the README's own frontmatter (status / pinned / last_reviewed /
// linked); the triage route edits just those keys. Edits are optimistic: the
// control reflects the change immediately, POSTs to
// /api/investigations/[slug]/triage, then onTriaged() refetches list + detail so
// a status/pin change reorders the list. On error we surface a line and the
// refetch reconciles back to truth.

import Link from "next/link";
import { useCallback, useState } from "react";
import type { ReactNode } from "react";
import { setInvestigationTriage } from "@/lib/api-client";
import type { InvestigationDetail, InvestigationTriage, TriageStatus, RenderExtras } from "@/lib/types";

// Fields the detail route adds beyond the shared client type in lib/types.ts.
// Optional so an older server response still renders.
interface SupersededTarget {
  raw: string;
  label: string;
  kind: "investigation" | "library" | "unresolved";
  slug: string | null;
  href: string | null;
}
type DetailWithExtras = InvestigationDetail & {
  supersededBy?: SupersededTarget | null;
  legacyTriage?: boolean;
};

const STATUSES: TriageStatus[] = ["open", "active", "resolved"];

// vscode://file/<abs path> — VS Code's documented file deep link. On Windows the
// absolute path needs forward slashes and no drive-letter mangling.
function vscodeLink(absPath: string): string {
  const normalized = absPath.replace(/\\/g, "/");
  return `vscode://file/${normalized}`;
}

export function InvestigationDetailPane({
  detail,
  onTriaged,
  onOpenInvestigation,
}: {
  detail: DetailWithExtras;
  onTriaged: () => void;
  onOpenInvestigation?: (slug: string) => void;
}) {
  // Optimistic mirror of the triage row; reconciled by the parent's refetch.
  const [triage, setTriage] = useState<InvestigationTriage>(detail.triage);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [newTicket, setNewTicket] = useState("");
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);

  // Re-sync local optimistic state when the parent hands us a different slug, or
  // the same slug with a different triage row (a refetch after a write here, or
  // a move on the board while this item is open).
  const slug = detail.slug;
  const [lastSlug, setLastSlug] = useState(slug);
  const triageKey = JSON.stringify(detail.triage);
  const [lastTriageKey, setLastTriageKey] = useState(triageKey);
  if (slug !== lastSlug) {
    setLastSlug(slug);
    setLastTriageKey(triageKey);
    setTriage(detail.triage);
    setActionError(null);
    setNewTicket("");
  } else if (triageKey !== lastTriageKey && !busy) {
    setLastTriageKey(triageKey);
    setTriage(detail.triage);
  }

  const patch = useCallback(
    async (next: Partial<InvestigationTriage>) => {
      const prev = triage;
      const optimistic = { ...triage, ...next };
      setTriage(optimistic);
      setBusy(true);
      setSaved(false);
      setActionError(null);
      try {
        const merged = await setInvestigationTriage(slug, {
          status: next.status,
          pinned: next.pinned,
          lastReviewed: next.lastReviewed,
          linked: next.linked,
        });
        setTriage(merged);
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
        onTriaged(); // reorders list (pin/status) + refetches detail
      } catch (e) {
        setTriage(prev); // revert
        setActionError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [triage, slug, onTriaged],
  );

  const setStatus = (s: TriageStatus) => patch({ status: s });
  const togglePin = () => patch({ pinned: !triage.pinned });
  const markReviewed = () => patch({ lastReviewed: new Date().toISOString() });

  const addTicket = () => {
    const t = newTicket.trim();
    if (!t || triage.linked.includes(t)) {
      setNewTicket("");
      return;
    }
    setNewTicket("");
    patch({ linked: [...triage.linked, t] });
  };
  const removeTicket = (t: string) => patch({ linked: triage.linked.filter((x) => x !== t) });

  function copyPath() {
    navigator.clipboard.writeText(detail.absPath);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  }

  const reviewedLabel = triage.lastReviewed
    ? new Date(triage.lastReviewed).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "never";

  return (
    <div className="inv-detail">
      {detail.supersededBy && (
        <SupersededBanner target={detail.supersededBy} onOpenInvestigation={onOpenInvestigation} />
      )}

      {/* ---------- triage toolbar (the writable layer) ---------- */}
      <div className="inv-triage">
        <div className="inv-triage-row">
          <span className="inv-triage-label">Status</span>
          <div className="inv-status-group">
            {STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                className={`inv-status-btn ${triage.status === s ? "active" : ""}`}
                onClick={() => setStatus(s)}
                disabled={busy}
              >
                {s}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`inv-pin-btn ${triage.pinned ? "on" : ""}`}
            onClick={togglePin}
            disabled={busy}
            aria-pressed={triage.pinned}
            title={triage.pinned ? "Pinned — click to unpin" : "Pin to top"}
          >
            {triage.pinned ? "★ Pinned" : "☆ Pin"}
          </button>
          <span className="inv-save" role="status" data-state={busy ? "saving" : saved ? "saved" : undefined}>
            {busy ? "Saving…" : saved ? "Saved" : ""}
          </span>
        </div>

        <div className="inv-triage-row">
          <span className="inv-triage-label">Linked</span>
          <div className="inv-linked">
            {triage.linked.length === 0 && <span className="soft" style={{ fontSize: 12 }}>none</span>}
            {triage.linked.map((t) => (
              <span key={t} className="inv-ticket">
                {t}
                <button
                  type="button"
                  className="inv-ticket-x"
                  onClick={() => removeTicket(t)}
                  disabled={busy}
                  title="remove"
                >
                  ×
                </button>
              </span>
            ))}
            <input
              className="inv-ticket-input mono"
              placeholder="add ticket…"
              value={newTicket}
              onChange={(e) => setNewTicket(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addTicket();
                }
              }}
            />
          </div>
        </div>

        <div className="inv-triage-row">
          <span className="inv-triage-label">Reviewed</span>
          <span className="mono soft" style={{ fontSize: 12 }}>{reviewedLabel}</span>
          <button type="button" className="btn tiny secondary" onClick={markReviewed} disabled={busy}>
            Mark reviewed
          </button>
        </div>

        {detail.legacyTriage && (
          <div className="inv-triage-note mono">
            status comes from the legacy <strong>_triage.json</strong>; changing it here writes it into the README
          </div>
        )}
        <p className="inv-path">
          <span>Read-only here · edit it in your editor</span>
          <code className="mono" title={detail.absPath}>{detail.relPath}</code>
        </p>
        {actionError && <div className="pulse-error mono" role="alert">{actionError}</div>}
      </div>

      {/* ---------- rendered markdown (read-only content) ---------- */}
      <div className="inv-body">
        <article className="markdown" dangerouslySetInnerHTML={{ __html: detail.html }} />
        <InvestigationBacklinks extras={detail.extras} />
      </div>

      <div className="inv-foot">
        <button type="button" className="btn tiny" onClick={copyPath} title={detail.absPath}>
          {copied ? "Copied!" : "Copy file path"}
        </button>
        <a className="btn tiny" href={vscodeLink(detail.absPath)} title="Open the README in VS Code">
          Edit in VS Code
        </a>
        <Link className="btn tiny" href={`/library?item=${encodeURIComponent(detail.id)}`}>
          Open in Library
        </Link>
      </div>
    </div>
  );
}

// A quiet note above the triage controls: this write-up was replaced. An
// investigation target opens in place (and keeps a real href for a new tab); a
// Library target links to the reader; an unresolved name is shown as written.
function SupersededBanner({
  target,
  onOpenInvestigation,
}: {
  target: SupersededTarget;
  onOpenInvestigation?: (slug: string) => void;
}) {
  let link: ReactNode = <span className="inv-superseded-target">{target.label}</span>;
  if (target.href) {
    const investigationSlug = target.kind === "investigation" ? target.slug : null;
    link = (
      <a
        className="inv-superseded-target"
        href={target.href}
        onClick={(e) => {
          if (!investigationSlug || !onOpenInvestigation) return;
          // A modified click is a request for a new tab; leave it to the browser.
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onOpenInvestigation(investigationSlug);
        }}
      >
        {target.label}
      </a>
    );
  }
  return (
    <div className="inv-superseded" role="note">
      <span className="inv-superseded-label">Superseded</span>
      <span className="inv-superseded-text">
        Replaced by {link}
        {target.kind === "unresolved" && <span className="inv-superseded-miss"> (not found)</span>}
      </span>
    </div>
  );
}

function InvestigationBacklinks({ extras }: { extras?: RenderExtras }) {
  const backlinks = extras?.backlinks || [];
  if (backlinks.length === 0) return null;
  return (
    <div className="extras">
      <h3>Linked from ({backlinks.length})</h3>
      <ul className="backlinks-list">
        {backlinks.map((b) => (
          <li key={b.id}>
            <div className="backlink-row">
              <span className="backlink-title" style={{ color: "var(--fg)" }}>{b.title || b.id}</span>
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--fg-soft)" }}>
                {b.date || ""}
              </span>
            </div>
            {b.summary && <div className="backlink-summary">{b.summary}</div>}
          </li>
        ))}
      </ul>
    </div>
  );
}
