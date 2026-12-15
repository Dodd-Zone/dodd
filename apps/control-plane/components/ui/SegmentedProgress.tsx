// SegmentedProgress (Carbon kit v0.53, frames 0002 and 0020; DESIGN.md "Shape":
// 1px progress segments). One segment per unit in state order (done, active,
// waiting, blocked, then not started); above `max` units the parts are drawn
// in proportion instead, each part at least one segment wide. The bar is an
// image with a sentence for assistive technology; the optional legend repeats
// the counts as mono text. Server-safe. Styles: app/styles/components.css.

export type ProgressTone = "done" | "active" | "waiting" | "blocked";

export interface ProgressPart {
  tone: ProgressTone;
  count: number;
  /** The word for this part in the legend and the sentence (default: Done, Active, Waiting, Blocked). */
  label?: string;
}

const ORDER: ProgressTone[] = ["done", "active", "waiting", "blocked"];
const WORD: Record<ProgressTone, string> = { done: "Done", active: "Active", waiting: "Waiting", blocked: "Blocked" };

/** The segments to draw: [tone or "empty", flex weight]. Exported for the selftest. */
export function progressSegments(parts: ProgressPart[], total: number, max = 24): [ProgressTone | "empty", number][] {
  const sorted = ORDER.flatMap((t) => parts.filter((p) => p.tone === t && p.count > 0));
  const used = sorted.reduce((n, p) => n + p.count, 0);
  const all = Math.max(total, used);
  const empty = all - used;
  if (all <= 0) return [["empty", 1]];
  if (all <= max) {
    const out: [ProgressTone | "empty", number][] = [];
    for (const p of sorted) for (let i = 0; i < p.count; i++) out.push([p.tone, 1]);
    for (let i = 0; i < empty; i++) out.push(["empty", 1]);
    return out;
  }
  const out: [ProgressTone | "empty", number][] = sorted.map((p) => [p.tone, Math.max(1, (p.count / all) * max)]);
  if (empty > 0) out.push(["empty", Math.max(1, (empty / all) * max)]);
  return out;
}

export function SegmentedProgress({
  parts,
  total,
  label,
  legend = false,
  size = "md",
  max = 24,
}: {
  parts: ProgressPart[];
  /** All units, including the ones not started. */
  total: number;
  /** What is counted ("Checkpoints", "Steps"). */
  label: string;
  /** Show the mono counts under the bar ("10 Done 4 Active … 14/20 · 70%"). */
  legend?: boolean;
  size?: "sm" | "md";
  max?: number;
}) {
  const shown = ORDER.flatMap((t) => parts.filter((p) => p.tone === t && p.count > 0));
  const done = shown.filter((p) => p.tone === "done").reduce((n, p) => n + p.count, 0);
  const all = Math.max(total, shown.reduce((n, p) => n + p.count, 0));
  const pct = all ? Math.round((100 * done) / all) : 0;
  const sentence = `${label}: ${done} of ${all} done${shown.filter((p) => p.tone !== "done").map((p) => `, ${p.count} ${(p.label ?? WORD[p.tone]).toLowerCase()}`).join("")}`;
  return (
    <div className="c-prog" data-size={size === "sm" ? "sm" : undefined}>
      <div className="c-prog-bar" role="img" aria-label={sentence}>
        {progressSegments(parts, total, max).map(([tone, w], i) => (
          <span key={i} className="c-prog-seg" data-tone={tone === "empty" ? undefined : tone} style={w === 1 ? undefined : { flexGrow: w }} />
        ))}
      </div>
      {legend ? (
        <ul className="c-prog-legend" aria-hidden="true">
          {shown.map((p) => (
            <li key={p.tone} data-tone={p.tone}>
              {p.count} {p.label ?? WORD[p.tone]}
            </li>
          ))}
          <li data-tone="total">
            {done}/{all} · {pct}%
          </li>
        </ul>
      ) : null}
    </div>
  );
}
