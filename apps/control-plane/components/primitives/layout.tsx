// Layout primitives — see app/styles/primitives.css for the reasoning.
//
// The load-bearing detail in this file is that `gap` is REQUIRED on
// Stack, Row, and Cluster. It is not optional with a sensible default,
// because a default is exactly what the previous UI effectively had
// (zero) and exactly what produced `Invest4`, `Inbound148`, and
// `Daily Briefingnext in 10h`. Making it required moves that class of
// bug from "easy to write" to "does not compile".
//
// These are server-safe: no hooks, no client boundary.

import type { CSSProperties, ElementType, ReactNode } from "react";

/** Steps on the spacing scale in tokens.css. `0` is allowed but must
 *  be written deliberately — it reads as an intentional choice in a
 *  diff, which a missing prop never did. */
export type Gap = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type Align = "start" | "center" | "end" | "baseline" | "stretch";
export type Justify = "start" | "center" | "end" | "between";

function gapVar(gap: Gap): CSSProperties {
  return { ["--p-gap" as string]: gap === 0 ? "0px" : `var(--space-${gap})` };
}

function cx(...parts: Array<string | false | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

interface BaseProps {
  gap: Gap;
  align?: Align;
  justify?: Justify;
  grow?: boolean;
  className?: string;
  style?: CSSProperties;
  as?: ElementType;
  children?: ReactNode;
}

function box(base: string, props: BaseProps) {
  const { gap, align, justify, grow, className, style, as, children, ...rest } = props;
  const Tag = (as || "div") as ElementType;
  return (
    <Tag
      className={cx(
        base,
        align && `p-align-${align}`,
        justify && `p-justify-${justify}`,
        grow && "p-grow",
        className,
      )}
      style={{ ...gapVar(gap), ...style }}
      {...rest}
    >
      {children}
    </Tag>
  );
}

/** Vertical flow. */
export function Stack(props: BaseProps) {
  return box("p-stack", props);
}

/** Horizontal flow on one line. Children that must not be squeezed
 *  should carry `Shrink0`; the one that absorbs slack carries `grow`. */
export function Row(props: BaseProps) {
  return box("p-row", props);
}

/** Horizontal flow that wraps — chips, tag lists, filter bars. */
export function Cluster(props: BaseProps) {
  return box("p-cluster", props);
}

/** Fluid grid. `min` is the narrowest a column may get before the
 *  grid drops one; it never reserves a column for content that is
 *  not there. */
export function Grid({
  gap = 6,
  min = 280,
  className,
  style,
  children,
}: {
  gap?: Gap;
  min?: number;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}) {
  return (
    <div
      className={cx("p-grid", className)}
      style={{ ...gapVar(gap), ["--p-min" as string]: `${min}px`, ...style }}
    >
      {children}
    </div>
  );
}

/** Sections flowed into packing columns.
 *
 *  Preferred over <Grid> for a page of variable-height sections. A grid
 *  reserves a cell per item, so a partial final row renders as visible
 *  holes; columns flow into whatever space is free and keep the bottom
 *  edge even. `col` is the target column width, not a count — the number
 *  of columns follows the viewport. */
export function Columns({
  gap = 8,
  col = 380,
  className,
  children,
}: {
  gap?: Gap;
  col?: number;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={cx("p-columns", className)}
      style={{ ...gapVar(gap), ["--p-col" as string]: `${col}px` }}
    >
      {children}
    </div>
  );
}

/** Absorbs horizontal slack inside a Row. Preferred over
 *  `margin-left: auto` because it names its intent. */
export function Spacer() {
  return <div className="p-spacer" aria-hidden />;
}

/** Hairline separator — this design's main grouping device. */
export function Rule({ vertical = false }: { vertical?: boolean }) {
  return <div className={vertical ? "p-rule-v" : "p-rule"} role="separator" />;
}

/** Opt-in single-line truncation. */
export function Truncate({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx("p-truncate", className)}>{children}</span>;
}
