// StatusTag (Carbon kit v0.53, frames 0002 and 0113; DESIGN.md "Components"):
// a square tag with a tint fill, no border, a glyph and a mono 12px word.
// Colour is never the only signal: the glyph and the word carry the state.
// Server-safe (no hooks). Styles: app/styles/components.css (.c-tag).
//
//   todo       neutral          Todo, Open, Ready, Draft
//   doing      blue             Doing, Running, In progress, Active
//   blocked    coral            Blocked, Failed
//   waiting    amber            Waiting, Late, Needs you
//   done       emerald          Done, Applied, Approved
//   protected  violet           Protected knowledge
//   off        muted outline    Off, Disabled, Skipped

import type { ReactNode } from "react";

export type TagTone = "todo" | "doing" | "blocked" | "waiting" | "done" | "protected" | "off";

export const TAG_GLYPH: Record<TagTone, string> = {
  todo: "○",
  doing: "◐",
  blocked: "⊘",
  waiting: "◷",
  done: "✓",
  protected: "◆",
  off: "–",
};

const WORDS: [TagTone, RegExp][] = [
  ["blocked", /^(blocked|failed|failing|error|critical|refused|declined)$/],
  ["waiting", /^(waiting|late|overdue|attention|needs[- ]you|degraded|on[- ]hold|pending|stale|partial)$/],
  ["doing", /^(doing|running|in[- ]progress|active|live|started)$/],
  ["done", /^(done|applied|approved|complete|completed|ok|success|succeeded|merged|current)$/],
  ["protected", /^(protected)$/],
  ["off", /^(off|disabled|skipped|never[- ]run|archived|cancelled|canceled)$/],
  ["todo", /^(todo|to do|open|ready|draft|new|queued|planned)$/],
];

/** The tone for a status word ("Running", "on-hold", "Failed"); unknown words are neutral. */
export function tagTone(word: string | null | undefined): TagTone {
  const w = String(word ?? "").trim().toLowerCase();
  for (const [tone, re] of WORDS) if (re.test(w)) return tone;
  return "todo";
}

export function StatusTag({
  tone,
  children,
  glyph,
  title,
  className,
}: {
  /** Defaults to the tone of the word when `children` is a string. */
  tone?: TagTone;
  children: ReactNode;
  /** Replaces the tone's glyph ("△" for Needs you); `false` for none. */
  glyph?: string | false;
  title?: string;
  className?: string;
}) {
  const t = tone ?? (typeof children === "string" ? tagTone(children) : "todo");
  const g = glyph === false ? null : (glyph ?? TAG_GLYPH[t]);
  return (
    <span className={["c-tag", className ?? ""].filter(Boolean).join(" ")} data-tone={t} title={title}>
      {g ? (
        <span className="c-tag-glyph" aria-hidden="true">
          {g}
        </span>
      ) : null}
      <span className="c-tag-word">{children}</span>
    </span>
  );
}
