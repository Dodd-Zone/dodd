// "How this works": a page's explanation, folded under one summary line. The top bar's context line is a short
// mono summary ("15 notes · Inbound is separate"), never a sentence (design-standards 4.1, design review S6); the
// sentence that used to sit there moves into the page here. Server-safe: no hooks. Styles: app/styles/state-kit.css.

import type { ReactNode } from "react";

export function HowThisWorks({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <details className={`st-more st-how ${className ?? ""}`}>
      <summary>How this works</summary>
      <p>{children}</p>
    </details>
  );
}
