"use client";

// What stands around the content of every tab of a project's page: a failed read, what is missing, nothing there, and an error while it
// is drawn. A tab brings none of these itself (lib/pages/project-tab.ts).

import { useRouter } from "next/navigation";
import { Component, useState, type ReactNode } from "react";
import { EmptyState, InlineAlert, Skeleton } from "@dodd/ui";
import { retryRoute } from "@/components/shell/ErrorFrame";
import type { PageError } from "@/lib/pages/page-view";
import { firstNames } from "@/lib/pages/words";
import { useProjectPage } from "./project-context";

export const TabLoading = ({ name }: { name: string }) => <Skeleton label={`Loading ${name}`} rows={8} />;

/** `children`: the content of a read that worked. A later read that fails leaves it there, with what was typed in it, under the alert. */
export function TabContent({ name, error, partial, none, children }: { name: string; error?: PageError; partial: PageError[]; none?: string | null; children: ReactNode }) {
  const { refresh, refreshing } = useProjectPage();
  const [good, setGood] = useState(error ? null : children);
  if (!error && good !== children) setGood(children);
  const retry = { onRetry: refresh, retrying: refreshing };
  return (
    <>
      {error ? <InlineAlert key="error" tone="error" text={good ? `${name} can't be read now. This is from before.` : `${name} can't be read`} sources={[error]} {...retry} /> : null}
      {partial.length ? <InlineAlert key="partial" tone="partial" text={`Some of this page can't be read: ${firstNames([...new Set(partial.map((p) => p.name))])}`} sources={partial} {...retry} /> : null}
      {none && !partial.length ? <EmptyState text={none} /> : null}
      {none ? null : error ? good : children}
    </>
  );
}

interface BoundaryProps {
  name: string;
  children: ReactNode;
}

class Boundary extends Component<BoundaryProps & { retry: (reset: () => void) => void }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render() {
    if (!this.state.failed) return this.props.children;
    return <InlineAlert tone="error" takeFocus text={`${this.props.name} could not be shown. The rest of the page works.`} onRetry={() => this.props.retry(() => this.setState({ failed: false }))} />;
  }
}

/** An error in one tab ends there: the header and the other tabs stay. */
export function TabBoundary(props: BoundaryProps) {
  const router = useRouter();
  return <Boundary {...props} retry={(reset) => retryRoute(router, reset)} />;
}
