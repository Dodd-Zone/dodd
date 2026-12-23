"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Button, EmptyState, InlineAlert, SectionHeader, Skeleton, TextLink } from "@dodd/ui";
import { useProjectPage } from "./project-context";
import { TabLink } from "./TabLink";
import type { PageError, PageView } from "@/lib/pages/page-view";
import { firstNames } from "@/lib/pages/words";

export interface PartProps<T extends object> {
  /** Its place on a phone, and what the styles know it by. */
  id: string;
  title: string;
  /** What has arrived; null while it is read. */
  view: PageView<T> | null;
  /** The way to all of it: a link, a few words, or a button that shows the rest here. */
  all?: { href: string; label: string; /** It is a tab of this page. */ tab?: boolean } | { label: string; open: boolean; onToggle: () => void } | string;
  /** Not shown while something can't be read: there may be more. */
  count?: (view: T) => number | undefined;
  /** One sentence when there is nothing, and a way that helps. It is not said while something can't be read: then nobody knows. */
  none: (view: T) => string | { text: string; action: ReactNode } | null;
  /** Leaves the whole part out. */
  hidden?: (view: PageView<T>) => boolean;
  rows?: number;
  children: (view: T) => ReactNode;
}

/** One part of a tab: its heading, and what it read, or why it can't say. A later read that fails leaves the rows of the one before. */
export function Part<T extends object>({ id, title, view, all, count, none, hidden, rows = 3, children }: PartProps<T>) {
  const { refresh, refreshing } = useProjectPage();
  const [good, setGood] = useState<PageView<T> | null>(null);
  if (view && !view.error && view !== good) setGood(view);
  const shown = view?.error ? good : view;
  if (view && !view.error && hidden?.(view)) return null;
  const retry = { onRetry: refresh, retrying: refreshing };
  const wrong: PageError[] = view?.partial ?? [];
  const nothing = shown && none(shown);
  return (
    <section data-part={id} aria-label={title}>
      <SectionHeader level={2} title={title} count={shown && !wrong.length ? count?.(shown) : undefined} action={typeof all === "object" && "open" in all ? <Button variant="quiet" aria-expanded={all.open} onClick={all.onToggle}>{all.label}</Button> : typeof all === "object" ? <TextLink as={all.tab ? TabLink : Link} href={all.href} label={all.label} kind="more" /> : all} />
      {view?.error ? <InlineAlert key="error" tone="error" text={good ? `${title} can't be read now. This is from before.` : `${title} can't be read`} sources={[view.error]} {...retry} /> : null}
      {wrong.length ? <InlineAlert key="partial" tone="partial" text={`Not all of it can be read: ${firstNames([...new Set(wrong.map((p) => p.name))])}`} sources={wrong} {...retry} /> : null}
      {!view && !shown ? <Skeleton label={`Loading ${title.toLowerCase()}`} rows={rows} /> : null}
      {nothing ? (wrong.length ? null : <EmptyState {...(typeof nothing === "string" ? { text: nothing } : nothing)} />) : shown ? children(shown) : null}
    </section>
  );
}
