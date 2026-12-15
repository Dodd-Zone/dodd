// Section — the standard content container: a TILE on the Mission Board
// (surface, hairline, 14px corners; styles in app/styles/surfaces.css).
//
// Tiles are calm by default so that the one in trouble stands out: an
// attention tile gets an amber edge, a danger tile a red edge and glow.
// A healthy tile and one that never ran must still look different, which
// is what the count, footnote and empty/error states below are for.
//
// Two behaviours here are structural, not stylistic:
//
//  1. The count renders ONLY when state.status === "ready". The old
//     Overview rendered "Open Tickets & PRs 0" as a header badge above
//     three skeleton bars that never resolved. A count is an assertion
//     about data; it cannot be made before the data arrives.
//
//  2. `attention` colours the section rule and nothing else. A section
//     can escalate without resizing, reordering, or acquiring a border,
//     so urgency never costs layout stability.

import type { ReactNode } from "react";
import Link from "next/link";
import { Async, type AsyncState } from "@/components/primitives/async";
import { Row, Spacer, Stack } from "@/components/primitives/layout";
import { Text, type Tone } from "@/components/primitives/text";
import { Icon, type IconName } from "@/components/ui/Icon";
import { EmptyBlock } from "@/components/ui/StateBlocks";

export type Attention = "none" | "warn" | "danger";
type CountTone = "default" | "warn" | "danger" | "accent";

function Skeleton({ rows = 3 }: { rows?: number }) {
  // Widths vary so a loading list reads as a list rather than a block.
  const widths = ["72%", "54%", "63%", "45%", "68%"];
  return (
    <Stack gap={5} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="s-skeleton" style={{ width: widths[i % widths.length] }} />
      ))}
    </Stack>
  );
}

/** Error copy always names the source. "Something went wrong" tells the
 *  user nothing they can act on; "inbound feed unavailable" tells them
 *  which of the six things on the page to distrust. */
function ErrorState({ source, message }: { source: string; message: string }) {
  return (
    <div className="s-error">
      <span>{source} unavailable</span>
      <code>{message}</code>
    </div>
  );
}

export function Section<T>({
  title,
  state,
  count,
  countTone = "default",
  attention = "none",
  action,
  emptyText,
  emptyTitle,
  emptyAction,
  emptyBrief,
  skeletonRows = 3,
  footnote,
  children,
}: {
  title: string;
  state: AsyncState<T>;
  /** Derived from resolved data. Ignored unless the state is ready. */
  count?: (data: T) => number | null;
  countTone?: CountTone;
  attention?: Attention;
  action?: { label: string; href: string };
  /** Required, and required to be specific. Say what would be here and
   *  what the user can do about its absence. "Nothing here" is not an
   *  acceptable value. */
  emptyText: string;
  /** The kit Empty (glyph, one sentence, one action) in place of the plain text; `emptyText` then sits behind a details link. */
  emptyTitle?: string;
  emptyAction?: { label: string; href: string };
  /** A passing check as one quiet line (a check mark and these words); `emptyText` sits behind a details link. */
  emptyBrief?: string;
  skeletonRows?: number;
  /** A meta line under the body, derived from resolved data — where it came
   *  from and how old it is. Shown only when the state is ready. */
  footnote?: (data: T) => { text: string; tone?: Tone } | null;
  children: (data: T) => ReactNode;
}) {
  const resolvedCount = state.status === "ready" && count ? count(state.data) : null;
  const note = state.status === "ready" && footnote ? footnote(state.data) : null;

  return (
    <section className="s-section" data-attention={attention === "none" ? undefined : attention}>
      <header className="s-section-head">
        <Text role="label" as="h2">
          {title}
        </Text>
        {resolvedCount != null && (
          <span className="s-count" data-tone={countTone === "default" ? undefined : countTone}>
            {resolvedCount}
          </span>
        )}
        <Spacer />
        {action && (
          <Link className="s-link" href={action.href}>
            {action.label}
          </Link>
        )}
      </header>

      <div className="s-section-body">
        <Async
          state={state}
          onLoading={() => <Skeleton rows={skeletonRows} />}
          onEmpty={() =>
            emptyTitle ? (
              <EmptyBlock
                title={emptyTitle}
                actions={emptyAction ? <Link href={emptyAction.href} className="c-btn c-btn--secondary"><span>{emptyAction.label}</span></Link> : undefined}
              >
                <details className="st-more">
                  <summary>How this works</summary>
                  <p>{emptyText}</p>
                </details>
              </EmptyBlock>
            ) : emptyBrief ? (
              <div className="s-empty s-empty--ok">
                <span className="s-empty-brief">{emptyBrief}</span>
                <details className="st-more">
                  <summary>Details</summary>
                  <p>{emptyText}</p>
                </details>
              </div>
            ) : (
              <div className="s-empty">{emptyText}</div>
            )
          }
          onError={(err) => <ErrorState source={err.source} message={err.message} />}
        >
          {children}
        </Async>
      </div>
      {note && (
        <footer className="s-section-foot">
          <Text role="meta" tone={note.tone ?? "faint"}>
            {note.text}
          </Text>
        </footer>
      )}
    </section>
  );
}

/** A list of rows with hairlines between them. */
export function Rows({ children }: { children: ReactNode }) {
  return <div className="s-rows">{children}</div>;
}

/** One row. `href` makes it a link, `external` sends it out of the app,
 *  and without either it is inert markup.
 *
 *  Children are laid out by the caller with Row/Spacer, so column
 *  arrangement is a per-list decision rather than a fixed template. The
 *  previous UI used one rigid row template everywhere, which is part of
 *  why a Jira ticket and a calendar invite looked identical.
 *
 *  Deliberately server-safe: no hooks, no handlers. A row that needs
 *  click behaviour belongs in a client component of its own rather than
 *  making every list in the app cross the client boundary. */
export function ListRow({
  href,
  external,
  selected,
  children,
}: {
  href?: string;
  external?: boolean;
  selected?: boolean;
  children: ReactNode;
}) {
  const props = {
    className: "s-row",
    "data-selected": selected ? "true" : undefined,
    "data-interactive": href ? "true" : undefined,
  };
  if (href && external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
        {children}
      </a>
    );
  }
  if (href) {
    return (
      <Link href={href} {...props}>
        {children}
      </Link>
    );
  }
  return <div {...props}>{children}</div>;
}

/** A status dot. `pulse` is the heartbeat for "failing now" and nothing else. */
export function Dot({ tone, hollow, pulse }: { tone?: "ok" | "warn" | "danger" | "accent"; hollow?: boolean; pulse?: boolean }) {
  return <span className="s-dot" data-tone={tone} data-hollow={hollow ? "true" : undefined} data-pulse={pulse ? "true" : undefined} />;
}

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

/** Re-exported for pages that need a row layout without a Section. */
export { Row, Spacer, Stack };
