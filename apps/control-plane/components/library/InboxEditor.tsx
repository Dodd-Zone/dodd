"use client";

// Editing a note that waits in the Inbox (components/inbox/NotePanel.tsx): its file name, title, properties
// and content, the documents it links to and the ones that link to it.
//
// Links out are [[<id>|<title>]] lines under "## Related" in the content, so
// they are part of the text you save. "Link from" writes into the other
// document at once (POST /api/items/link) and says which file it changes.
// A rename (or a new title) also rewrites the links in the documents that link
// here, so they keep pointing at the note.
// What is typed is kept in the browser until it is saved or discarded (lib/note-draft.ts), so it outlives this form.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, refuseSecondPress } from "@dodd/ui";
import { addLinkFrom, getInboxNote, saveInboxNote } from "@/lib/api-client";
import { KindDot } from "@/components/ui/Chips";
import { ItemPicker } from "@/components/library/ItemPicker";
import { withoutLink, withRelated } from "@/lib/related-text";
import { FIXED, formOf, isTyped, keepNoteDraft, noteDraft, onto, sameText, valueText, type NoteDraft, type Property } from "@/lib/note-draft";
import type { Item, BacklinkItem } from "@/lib/types";
import { askConfirm } from "@/components/shell/AppDialog";
import { mayDiscard } from "@/components/library/use-held-record";

const WIKI = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+))?\]\]/g;

function wikiTo(id: string, title: string): string {
  const label = title.replace(/[\]|\n]/g, " ").trim();
  return `[[${id.replace(/\.md$/i, "")}${label ? `|${label}` : ""}]]`;
}

const COLLIDES = "Not saved: the note changed on the disk meanwhile. Your text is kept. To save it, replace the newer text below.";
const MORE = "Saved. What you typed meanwhile is not saved yet.";
/** Nobody has read the newer text sooner: a press before that was meant for something else. */
const READ_MS = 1000;

/** A field of the form by its name, and where in it the owner was typing. */
export interface FormPlace {
  name: string;
  from?: number | null;
  to?: number | null;
  /** What the form says there. */
  says?: string;
}

