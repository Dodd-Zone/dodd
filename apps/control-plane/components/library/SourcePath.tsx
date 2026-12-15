"use client";

// Where a lesson, a lesson candidate or an idea came from: the path as the queue stores
// it, a button that copies the full path on this machine, one that shows the file in
// Explorer (Finder), and, for a content file, a link that opens it in the Library.
// The Lessons and Proposals pages use it.

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";

export interface SourcePathProps {
  /** What is shown: the content-relative path, or "memory: <file>". */
  label: string;
  /** The full path on this machine (copied, and shown in the file manager); null when it is not a file. */
  abs: string | null;
  /** The Library reader link, for a file under content/. */
  href?: string;
  /** A date or a note after the path. */
  meta?: string | null;
}

export function SourcePath({ label, abs, href, meta }: SourcePathProps) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function copy() {
    if (!abs) return;
    try {
      await navigator.clipboard.writeText(abs);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      setError("copy failed");
    }
  }

  async function reveal() {
    if (!abs) return;
    setError(null);
    const r = await fetch("/api/fs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "reveal", path: abs }) }).catch(() => null);
    if (!r?.ok) setError(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "could not show it");
  }

  return (
    <span className="ll-path">
      {href ? (
        <a className="ll-source" href={href} title={abs ? `Open in the Library: ${abs}` : "Open in the Library"}>
          {label}
        </a>
      ) : (
        <span className="ll-source" title={abs ?? undefined}>
          {label}
        </span>
      )}
      {meta ? <span className="ll-source"> · {meta}</span> : null}
      {abs ? (
        <>
          <button type="button" className="ts-icon" aria-label={`Copy ${abs}`} title={copied ? "Copied" : `Copy the full path: ${abs}`} onClick={copy}>
            <Icon name={copied ? "success" : "copy"} size={13} />
          </button>
          <button type="button" className="ts-icon" aria-label={`Show ${abs} in the file manager`} title="Show in Explorer" onClick={reveal}>
            <Icon name="folder" size={13} />
          </button>
        </>
      ) : null}
      {error ? <span className="ll-error">{error}</span> : null}
    </span>
  );
}
