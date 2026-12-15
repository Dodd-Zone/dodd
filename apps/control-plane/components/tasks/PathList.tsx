"use client";

// A list of paths on this machine (a task's references, a project's
// directories): each with whether it is a folder or a file, or missing now, a
// copy button and an x, and "Add" to open the path picker. Long paths end in an
// ellipsis; the whole path is in the tooltip.

import { useEffect, useState } from "react";
import { statPaths } from "@/lib/tasks-client";
import { PathPicker } from "@/components/tasks/PathPicker";
import { Icon } from "@/components/ui/Icon";

export function PathList({ paths, onChange, mode = "any", addLabel, pickerTitle, start, max = 50 }: {
  paths: string[];
  onChange: (paths: string[]) => void;
  mode?: "any" | "dir";
  addLabel: string;
  pickerTitle: string;
  /** Where the picker opens (a project's working directory, say). */
  start?: string;
  max?: number;
}) {
  const [kinds, setKinds] = useState<Record<string, "dir" | "file" | "missing" | "outside">>({});
  const [picking, setPicking] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const key = paths.join("\n");

  useEffect(() => {
    if (!key) return;
    let live = true;
    statPaths(key.split("\n"))
      .then((r) => live && setKinds(r.kinds))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [key]);

  return (
    <div className="tk-paths">
      {paths.length ? (
        <ul>
          {paths.map((p) => {
            const kind = kinds[p];
            return (
              <li key={p} data-missing={kind === "missing" || undefined}>
                <Icon name={kind === "file" ? "file" : kind === "missing" ? "warning" : "folder"} size={14} />
                <span className="tk-path-text" title={kind === "missing" ? `${p} (not found on this machine)` : kind === "outside" ? `${p} (outside the folders Dodd can look at)` : p}>{p}</span>
                <button
                  type="button"
                  className="ts-icon"
                  aria-label={`Copy ${p}`}
                  title={copied === p ? "Copied" : "Copy the path"}
                  onClick={() => {
                    void navigator.clipboard?.writeText(p).then(() => {
                      setCopied(p);
                      setTimeout(() => setCopied(null), 1200);
                    });
                  }}
                >
                  <Icon name={copied === p ? "success" : "copy"} size={14} />
                </button>
                <button type="button" className="ts-icon" data-tone="danger" aria-label={`Remove ${p}`} title="Remove" onClick={() => onChange(paths.filter((x) => x !== p))}>
                  <Icon name="x" size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {paths.length < max ? (
        <button type="button" className="abtn tk-paths-add" onClick={() => setPicking(true)}>
          <Icon name="plus" size={14} /> {addLabel}
        </button>
      ) : null}
      {picking ? (
        <PathPicker
          title={pickerTitle}
          mode={mode}
          multiple={max > 1}
          start={start}
          onClose={() => setPicking(false)}
          onPick={(picked) => {
            setPicking(false);
            const next = max === 1 ? picked.slice(0, 1) : [...paths, ...picked.filter((p) => !paths.includes(p))].slice(0, max);
            onChange(next);
          }}
        />
      ) : null}
    </div>
  );
}
