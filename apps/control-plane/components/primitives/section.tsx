// Chip — a small pill for a state or a tag, never the loudest thing in a row (styles in app/styles/surfaces.css).

import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";

const CHIP_ICON = { ok: "success", warn: "warning", danger: "error", accent: "info" } as const;

export function Chip({
  tone,
  quiet,
  icon,
  title,
  children,
}: {
  tone?: "ok" | "warn" | "danger" | "accent";
  quiet?: boolean;
  /** Replaces the tone's icon; an untoned chip shows it too. */
  icon?: IconName;
  title?: string;
  children: ReactNode;
}) {
  const shown = icon ?? (tone ? CHIP_ICON[tone] : null);
  return (
    <span className="s-chip" data-tone={tone} data-quiet={quiet ? "true" : undefined} title={title}>
      {shown ? <Icon name={shown} size={13} /> : null}
      {children}
    </span>
  );
}
