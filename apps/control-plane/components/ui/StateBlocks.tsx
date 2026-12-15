// The state kit (frames 0022 U6-R and 0147 K12): one block each for loading,
// empty, error and partial, so a page never words or colours them itself.
//
//   LoadingBlock  a section is still being read
//   EmptyBlock    the read worked and found nothing (quiet; says what would be here)
//   ErrorBlock    the read failed (names the source; coral)
//   PartialBlock  some of it was read, some was not (amber; per-part outcomes)
//
// Every block pairs an icon with a word, so colour is never the only signal,
// and carries its own accessible name. Empty and error stay visibly different
// (the old UI let a failed read look like a real zero). Server-safe: no hooks
// beyond useId. Page-level loading is the shell's PageLoading. Styles:
// app/styles/state-kit.css. Pinned by scripts/state-kit.selftest.ts.

import { useId, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";

export type StateTone = "neutral" | "info" | "ok" | "warn" | "danger";

interface BlockProps {
  /** The chip word beside the icon: "Could not load", "Partial". */
  label: string;
  /** What happened, in one line (the block's accessible name). */
  title: string;
  /** Why, and what the owner can do. Nothing here is generic filler. */
  children?: ReactNode;
  /** Buttons or links; the block never invents an action. */
  actions?: ReactNode;
  className?: string;
  /** The title's element. Default `p`; the error boundaries use `h1` because the page has none. */
  titleAs?: "p" | "h1" | "h2";
}

interface BaseProps extends BlockProps {
  kind: "loading" | "empty" | "error" | "partial";
  tone: StateTone;
  icon: IconName;
  role?: "status" | "alert" | "group";
  busy?: boolean;
  /** Extra content between the explanation and the actions. */
  extra?: ReactNode;
}

function Block({ kind, tone, icon, label, title, children, actions, className, role = "group", busy, extra, titleAs: Title = "p" }: BaseProps) {
  const titleId = useId();
  return (
    <div
      className={["st", className ?? ""].filter(Boolean).join(" ")}
      data-state={kind}
      data-tone={tone}
      role={role}
      aria-labelledby={titleId}
      aria-busy={busy || undefined}
    >
      <div className="st-head">
        <span className="st-chip">
          <Icon name={icon} size={13} />
          {label}
        </span>
        <Title id={titleId} className="st-title">
          {title}
        </Title>
      </div>
      {children ? <div className="st-text">{children}</div> : null}
      {extra}
      {actions ? <div className="st-actions">{actions}</div> : null}
    </div>
  );
}

/** A section still being read: a label, what it is doing, and grey rows of the
 *  height the content will have, so nothing jumps when it arrives. */
export function LoadingBlock({ title = "Loading", detail, rows = 2, className }: { title?: string; detail?: string; rows?: number; className?: string }) {
  const lines = Array.from({ length: Math.max(1, Math.min(rows, 6)) }, (_, i) => (
    <span key={i} className="a-skel" style={{ width: i % 2 ? "70%" : "100%" }} />
  ));
  return (
    <Block kind="loading" tone="info" icon="refresh" label="Loading" title={title} role="status" busy className={className} extra={<div className="st-skel" aria-hidden="true">{lines}</div>}>
      {detail}
    </Block>
  );
}

/** The read worked and there is nothing in it. Say what would be here and, where
 *  there is one, what to do next. "Nothing here" is not copy. */
export function EmptyBlock({ title, children, actions, className }: Omit<BlockProps, "label">) {
  return (
    <Block kind="empty" tone="neutral" icon="info" label="Empty" title={title} actions={actions} className={className}>
      {children}
    </Block>
  );
}

/** The read failed. Name the source that failed and say what is still safe. */
export function ErrorBlock({ title, source, children, actions, className, titleAs, label = "Could not load" }: Omit<BlockProps, "label"> & { source?: string; label?: string }) {
  return (
    <Block kind="error" tone="danger" icon="error" label={label} title={title} titleAs={titleAs} role="alert" actions={actions} className={className}
      extra={source ? <p className="st-source">Source: <code>{source}</code></p> : undefined}>
      {children}
    </Block>
  );
}

export interface PartialItem {
  /** What the outcome is about: a file, a source, a pack. */
  name: string;
  /** The outcome word, said in text: "Written", "Failed (file lock)", "Not attempted". */
  outcome: string;
  tone?: "ok" | "warn" | "danger" | "neutral";
}

const OUTCOME_ICON: Record<NonNullable<PartialItem["tone"]>, IconName> = { ok: "success", warn: "warning", danger: "error", neutral: "info" };

/** Some of it was read and some was not. Lists each part's outcome in words
 *  (never a bare count) so a partial result is not read as a whole one. Coral
 *  when any part failed (frame 0022), amber when parts were only held back. */
export function PartialBlock({ title, items, children, actions, className }: Omit<BlockProps, "label"> & { items?: PartialItem[] }) {
  return (
    <Block kind="partial" tone={items?.some((i) => i.tone === "danger") ? "danger" : "warn"} icon="warning" label="Partial" title={title} role="status" actions={actions} className={className}
      extra={items?.length ? (
        <ul className="st-items">
          {items.map((item) => (
            <li key={item.name} data-tone={item.tone ?? "neutral"}>
              <code>{item.name}</code>
              <span className="st-outcome">
                <Icon name={OUTCOME_ICON[item.tone ?? "neutral"]} size={12} />
                {item.outcome}
              </span>
            </li>
          ))}
        </ul>
      ) : undefined}>
      {children}
    </Block>
  );
}
