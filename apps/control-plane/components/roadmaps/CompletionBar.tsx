// The roadmap progress bar: completion only. The filled part is the steps that are done, so an
// untouched roadmap is an empty bar. What the other steps are doing is told by the counts and
// words beside it ("1 doing"), never by more colour in the bar (V60-28).
// Server-safe: no hooks. Styles: app/styles/roadmaps.css.

export function CompletionBar({ done, total, pct }: { done: number; total: number; pct: number }) {
  return (
    <div className="rm-stack" role="img" aria-label={`${done} of ${total} done`}>
      <span className="rm-seg rm-g-done" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}