export function InboxEditor({
  id,
  version,
  start,
  backlinks,
  onSaved,
  onCancel,
  onLinked,
}: {
  id: string;
  /** Another value: the note has changed since. The form reads it again, unless something was typed. */
  version?: number;
  /** Gets the focus once the form is there. Without it the focus stays where it is. */
  start?: FormPlace;
  /** Not there yet: they are still being read. `null`: they can't be read, which is not the same as none. */
  backlinks?: BacklinkItem[] | null;
  /** `more`: something was typed while it was saved. It is not saved yet, so the form stays, also under a new name. */
  onSaved: (newId: string, more?: FormPlace) => void;
  onCancel: () => void;
  /** After "Link from" wrote into another document: refresh the backlinks. */
  onLinked: () => void;
}) {
  const [draft, setDraft] = useState<NoteDraft | null>(() => noteDraft(id));
  const [loadError, setLoadError] = useState<string | null>(null);
  const change = (patch: Partial<NoteDraft>) => setDraft((d) => d && { ...d, ...patch });
  // Under the name the note has now: a save may have given it another one, and this form is still there for a moment.
  const latest = useRef(draft);
  useLayoutEffect(() => {
    latest.current = draft;
    if (draft) keepNoteDraft(draft.doc.id, draft);
  }, [draft]);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  const form = useRef<HTMLFormElement>(null);
  const first = useRef(start);
  const ready = draft !== null;
  useLayoutEffect(() => {
    if (!ready || !first.current) return;
    const { name, from, to } = first.current;
    first.current = undefined;
    const field = form.current?.elements.namedItem(name);
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
    field.dataset.start = "";
    field.focus();
    if (from != null) field.setSelectionRange(from, to ?? from);
  }, [ready]);
  const [picker, setPicker] = useState<null | "out" | "from">(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(() => (draft?.newer ? COLLIDES : null));
  const [note, setNote] = useState<string | null>(start?.says ?? null);
  /** When the newer text came up. */
  const shown = useRef(-Infinity);

  async function cancel() {
    if (saving) return;
    if (await mayDiscard(id)) onCancel();
  }

  useEffect(() => {
    let live = true;
    if (noteDraft(id)) return;
    getInboxNote(id)
      .then((d) => {
        if (!live) return;
        setDraft((now) => (now && isTyped(now) ? now : formOf(d)));
      })
      .catch((e) => live && setLoadError((e as Error).message));
    return () => {
      live = false;
    };
  }, [id, version]);

  const text = draft?.body ?? "";
  const linksOut = useMemo(() => [...text.matchAll(WIKI)].map((m) => ({ raw: m[0], target: m[1].trim(), label: (m[2] ?? m[1]).trim() })), [text]);

  if (!draft) return loadError ? <div className="ie-error" role="alert">Could not open the note: {loadError}</div> : <div className="placeholder">Opening the note…</div>;
  const { doc, name, title, body, props, newKey, newValue, newer } = draft;

  const renamed = name.trim() !== doc.name;
  const fixed = Object.entries(doc.fields).filter(([k]) => FIXED.has(k) && k !== "title");

  /** The properties with the one that is filled in and not added yet, or why that is none. */
  function allProps(): Property[] | string {
    const key = newKey.trim();
    if (!key) return newValue.trim() ? "The new property has a value and no name. Name it, or clear the value." : props;
    if (!/^[a-z][a-z0-9_-]{0,40}$/i.test(key)) return `"${key}" is not a property name: start with a letter; letters, digits, - and _ only.`;
    if (FIXED.has(key) || props.some((p) => p.key === key)) return `"${key}" is already set.`;
    return [...props, { key, value: newValue }];
  }

  /** `replace`: the owner has seen the newer text and puts the typed one in its place. Without it nothing is written over that text. */
  async function save(replace = false) {
    if (saving || !draft) return;
    if (newer && !replace) return setError(COLLIDES);
    const props = allProps();
    if (typeof props === "string") return setError(`Not saved. ${props}`);
    const sent: NoteDraft = { ...draft, props, newKey: "", newValue: "" };
    setDraft(sent);
    setSaving(true);
    setError(null);
    setNote(null);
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
      // Typing went on while the answer was on its way. A form that was left meanwhile kept that text, or it was discarded.
      const now = here.current ? latest.current : noteDraft(doc.id);
      const next = now && !sameText(now, sent) ? onto(now, out, sent) : null;
      if (next) delete next.newer; // it is saved
      const more = next !== null && isTyped(next);
      keepNoteDraft(doc.id, null);
      if (more) keepNoteDraft(out.id, next);
      if (!here.current) return;
      if (!more) return onSaved(out.id);
      setDraft(next);
      setNote(MORE);
      const at = document.activeElement;
      const field = (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) && at.form === form.current ? at : null;
      onSaved(out.id, { name: field?.name || "body", from: field?.selectionStart, to: field?.selectionEnd, says: MORE });
    } catch (e) {
      const disk = e instanceof TypeError ? null : await getInboxNote(doc.id).catch(() => null);
      const now = latest.current;
      if (here.current && now && disk && disk.mtime !== doc.mtime) {
        const next = onto(now, disk, { name: doc.name, title: doc.title, body: doc.body, props: now.read });
        setDraft(next);
        shown.current = performance.now();
        return setError(next.newer ? COLLIDES : "Not saved: the note changed on the disk meanwhile. Your text is kept, and the rest is that of the newer version. Save again to keep both.");
      }
      // A browser's own words for "no answer" are "Failed to fetch" and the like.
      setError(e instanceof TypeError ? "Not saved: the dashboard did not answer. Your text is still here." : (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function addProp() {
    if (!newKey.trim()) return;
    const added = allProps();
    if (typeof added === "string") return setError(added);
    change({ props: added, newKey: "", newValue: "" });
    setError(null);
  }

  async function linkFrom(it: Item) {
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
      ref={form}
      className="ie"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          if (!e.repeat) void save();
        }
      }}
    >
      <div className="ie-head">
        <span className="ie-title-label">Editing a note</span>
        <div className="ie-actions">
          <button type="button" className="btn tiny secondary" onClick={() => void cancel()} aria-disabled={saving || undefined}>
            Cancel
          </button>
          <button type="submit" className="btn tiny primary" aria-disabled={saving || Boolean(newer) || undefined} onClick={(e) => refuseSecondPress(e.nativeEvent)}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>

      {error ? <div className="ie-error" role="alert">{error}</div> : null}
      {note ? <div className="ie-note" role="status">{note}</div> : null}
      {newer ? (
        <section className="dodd-newer" aria-label="The newer text on the disk">
          <p>Newer text on the disk:</p>
          {newer.map(({ label, value }) => (
            <div key={label} role="group" aria-label={label} tabIndex={0} className="dodd-focus"><strong>{label}</strong>{value}</div>
          ))}
          <Button
            variant="destructive" busy={saving}
            onClick={(e) => {
              refuseSecondPress(e.nativeEvent); // a key that is held down, also from a press that came too soon: the answer may bring another newer text
              if (e.timeStamp - shown.current < READ_MS) return;
              void save(true);
            }}
          >
            Replace it with mine
          </Button>
        </section>
      ) : null}

      <div className="ie-grid">
        <label className="ie-field ie-wide">
          <span>Title</span>
          <input name="title" value={title} onChange={(e) => change({ title: e.target.value })} maxLength={200} required />
        </label>
        <label className="ie-field ie-wide">
          <span>File name</span>
          <span className="ie-name">
            <span className="ie-affix">inbox/</span>
            <input name="name" value={name} onChange={(e) => change({ name: e.target.value })} spellCheck={false} aria-label="File name" />
            <span className="ie-affix">.md</span>
          </span>
          {renamed && !backlinks ? (
            <em className="ie-hint">Links to this note in other documents get the new name.</em>
          ) : renamed && backlinks?.length ? (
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
            <div key={p.key} className="ie-prop" data-prop="">
              <span className="ie-prop-key">{p.key}</span>
              <input
                name={`property:${p.key}`}
                value={p.value}
                aria-label={`${p.key} value`}
                onChange={(e) => change({ props: props.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })}
              />
              <button type="button" className="ie-x" aria-label={`Remove ${p.key}`} title={`Remove ${p.key}`} onClick={() => change({ props: props.filter((_, j) => j !== i) })}>
                ×
              </button>
            </div>
          ))}
          <div className="ie-prop ie-prop-new">
            <input name="new-key" value={newKey} onChange={(e) => change({ newKey: e.target.value })} placeholder="new property" aria-label="New property name" onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addProp())} />
            <input name="new-value" value={newValue} onChange={(e) => change({ newValue: e.target.value })} placeholder="value" aria-label="New property value" onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addProp())} />
            <button type="button" className="btn tiny secondary" onClick={addProp} disabled={!newKey.trim()}>
              Add
            </button>
          </div>
        </div>
      </section>

      <section className="ie-section">
        <h3>Content</h3>
        <textarea
          name="body"
          className="ie-body"
          value={body}
          onChange={(e) => change({ body: e.target.value })}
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
                <button type="button" className="ie-x" aria-label={`Remove the link to ${l.label}`} title="Remove this link from the content" onClick={() => change({ body: withoutLink(body, l.raw) })}>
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
                change({ body: withRelated(body, wikiTo(it.id, it.title)) });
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
          <h3>Linked from{backlinks ? ` (${backlinks.length})` : null}</h3>
          {backlinks === null ? <p className="ie-hint" role="status">The documents that link here can&apos;t be read now.</p> : null}
          <ul className="ie-linklist">
            {backlinks?.map((b) => (
              <li key={b.id}>
                <KindDot kind={b.kind} />
                <span className="ie-link-label">{b.title || b.id}</span>
                <span className="ie-link-id">{b.id}</span>
              </li>
            ))}
          </ul>
          {picker === "from" ? (
            <ItemPicker label="Link from… pick the document that should link here" exclude={[doc.id, ...(backlinks ?? []).map((b) => b.id)]} onClose={() => setPicker(null)} onPick={(it) => void linkFrom(it)} />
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
