"use client";

// Editing a brain dump note in the Library: its file name, title, properties
// and content, the documents it links to and the ones that link to it.
//
// Links out are [[<id>|<title>]] lines under "## Related" in the content, so
// they are part of the text you save. "Link from" writes into the other
// document at once (POST /api/items/link) and says which file it changes.
// A rename (or a new title) also rewrites the links in the documents that link
// here, so they keep pointing at the note.

import { useEffect, useMemo, useState } from "react";
import { addLinkFrom, getInboxNote, saveInboxNote, type InboxNoteDoc } from "@/lib/api-client";
import { KindDot } from "@/components/ui/Chips";
import { ItemPicker } from "@/components/library/ItemPicker";
import type { Item, BacklinkItem } from "@/lib/types";
import { askConfirm } from "@/components/shell/AppDialog";

/** Properties set when the note is captured: shown, not edited. */
const FIXED = new Set(["title", "type", "captured"]);
const WIKI = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+))?\]\]/g;

function wikiTo(id: string, title: string): string {
  const label = title.replace(/[\]|\n]/g, " ").trim();
  return `[[${id.replace(/\.md$/i, "")}${label ? `|${label}` : ""}]]`;
}

/** Add "- [[link]]" to the "## Related" list at the end, starting one if needed. */
function withRelated(body: string, link: string): string {
  const text = body.replace(/\s+$/, "");
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^##\s+Related\s*$/i.test(lines[i])) return `${text}\n- ${link}\n`;
    if (/^#{1,2}\s/.test(lines[i])) break;
  }
  return `${text}${text ? "\n\n" : ""}## Related\n\n- ${link}\n`;
}

