// The Sources band on Today: quiet cards under the route, one per source. Jira
// tickets, the calendar and build health come from installed modules (their
// overview tiles, lib/overview-registry.ts); today's reports and recent activity
// are the core's own. A source that cannot be read says so on its card, in
// words, and is never hidden; a card with nothing to show says what would be
// there. Server-safe: rows are links, not handlers.

import Link from "next/link";
import type { ReactNode } from "react";
import { Async, type AsyncState } from "@/components/primitives/async";
import { Icon, type IconName } from "@/components/ui/Icon";

export interface SourceFoot {
  text: string;
  tone?: "muted" | "warn" | "danger";
}

export function SourceCard<T>({
  icon,
  title,
  label,
  link,
  state,
  emptyText,
  foot,
  children,
}: {
  icon: IconName;
  title: string;
  /** Where the data comes from (Jira, Calendar...). */
  label?: string;
  /** A link to the full list; replaces the label. */
  link?: { label: string; href: string };
  state: AsyncState<T>;
  emptyText: string;
  foot?: (data: T) => SourceFoot | null;
  children: (data: T) => ReactNode;
}) {
  const note = state.status === "ready" && foot ? foot(state.data) : null;
  return (
    <article className="src">
      <h3>
        <Icon name={icon} />
        {title}
        {link ? (
          <Link className="a-link src-link" href={link.href}>
            {link.label}
          </Link>
        ) : label ? (
          <small>{label}</small>
        ) : null}
      </h3>
      <Async
        state={state}
        onLoading={() => (
          <div className="src-skel" aria-busy="true" aria-label="Loading">
            <span className="a-skel" />
            <span className="a-skel" />
          </div>
        )}
        onEmpty={() => (
          <p className="srcnote">
            <Icon name="info" />
            <span>{emptyText}</span>
          </p>
        )}
        onError={(err) => (
          <p className="srcnote" data-tone="warn" role="status">
            <Icon name="warning" />
            <span>
              Could not read <b>{err.source}</b>: {err.message}. Nothing was hidden.
            </span>
          </p>
        )}
      >
        {children}
      </Async>
      {note ? (
        <p className="srcfoot" data-tone={note.tone}>
          {note.text}
        </p>
      ) : null}
    </article>
  );
}

/** One row: a short key or time, the title, and a muted detail. */
export function SourceRow({ lead, title, detail, href, external }: { lead?: string; title: string; detail?: string; href?: string; external?: boolean }) {
  const body = (
    <>
      {lead ? <b>{lead}</b> : null}
      <span>{title}</span>
      {detail ? <em>{detail}</em> : null}
    </>
  );
  if (!href) return <p className="srow2">{body}</p>;
  return external ? (
    <a className="srow2" href={href} target="_blank" rel="noopener noreferrer">
      {body}
    </a>
  ) : (
    <Link className="srow2" href={href}>
      {body}
    </Link>
  );
}

export function SourceGrid({ children, problems }: { children: ReactNode; problems?: string[] }) {
  return (
    <section aria-labelledby="sources-h">
      <h2 className="sec" id="sources-h">
        Sources <small>from modules</small>
      </h2>
      {problems && problems.length ? (
        <div className="a-banner" data-severity="notice" role="status">
          <Icon name="info" />
          <span>
            Some source cards or attention rules were not loaded:{" "}
            {problems.map((p) => (
              <code key={p}>{p}</code>
            ))}
          </span>
        </div>
      ) : null}
      <div className="srcgrid">{children}</div>
    </section>
  );
}
