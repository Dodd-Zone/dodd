"use client";

// Pick files and folders on this machine by path: a task's references, a
// project's working directory and the directories it uses. A browser's own
// file picker never tells a page where a file is, so this browses through the
// dashboard (POST /api/fs, names only, nothing is read or uploaded).
//
// The places to start from are on the left; the folder's sub-folders and files
// in the middle (open a folder by its name, tick a box to pick it, or "Pick this
// folder"); a path can also be pasted. "dir" mode offers folders only.

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useModalFocus } from "@/lib/use-modal-focus";
import { listFolder, type FsListing } from "@/lib/tasks-client";
import { Icon } from "@/components/ui/Icon";

export function PathPicker({ title, mode = "any", multiple = true, start, onPick, onClose }: {
  title: string;
  /** any: files and folders; dir: folders only. */
  mode?: "any" | "dir";
  multiple?: boolean;
  /** Folder to open first (else the first place: home). */
  start?: string;
  onPick: (paths: string[]) => void;
  onClose: () => void;
}) {
  const [listing, setListing] = useState<FsListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [filter, setFilter] = useState("");
  const ref = useModalFocus<HTMLDivElement>(true, onClose);

  const go = useCallback(async (p?: string) => {
    setError(null);
    setFilter("");
    try {
      setListing(await listFolder(p));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void go(start).catch(() => undefined);
  }, [go, start]);

  // A start folder that is gone: fall back to the first place, once.
  const [fellBack, setFellBack] = useState(false);
  useEffect(() => {
    if (error && !listing && start && !fellBack) {
      setFellBack(true);
      void go();
    }
  }, [error, listing, start, fellBack, go]);

  const toggle = (p: string) =>
    setPicked((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : multiple ? [...cur, p] : [p]));

  const entries = (listing?.entries ?? []).filter((e) => (mode === "dir" ? e.kind === "dir" : true) && (!filter || e.name.toLowerCase().includes(filter.toLowerCase())));

  // Portalled to <body>: it opens from inside other dialogs, one of them a
  // <form> (the new-project dialog), and its own paste form must not nest.
  return createPortal(
    <div
      ref={ref}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tk-pp-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal tk-pp">
        <div className="capture-header">
          <strong id="tk-pp-title">{title}</strong>
          <button type="button" className="tk-close" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        <div className="tk-pp-body">
          <nav className="tk-pp-places" aria-label="Places">
            {(listing?.places ?? []).map((p) => (
              <button key={p.path} type="button" title={p.path} data-on={listing?.path === p.path || undefined} onClick={() => void go(p.path)}>
                <Icon name="folder" size={14} />
                <span>{p.label}</span>
              </button>
            ))}
          </nav>
          <div className="tk-pp-main">
            <div className="tk-pp-bar">
              <button type="button" className="ts-icon" aria-label="Up one folder" disabled={!listing?.parent} onClick={() => listing?.parent && void go(listing.parent)}>
                <Icon name="chevron" size={15} className="ts-up" />
              </button>
              <code className="tk-pp-path" title={listing?.path}>{listing?.path ?? "…"}</code>
              {listing ? (
                <button type="button" className="abtn" onClick={() => toggle(listing.path)} aria-pressed={picked.includes(listing.path)}>
                  {picked.includes(listing.path) ? "Picked" : "Pick this folder"}
                </button>
              ) : null}
            </div>
            <input className="tk-pp-filter" type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter this folder" aria-label="Filter this folder" />
            {error ? <div className="tk-error" role="alert"><Icon name="error" size={14} />{error}</div> : null}
            <ul className="tk-pp-list" aria-label={listing ? `Contents of ${listing.path}` : "Loading"}>
              {entries.map((e) => (
                <li key={e.path} data-picked={picked.includes(e.path) || undefined}>
                  <input type={multiple ? "checkbox" : "radio"} name="tk-pp-pick" checked={picked.includes(e.path)} onChange={() => toggle(e.path)} aria-label={`Pick ${e.name}`} />
                  {e.kind === "dir" ? (
                    <button type="button" className="tk-pp-name" onClick={() => void go(e.path)} title={`Open ${e.path}`}>
                      <Icon name="folder" size={15} />
                      <span>{e.name}</span>
                    </button>
                  ) : (
                    <button type="button" className="tk-pp-name" data-kind="file" onClick={() => toggle(e.path)} title={e.path}>
                      <Icon name="file" size={15} />
                      <span>{e.name}</span>
                    </button>
                  )}
                </li>
              ))}
              {listing && !entries.length ? <li className="tk-dim">{filter ? "Nothing here matches." : mode === "dir" ? "No sub-folders." : "This folder is empty."}</li> : null}
              {listing?.truncated ? <li className="tk-dim">Only the first 2000 entries are shown; filter or paste a path.</li> : null}
            </ul>
            <form
              className="tk-pp-typed"
              onSubmit={(e) => {
                e.preventDefault();
                // React events bubble through the portal: keep this from submitting the dialog that opened the picker.
                e.stopPropagation();
                const p = typed.trim().replace(/^"(.*)"$/, "$1");
                if (!p) return;
                setTyped("");
                if (!picked.includes(p)) setPicked((cur) => (multiple ? [...cur, p] : [p]));
              }}
            >
              <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="or paste a path, then Enter" aria-label="Paste a path" />
              <button type="button" className="abtn" disabled={!typed.trim()} onClick={() => void go(typed.trim().replace(/^"(.*)"$/, "$1"))}>
                Open
              </button>
            </form>
          </div>
        </div>
        {picked.length ? (
          <ul className="tk-pp-picked" aria-label="Picked">
            {picked.map((p) => (
              <li key={p} className="tk-tag">
                <span className="tk-tag-text" title={p}>{p}</span>
                <button type="button" aria-label={`Unpick ${p}`} onClick={() => toggle(p)}>
                  <Icon name="x" size={12} />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="capture-footer">
          <button type="button" className="abtn" onClick={onClose}>Cancel</button>
          <button type="button" className="abtn abtn--primary" disabled={!picked.length} onClick={() => onPick(picked)}>
            {picked.length > 1 ? `Add ${picked.length}` : "Add"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