/** Remove one link: its whole line when it is a list item of its own. */
function withoutLink(body: string, raw: string): string {
  const lines = body.split("\n");
  const i = lines.findIndex((l) => l.includes(raw));
  if (i < 0) return body;
  if (lines[i].trim().replace(/^[-*]\s+/, "") === raw) lines.splice(i, 1);
  else lines[i] = lines[i].replace(raw, "").replace(/\s{2,}/g, " ");
  return lines.join("\n").replace(/## Related\s*$/i, "").replace(/\s+$/, "\n");
}

function valueText(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (v instanceof Date) return v.toISOString();
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

export function InboxEditor({
  id,
  backlinks,
  onSaved,
  onCancel,
  onLinked,
}: {
  id: string;
  backlinks: BacklinkItem[];
  onSaved: (newId: string) => void;
  onCancel: () => void;
  /** After "Link from" wrote into another document: refresh the backlinks. */
  onLinked: () => void;
}) {
  const [doc, setDoc] = useState<InboxNoteDoc | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [props, setProps] = useState<{ key: string; value: string }[]>([]);
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");
  const [picker, setPicker] = useState<null | "out" | "from">(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getInboxNote(id)
      .then((d) => {
        if (!live) return;
        setDoc(d);
        setName(d.name);
        setTitle(d.title);
        setBody(d.body);
        setProps(Object.entries(d.fields).filter(([k]) => !FIXED.has(k)).map(([key, v]) => ({ key, value: valueText(v) })));
      })
      .catch((e) => live && setLoadError((e as Error).message));
    return () => {
      live = false;
    };
  }, [id]);

  const linksOut = useMemo(() => [...body.matchAll(WIKI)].map((m) => ({ raw: m[0], target: m[1].trim(), label: (m[2] ?? m[1]).trim() })), [body]);

  if (loadError) return <div className="ie-error" role="alert">Could not open the note: {loadError}</div>;
  if (!doc) return <div className="placeholder">Opening the note…</div>;

  const renamed = name.trim() !== doc.name;
  const fixed = Object.entries(doc.fields).filter(([k]) => FIXED.has(k) && k !== "title");

  async function save() {
    if (!doc || saving) return;
    setSaving(true);
    setError(null);
    const fields: Record<string, string | null> = {};
    const kept = new Set(props.map((p) => p.key));
    for (const p of props) if (p.key && valueText(doc.fields[p.key]) !== p.value) fields[p.key] = p.value;
    for (const k of Object.keys(doc.fields)) if (!FIXED.has(k) && !kept.has(k)) fields[k] = null;
    try {
      const out = await saveInboxNote({
        id: doc.id,
        ifMtime: doc.mtime,
        ...(renamed ? { name: name.trim() } : {}),
        ...(title.trim() !== doc.title ? { title } : {}),
        ...(body !== doc.body ? { body } : {}),
        ...(Object.keys(fields).length ? { fields } : {}),
      });
      onSaved(out.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function addProp() {
    const key = newKey.trim();
    if (!key) return;
    if (!/^[a-z][a-z0-9_-]{0,40}$/i.test(key)) return setError(`"${key}" is not a property name: start with a letter; letters, digits, - and _ only.`);
    if (FIXED.has(key) || props.some((p) => p.key === key)) return setError(`"${key}" is already set.`);
    setProps([...props, { key, value: newValue }]);
    setNewKey("");
    setNewValue("");
    setError(null);
  }

  async function linkFrom(it: Item) {
    if (!doc) return;
    setPicker(null);
    if (!(await askConfirm(`This changes ${it.id}: a "- [[...]]" line under "## Related".`, { title: `Link this note from "${it.title}"?`, confirmLabel: "Add the link" }))) return;
    try {
      const r = await addLinkFrom(it.id, doc.id);
      setNote(r.added ? `Linked from ${it.title}.` : `${it.title} already links here.`);
      onLinked();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <form
      className="ie"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          void save();
        }
      }}
    >
      <div className="ie-head">
        <span className="ie-title-label">Editing a brain dump note</span>
        <div className="ie-actions">
          <button type="button" className="btn tiny secondary" onClick={onCancel} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn tiny primary" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>

      {error ? <div className="ie-error" role="alert">{error}</div> : null}
      {note ? <div className="ie-note" role="status">{note}</div> : null}

      <div className="ie-grid">
        <label className="ie-field ie-wide">
          <span>Title</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required />
        </label>
        <label className="ie-field ie-wide">
          <span>File name</span>
          <span className="ie-name">
            <span className="ie-affix">inbox/</span>
            <input value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} aria-label="File name" />
            <span className="ie-affix">.md</span>
          </span>
          {renamed && backlinks.length > 0 ? (
            <em className="ie-hint">
              {backlinks.length} document{backlinks.length === 1 ? " links" : "s link"} here; saving updates {backlinks.length === 1 ? "that link" : "those links"} to the new name.
            </em>
          ) : renamed ? (
            <em className="ie-hint">Saved as a slug: lower case, words joined by "-".</em>
          ) : null}
        </label>
      </div>

      <section className="ie-section">
        <h3>Properties</h3>
        <div className="ie-props">
          {fixed.map(([k, v]) => (
            <div key={k} className="ie-prop" data-fixed="true">
              <span className="ie-prop-key">{k}</span>
              <span className="ie-prop-fixed">{valueText(v)}</span>
            </div>
          ))}
          {props.map((p, i) => (
            <div key={p.key} className="ie-prop">
              <span className="ie-prop-key">{p.key}</span>
              <input
                value={p.value}
                aria-label={`${p.key} value`}
                onChange={(e) => setProps(props.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
              />
              <button type="button" className="ie-x" aria-label={`Remove ${p.key}`} title={`Remove ${p.key}`} onClick={() => setProps(props.filter((_, j) => j !== i))}>
                ×
              </button>
            </div>
          ))}
          <div className="ie-prop ie-prop-new">
            <input value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder="new property" aria-label="New property name" onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addProp())} />
            <input value={newValue} onChange={(e) => setNewValue(e.target.value)} placeholder="value" aria-label="New property value" onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addProp())} />
            <button type="button" className="btn tiny secondary" onClick={addProp} disabled={!newKey.trim()}>
              Add
            </button>
          </div>
        </div>
      </section>

      <section className="ie-section">
        <h3>Content</h3>
        <textarea
          className="ie-body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={Math.min(24, Math.max(8, body.split("\n").length + 2))}
          placeholder="Markdown. [[name]] links to another document."
        />
      </section>

      <div className="ie-links">
        <section className="ie-section">
          <h3>Links out ({linksOut.length})</h3>
          <ul className="ie-linklist">
            {linksOut.map((l) => (
              <li key={l.raw}>
                <span className="ie-link-label" title={l.target}>
                  {l.label}
                </span>
                <span className="ie-link-id">{l.target}</span>
                <button type="button" className="ie-x" aria-label={`Remove the link to ${l.label}`} title="Remove this link from the content" onClick={() => setBody(withoutLink(body, l.raw))}>
                  ×
                </button>
              </li>
            ))}
          </ul>
          {picker === "out" ? (
            <ItemPicker
              label="Link to… type a title or path"
              exclude={[doc.id]}
              onClose={() => setPicker(null)}
              onPick={(it) => {
                setBody(withRelated(body, wikiTo(it.id, it.title)));
                setPicker(null);
              }}
            />
          ) : (
            <button type="button" className="btn tiny secondary" onClick={() => setPicker("out")}>
              + Link to…
            </button>
          )}
        </section>

        <section className="ie-section">
          <h3>Linked from ({backlinks.length})</h3>
          <ul className="ie-linklist">
            {backlinks.map((b) => (
              <li key={b.id}>
                <KindDot kind={b.kind} />
                <span className="ie-link-label">{b.title || b.id}</span>
                <span className="ie-link-id">{b.id}</span>
              </li>
            ))}
          </ul>
          {picker === "from" ? (
            <ItemPicker label="Link from… pick the document that should link here" exclude={[doc.id, ...backlinks.map((b) => b.id)]} onClose={() => setPicker(null)} onPick={(it) => void linkFrom(it)} />
          ) : (
            <button type="button" className="btn tiny secondary" onClick={() => setPicker("from")}>
              + Link from…
            </button>
          )}
        </section>
      </div>
    </form>
  );
}
