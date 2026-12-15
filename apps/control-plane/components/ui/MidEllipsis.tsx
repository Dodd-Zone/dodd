// A long path or id cut in the middle (the head shrinks with an ellipsis, the
// last characters always stay), so the part that tells two paths apart is
// still readable. The full text is the title and the accessible name.

export function MidEllipsis({ text, tail = 14, className }: { text: string; tail?: number; className?: string }) {
  if (text.length <= tail * 2) return <span className={["mid", className ?? ""].filter(Boolean).join(" ")} title={text}>{text}</span>;
  return (
    <span className={["mid", className ?? ""].filter(Boolean).join(" ")} title={text} aria-label={text}>
      <span className="mid-head" aria-hidden="true">{text.slice(0, -tail)}</span>
      <span className="mid-tail" aria-hidden="true">{text.slice(-tail)}</span>
    </span>
  );
}
