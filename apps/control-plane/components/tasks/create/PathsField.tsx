"use client";

// Several files and folders by their paths. The picker adds one at a time and is then empty again.

import { useRef, useState } from "react";
import { Button, Field, PathPicker } from "@dodd/ui";
import { listFolder, type FsListing } from "@/lib/tasks-client";

export function PathsField({ label, help, error, foldersOnly, value, onChange }: { label: string; help?: string; error?: string; foldersOnly?: boolean; value: readonly string[]; onChange: (paths: string[]) => void }) {
  const [listing, setListing] = useState<FsListing | null>(null);
  const [failed, setFailed] = useState<string>();
  const picker = useRef<HTMLInputElement>(null);
  const asked = useRef(0);
  const browse = async (folder?: string) => {
    const mine = ++asked.current;
    setListing(null);
    setFailed(undefined);
    try {
      const found = await listFolder(folder);
      if (mine === asked.current) setListing(found);
    } catch (err) {
      if (mine === asked.current) setFailed(err instanceof TypeError ? "The dashboard did not answer" : (err as Error).message);
    }
  };
  return (
    <div className="dodd-paths-field">
      <Field label={label} help={help} error={error}>
        <PathPicker
          ref={picker} value="" foldersOnly={foldersOnly} listing={listing} browseError={failed} onBrowse={(folder) => void browse(folder)}
          onValueChange={(path) => { if (path && !value.includes(path)) onChange([...value, path]); }}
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
