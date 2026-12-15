// A review status as the kit's status tag (components.css `.c-tag`: a tint, no border, a glyph and a short
// mono word). Review's colour roles map onto the kit's tones. Server-safe.
import React from "react";
import type { ReviewRole } from "@/lib/review-state";

const TONE: Record<ReviewRole, string> = { info: "doing", warn: "waiting", danger: "blocked", ok: "done", muted: "todo" };

export function RoleTag({ role, glyph, word, title }: { role: ReviewRole; glyph: string; word: string; title?: string }) {
  return (
    <span className="c-tag rv-status" data-tone={TONE[role]} data-role={role} title={title}>
      <span className="c-tag-glyph" aria-hidden="true">{glyph}</span>
      <span className="c-tag-word">{word}</span>
    </span>
  );
}
