// Typographic primitives — see app/styles/text.css for the roles.
//
// A component chooses a ROLE and optionally a TONE. It does not choose
// a font size, and it cannot: there is no size prop. That is what keeps
// the scale a scale instead of a suggestion.

import type { CSSProperties, ElementType, ReactNode } from "react";

export type TextRole = "display" | "title" | "body" | "meta" | "label" | "mono" | "prose";
export type Tone = "default" | "secondary" | "muted" | "faint" | "ok" | "warn" | "danger" | "accent";

const DEFAULT_TAG: Record<TextRole, ElementType> = {
  display: "h1",
  title: "h2",
  body: "p",
  meta: "span",
  label: "span",
  mono: "span",
  prose: "div",
};

export function Text({
  role = "body",
  tone,
  strong,
  truncate,
  nowrap,
  as,
  className,
  style,
  title,
  children,
}: {
  role?: TextRole;
  tone?: Tone;
  strong?: boolean;
  truncate?: boolean;
  nowrap?: boolean;
  as?: ElementType;
  className?: string;
  style?: CSSProperties;
  /** Native tooltip — worth setting whenever `truncate` is on, so the
   *  full value stays reachable after it is ellipsed. */
  title?: string;
  children?: ReactNode;
}) {
  const Tag = (as || DEFAULT_TAG[role]) as ElementType;
  const cls = [
    `t-${role}`,
    tone && `t-tone-${tone}`,
    strong && "t-strong",
    nowrap && "t-nowrap",
    truncate && "p-truncate",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <Tag className={cls} style={style} title={title}>
      {children}
    </Tag>
  );
}

/** Machine value: id, hash, cron expression, exit code, path.
 *  A separate component rather than `<Text role="mono">` so the
 *  "mono means machine data" rule is visible at the call site and
 *  greppable in review. */
export function Mono({
  tone,
  truncate,
  title,
  children,
}: {
  tone?: Tone;
  truncate?: boolean;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <Text role="mono" tone={tone} truncate={truncate} title={title} as="span">
      {children}
    </Text>
  );
}
