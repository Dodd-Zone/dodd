"use client";

// One affected file's path in the update review's file row (D26): the folder part gives way with an ellipsis
// and the file name always shows (a middle ellipsis on one line), the path opens the file in the Library, and
// one button copies the full path on this machine.

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import type { SourcePathProps } from "@/components/library/SourcePath";

export function FilePath({ label, abs, href }: SourcePathProps) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function copy() {
    if (!abs) return;
    setError(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(abs);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      setError("copy failed");
    }
  }
  const cut = label.lastIndexOf("/") + 1;
  const name = (
    <>
      <span className="rv-path-dir">{label.slice(0, cut)}</span>
      <span className="rv-path-name">{label.slice(cut)}</span>
    </>
  );
  return (
    <span className="rv-path" title={abs ?? label}>
      {href ? <a className="rv-path-text" href={href}>{name}</a> : <span className="rv-path-text">{name}</span>}
      {abs ? (
        <button
          type="button"
          className="rv-path-copy"
          aria-label={`Copy ${abs}`}
          title={copied ? "Copied" : "Copy the full path"}
          onClick={copy}
        >
          <Icon name={copied ? "success" : "copy"} size={13} />
        </button>
      ) : null}
      {error ? <span role="status" className="rv-path-error">{error}</span> : null}
    </span>
  );
}
