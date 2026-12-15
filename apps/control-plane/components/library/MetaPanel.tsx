"use client";

// Reader side panel: the document's frontmatter, where it links, what links
// to it, what it replaces or was replaced by, and the other files of its
// session. Right-hand column when the reader is wide; a "Details" toggle above
// the document when it is narrow (the switch is a container query in
// reader-extras.css, because the reader's width depends on the Library grid,
// not on the viewport).
//
// Frontmatter used to be visible only by opening the file. Rendering it raw
// would trade that for a wall of YAML, so values are shaped for reading: dates
// as dates, lists as chips, long text cut with a way to expand it.

import { useId, useState } from "react";
import { KindDot } from "@/components/ui/Chips";
import { ago, summaryText } from "@/lib/format/display";
import type { BacklinkItem, LinkRef, SourceRef, SupersedeInfo } from "@/lib/render-extras";
import type { RenderExtras } from "@/lib/types";
import { shortDateTime } from "@/lib/format/fixed-date";

export type ReaderExtras = RenderExtras & {
  outgoing?: LinkRef[];
  supersede?: SupersedeInfo;
  sources?: SourceRef[];
  citedBy?: BacklinkItem[];
};

// Shown elsewhere in the reader: title in the document's H1, status in the
// toolbar's status control, the supersede pair resolved into its own section.
// `sources` has its own section (checked citations), so it is not shown as a raw field.
const HIDDEN_KEYS = new Set(["title", "status", "superseded_by", "supersedes", "sources"]);
const LONG_TEXT = 140;
const CHIP_TEXT = 48;

interface MetaPanelProps {
  frontmatter: Record<string, unknown>;
  extras?: ReaderExtras;
  onOpen: (id: string) => void;
  onCaptureBroken: (name: string) => void;
}

