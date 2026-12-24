// Layout primitives — see app/styles/primitives.css for the reasoning.
//
// The load-bearing detail in this file is that `gap` is REQUIRED on
// Stack and Row. It is not optional with a sensible default,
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

/** Absorbs horizontal slack inside a Row. Preferred over
 *  `margin-left: auto` because it names its intent. */
export function Spacer() {
  return <div className="p-spacer" aria-hidden />;
}
