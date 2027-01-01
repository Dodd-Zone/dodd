"use client";

// Several files and folders by their paths. The picker adds one at a time and is then empty again.

import { useRef, useState } from "react";
import { Button, Field, PathPicker } from "@dodd/ui";
import { whyNot } from "@/components/page/away";
import { listFolder, type FsListing } from "@/lib/tasks-client";

export function PathsField({ label, help, error, foldersOnly, value, draft, onDrop, onAgain, onChange }: {
  label: string; help?: string; error?: string; foldersOnly?: boolean; value: readonly string[];
  /** A path that was chosen and not saved: it stays in the field. `onDrop`: the field was emptied. */
  draft?: string; onDrop?: () => void;
  /** A path was chosen that `value` has already; without this the field says so. For a list that may be older than what is stored. */
  onAgain?: (path: string) => void;
  onChange: (paths: string[]) => void;
}) {
  const [listing, setListing] = useState<FsListing | null>(null);
  const [failed, setFailed] = useState<string>();
  /** The path that was chosen though the list has it. */
  const [again, setAgain] = useState<string>();
  const picker = useRef<HTMLInputElement>(null);
  const asked = useRef(0);
  const browse = async (folder?: string) => {
    const mine = ++asked.current;
    setListing(null);
    setFailed(undefined);
    setAgain(undefined);
    try {
      const found = await listFolder(folder);
      if (mine === asked.current) setListing(found);
    } catch (err) {
      if (mine === asked.current) setFailed(whyNot(err));
    }
  };
  return (
    <div className="dodd-paths-field">
      <Field label={label} help={help} error={error ?? (again && value.includes(again) ? `${again} is already in the list` : undefined)}>
        <PathPicker
          ref={picker} value={draft ?? ""} foldersOnly={foldersOnly} listing={listing} browseError={failed} onBrowse={(folder) => void browse(folder)}
          onValueChange={(path) => { if (!path) onDrop?.(); else if (value.includes(path)) (onAgain ?? setAgain)(path); else onChange([...value, path]); }}
        />
      </Field>
      {value.length ? (
        <ul aria-label={label}>
          {value.map((path) => (
            <li key={path}>
              <code>{path}</code>
              <Button variant="quiet" icon="x" label={`Remove ${path}`} onClick={() => { onChange(value.filter((p) => p !== path)); picker.current?.focus(); }} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
