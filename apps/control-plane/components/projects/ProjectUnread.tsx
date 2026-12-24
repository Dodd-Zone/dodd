"use client";

import Link from "next/link";
import { InlineAlert, TextLink } from "@dodd/ui";
import { useRefresh } from "@/components/page/use-refresh";
import { PageTitle } from "@/components/shell/TopBar";
import type { PageError } from "@/lib/pages/page-view";

/** The file that says what the project is can't be used, so there is nothing to show under its key. */
export function ProjectUnread({ projectKey, source }: { projectKey: string; source: PageError }) {
  const [retrying, refresh] = useRefresh();
  return (
    <>
      <PageTitle title={projectKey} trail={[{ href: "/projects", label: "Projects" }]} />
      <div className="dodd-page">
        <InlineAlert tone="error" text={`This project can't be read: something is wrong with ${source.name}. Correct it, then retry.`} sources={[source]} onRetry={refresh} retrying={retrying} />
        <p className="dodd-page-links"><TextLink as={Link} href="/projects" label="All projects" /></p>
      </div>
    </>
  );
}
