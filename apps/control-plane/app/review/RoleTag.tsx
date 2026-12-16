// A review status as the kit's status tag (components.css `.c-tag`: a tint, no border, a glyph and a short
// mono word). Review's colour roles map onto the kit's tones. Server-safe.
import React from "react";
import type { ReviewRole } from "@/lib/review-state";
import { TAG_GLYPH, type TagTone } from "@/components/ui/StatusTag";

const TONE: Record<ReviewRole, TagTone> = { info: "doing", warn: "waiting", danger: "blocked", ok: "done", muted: "todo" };

/** One status vocabulary (DS13, v0.61 S4): an item that waits on you (Pending, a Decision request) is amber ◷; a proposal not yet
 *  decided (New, Changed, Removed, Restore) is to do (○). Nothing here is in progress, so none of it is blue. */
const WORD_TONE: [RegExp, TagTone][] = [
  [/^(pending|decision)\b/i, "waiting"],
  [/^(new|change|changed|removal|removed|restore)\b/i, "todo"],
];

export function RoleTag({ role, glyph, word, title }: { role: ReviewRole; glyph: string; word: string; title?: string }) {
  const byWord = role === "info" ? WORD_TONE.find(([re]) => re.test(word))?.[1] : undefined;
  const tone = byWord ?? TONE[role];
  return (
    <span className="c-tag rv-status" data-tone={tone} data-role={role} title={title}>
      <span className="c-tag-glyph" aria-hidden="true">{byWord ? TAG_GLYPH[byWord] : glyph}</span>
      <span className="c-tag-word">{word}</span>
    </span>
  );
}
