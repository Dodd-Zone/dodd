// A review status as the kit's status tag (components.css `.c-tag`: a tint, no border, a glyph and a short
// mono word). Review's colour roles map onto the kit's tones. Server-safe.
import React from "react";
import type { ReviewRole } from "@/lib/review-state";
import type { PendingReview } from "@dodd/lessons";
import { TAG_GLYPH, type TagTone } from "@/components/ui/StatusTag";

const TONE: Record<ReviewRole, TagTone> = { info: "doing", warn: "waiting", danger: "blocked", ok: "done", muted: "todo" };

/** One status vocabulary (DS13, v0.61 S4): an item that waits on you (Pending, a Decision request) is amber ◷; a proposal not yet
 *  decided (New, Changed, Removed, Restore) is to do (○). Nothing here is in progress, so none of it is blue. */
const WORD_TONE: [RegExp, TagTone][] = [
  [/^(pending|decision)\b/i, "waiting"],
  [/^(new|change|changed|removal|removed|restore)\b/i, "todo"],
];

/** The Lessons review queue's words: New, Changed and Removal are proposals to decide (role info, so RoleTag
 *  draws them as to do, as /review does); a withheld lesson is danger. */
export const LESSON_KIND_WORD: Record<PendingReview["kind"], { word: string; glyph: string; role: ReviewRole }> = {
  new: { word: "New", glyph: "+", role: "info" },
  change: { word: "Changed", glyph: "~", role: "info" },
  removal: { word: "Removal", glyph: "−", role: "info" },
  damaged: { word: "Withheld", glyph: "!", role: "danger" },
  "too-large": { word: "Too large", glyph: "!", role: "danger" },
};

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
