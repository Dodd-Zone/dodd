"use client";

import { StatusTag, tagTone } from "@/components/ui/StatusTag";

/** A task status id as the word Tasks shows ("todo" is "To do", "doing" is "Doing"). */
function statusWord(status: string): string {
  if (status === "todo") return "To do";
  const w = status.replace(/[-_]+/g, " ");
  return w.charAt(0).toUpperCase() + w.slice(1);
}

export function safeHref(raw: string): string {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f\s]+/g, "");
  if (/^https?:\/\//i.test(cleaned) || cleaned.startsWith("/")) return raw.trim();
  return "#";
}

export function shortLink(u: string): string {
  return u
    .replace(/^https?:\/\/(www\.)?/, "")
    .replace(/^github\.com\//, "")
    .replace(/\/pull\//, "#");
}

export function TaskChip({
  id,
  taskKey,
  title,
  status,
  onSelect,
}: {
  id: string;
  taskKey?: string;
  title?: string;
  status?: string;
  onSelect: (id: string) => void;
}) {
  const display = taskKey ?? id;
  const fullId = taskKey ? `${taskKey} (${id})` : id;
  return (
    <button
      type="button"
      className={`rm-chip ${status ? "" : "rm-chip--missing"}`}
      title={title ? `${fullId}: ${title}` : `${fullId} (not found in content/tasks)`}
      onClick={() => onSelect(id)}
    >
      <span className="rm-chip-key">{display}</span>
      {status ? <StatusTag tone={status === "dropped" ? "off" : tagTone(status)}>{statusWord(status)}</StatusTag> : <span>?</span>}
    </button>
  );
}
