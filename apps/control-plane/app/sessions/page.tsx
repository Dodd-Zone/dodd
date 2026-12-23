// Activity > Sessions (/sessions): the sessions of Claude Code, Codex, T3 Code and the jobs, newest first. The search, the filters and how
// many are shown are in the address (lib/pages/session-fields.ts), and so is the open session (?session=<where>:<id>); ?id= is its old name.

import { redirect } from "next/navigation";
import { SessionsList } from "@/components/sessions/SessionsList";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { PageHeading } from "@/components/ui/PageFrame";
import { renamedQuery } from "@/lib/old-addresses";
import { pageMeta, type TitleQuery } from "@/lib/page-titles";
import { loadSessionsPage } from "@/lib/pages/sessions";

export const dynamic = "force-dynamic";

export async function generateMetadata({ searchParams }: { searchParams: Promise<TitleQuery> }) {
  return pageMeta("/sessions", await searchParams);
}

export default async function SessionsPage({ searchParams }: { searchParams: Promise<TitleQuery> }) {
  const address = new URLSearchParams(Object.entries(await searchParams).flatMap(([name, value]) => (value === undefined ? [] : [[name, [value].flat()[0] ?? ""]])));
  const moved = renamedQuery("/sessions", address);
  if (moved !== null) redirect(moved ? `/sessions?${moved}` : "/sessions");
  // Which session is open says nothing about the list.
  address.delete("session");
  return (
    <>
      <RecordTitle />
      <PageHeading title="Activity" />
      <SessionsList view={loadSessionsPage(address.toString())} />
    </>
  );
}
