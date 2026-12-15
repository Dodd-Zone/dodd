// Button (Carbon kit v0.53, frames 0002 and 0019; Q89): one look per role, so
// a page never styles its own. 32px high (44px with size "lg" and on a phone).
//
//   primary    emerald fill: the one action on a screen that commits a
//              decision or a write (Approve and apply, Save changes, Create task)
//   open       platinum fill: the primary open action (Process, Try again);
//              Quick capture in the top bar is platinum too
//   secondary  surface fill on a separator border: every other action
//   danger     coral on its tint: decline, remove, stop
//   quiet      no fill or border: dense rows and toolbars
//
// A disabled button can say why (`reason`): the reason is visible text beside
// the button and the button points to it with aria-describedby, so the reason
// is read, not hidden in a tooltip (rule D1: "Too large to show in full").
// Styles: app/styles/components.css. Pinned by scripts/components.selftest.ts.

import { useId, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";

export type ButtonVariant = "primary" | "open" | "secondary" | "danger" | "quiet";

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  variant?: ButtonVariant;
  /** "md" is 32px; "lg" is the 44px phone and primary-action size. */
  size?: "md" | "lg";
  icon?: IconName;
  children: ReactNode;
  /** Why the button is disabled. Shown beside it; only used when `disabled`. */
  reason?: ReactNode;
}

export function Button({ variant = "secondary", size = "md", icon, children, reason, disabled, className, type = "button", ...rest }: ButtonProps) {
  const reasonId = useId();
  const showReason = !!disabled && reason != null && reason !== "";
  const button = (
    <button
      {...rest}
      type={type}
      disabled={disabled}
      className={["c-btn", `c-btn--${variant}`, size === "lg" ? "c-btn--lg" : "", className ?? ""].filter(Boolean).join(" ")}
      aria-describedby={showReason ? [rest["aria-describedby"], reasonId].filter(Boolean).join(" ") : rest["aria-describedby"]}
    >
      {icon ? <Icon name={icon} /> : null}
      <span>{children}</span>
    </button>
  );
  if (!showReason) return button;
  return (
    <span className="c-btn-wrap">
      {button}
      <span id={reasonId} className="c-btn-reason">
        {reason}
      </span>
    </span>
  );
}