export function MetaPanel({ frontmatter, extras, onOpen, onCaptureBroken }: MetaPanelProps) {
  const bodyId = useId();
  const [open, setOpen] = useState(false);

  const fields = Object.entries(frontmatter).filter(
    ([k, v]) => !HIDDEN_KEYS.has(k) && !isEmpty(v)
  );
  const outgoing = extras?.outgoing ?? [];
  const backlinks = extras?.backlinks ?? [];
  const siblings = extras?.siblings ?? [];
  const supersededBy = extras?.supersede?.supersededBy ?? [];
  const supersedes = extras?.supersede?.supersedes ?? [];
  const sources = extras?.sources ?? [];
  const citedBy = extras?.citedBy ?? [];

  const counts = [
    outgoing.length && `${outgoing.length} out`,
    backlinks.length && `${backlinks.length} in`,
  ].filter(Boolean);

  return (
    <aside className="meta-panel" aria-label="Document details">
      <button
        type="button"
        className="meta-toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="meta-toggle-caret" aria-hidden="true">{open ? "▾" : "▸"}</span>
        Details
        {counts.length > 0 && <span className="meta-toggle-counts">{counts.join(" · ")}</span>}
      </button>

      <div id={bodyId} className={`meta-body${open ? " open" : ""}`}>
        {fields.length > 0 && (
          <section className="meta-section">
            <h3>Properties</h3>
            <dl className="meta-fields">
              {fields.map(([k, v]) => (
                <div className="meta-field" key={k}>
                  <dt>{k.replace(/[_-]+/g, " ")}</dt>
                  <dd>
                    <FieldValue value={v} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        {supersededBy.length > 0 && (
          <RefSection title="Superseded by" refs={supersededBy} onOpen={onOpen} onCaptureBroken={onCaptureBroken} />
        )}
        {supersedes.length > 0 && (
          <RefSection title="Supersedes" refs={supersedes} onOpen={onOpen} onCaptureBroken={onCaptureBroken} />
        )}

        {siblings.length > 0 && (
          <section className="meta-section">
            <h3>In this session folder ({siblings.length})</h3>
            <ul className="meta-links session-siblings-list">
              {siblings.map((s) => (
                <li key={s.id}>
                  <button type="button" className="meta-link session-sibling" onClick={() => onOpen(s.id)}>
                    <span className="meta-link-title mono">{s.filename}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {sources.length > 0 && (
          <section className="meta-section">
            <h3>Sources ({sources.length})</h3>
            <ul className="meta-links">
              {sources.map((s, i) => {
                const tail = [s.lines && `lines ${s.lines}`, s.note].filter(Boolean).join(" · ");
                const title = s.problem ? `${s.label}: ${s.problem}` : s.label;
                return (
                  <li key={`${s.label}:${i}`}>
                    {s.itemId ? (
                      <button type="button" className={`meta-link${s.problem ? " broken" : ""}`} onClick={() => onOpen(s.itemId!)} title={title}>
                        <span className="meta-link-title mono">{s.label}</span>
                        {tail && <span className="meta-link-date">{tail}</span>}
                      </button>
                    ) : s.href ? (
                      <a className="meta-link" href={s.href} target="_blank" rel="noreferrer" title={s.href}>
                        <span className="meta-link-title mono">{s.label}</span>
                      </a>
                    ) : (
                      <span className={`meta-link${s.problem ? " broken" : ""}`} title={title}>
                        <span className="meta-link-title">{s.label}</span>
                        {s.problem ? <span className="meta-link-date">{s.problem}</span> : tail && <span className="meta-link-date">{tail}</span>}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {citedBy.length > 0 && (
          <section className="meta-section">
            <h3>Cited by ({citedBy.length})</h3>
            <ul className="meta-links">
              {citedBy.map((b) => (
                <li key={b.id}>
                  <button type="button" className="meta-link" onClick={() => onOpen(b.id)} title={b.id}>
                    <KindDot kind={b.kind} />
                    <span className="meta-link-title">{b.title || b.id}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <RefSection
          title="Links out"
          refs={outgoing}
          onOpen={onOpen}
          onCaptureBroken={onCaptureBroken}
          empty="No links to other documents."
        />

        <section className="meta-section">
          <h3>Linked from ({backlinks.length})</h3>
          {backlinks.length === 0 ? (
            <p className="meta-empty">Nothing links here yet.</p>
          ) : (
            <ul className="meta-links backlinks-list">
              {backlinks.map((b) => (
                <li key={b.id}>
                  {/* The summary moved here from the list that used to sit
                      under the document; as a tooltip it keeps the panel to
                      one line per link. */}
                  <button
                    type="button"
                    className="meta-link"
                    onClick={() => onOpen(b.id)}
                    title={summaryText(b.summary, 220) || b.id}
                  >
                    <KindDot kind={b.kind} />
                    <span className="meta-link-title">{b.title || b.id}</span>
                    {b.date && <span className="meta-link-date">{String(b.date).slice(0, 10)}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </aside>
  );
}

function RefSection({
  title,
  refs,
  onOpen,
  onCaptureBroken,
  empty,
}: {
  title: string;
  refs: LinkRef[];
  onOpen: (id: string) => void;
  onCaptureBroken: (name: string) => void;
  empty?: string;
}) {
  return (
    <section className="meta-section">
      <h3>
        {title} ({refs.length})
      </h3>
      {refs.length === 0 ? (
        empty && <p className="meta-empty">{empty}</p>
      ) : (
        <ul className="meta-links">
          {refs.map((r) => (
            <li key={r.id ?? `broken:${r.name}`}>
              {r.id ? (
                <button type="button" className="meta-link" onClick={() => onOpen(r.id!)} title={r.id}>
                  {r.kind && <KindDot kind={r.kind} />}
                  <span className="meta-link-title">{r.title}</span>
                  {r.date && <span className="meta-link-date">{r.date.slice(0, 10)}</span>}
                </button>
              ) : (
                <button
                  type="button"
                  className="meta-link broken"
                  onClick={() => onCaptureBroken(r.name)}
                  title={`No document named "${r.name}". Click to capture it.`}
                >
                  <span className="meta-link-title">{r.name}</span>
                  <span className="meta-link-date">missing</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function isEmpty(v: unknown): boolean {
  if (v == null || v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v as object).length === 0;
  return false;
}

// gray-matter turns YAML dates into Date objects and JSON turns those into
// ISO strings, so a plain `date: 2026-05-25` arrives as
// "2026-05-25T00:00:00.000Z". Formatting that through the local timezone would
// show the previous day west of UTC; a midnight-UTC value is a calendar date
// and is cut back to one.
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function formatDate(s: string): { text: string; full: string } | null {
  if (ISO_DATE.test(s)) return { text: s, full: ago(s) };
  if (!ISO_DATETIME.test(s)) return null;
  if (/T00:00(:00(\.0+)?)?(Z|[+-]00:?00)$/.test(s)) {
    const day = s.slice(0, 10);
    return { text: day, full: ago(day) };
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const text = shortDateTime(d);
  return { text, full: `${s} (${ago(d)})` };
}

// YAML reads an unquoted `related: [[a]], [[b]]` as nested arrays; flatten
// so each name is one chip rather than a chip reading "a,b".
function flatten(v: unknown[]): unknown[] {
  return v.flatMap((x) => (Array.isArray(x) ? flatten(x) : [x]));
}

function scalarText(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function FieldValue({ value }: { value: unknown }) {
  if (typeof value === "boolean") return <span className="meta-value">{value ? "yes" : "no"}</span>;
  if (Array.isArray(value)) {
    const items = flatten(value).filter((x) => !isEmpty(x));
    return (
      <span className="meta-chips">
        {items.map((x, i) => {
          const t = scalarText(x);
          return (
            <span className="meta-chip" key={i} title={t.length > CHIP_TEXT ? t : undefined}>
              {t.length > CHIP_TEXT ? `${t.slice(0, CHIP_TEXT - 1)}…` : t}
            </span>
          );
        })}
      </span>
    );
  }
  const text = scalarText(value);
  const date = formatDate(text);
  if (date) {
    return (
      <time className="meta-value" dateTime={text} title={date.full}>
        {date.text}
      </time>
    );
  }
  return <LongText text={text} mono={typeof value === "object"} />;
}

function LongText({ text, mono }: { text: string; mono: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > LONG_TEXT;
  return (
    <span className={`meta-value${mono ? " mono" : ""}`}>
      {long && !expanded ? `${text.slice(0, LONG_TEXT - 1)}…` : text}
      {long && (
        <button type="button" className="meta-more" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "less" : "more"}
        </button>
      )}
    </span>
  );
}
