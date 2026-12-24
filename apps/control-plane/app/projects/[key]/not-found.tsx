"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { EmptyState, TextLink } from "@dodd/ui";
import { PageTitle } from "@/components/shell/TopBar";
import { idOf } from "@/lib/pages/words";

/** No project has the key of the address. */
export default function NoProject() {
  const key = idOf(String(useParams()?.key ?? ""));
  return (
    <>
      <PageTitle title="Project not found" trail={[{ href: "/projects", label: "Projects" }]} />
      <div className="dodd-page"><EmptyState text={`No project called “${key.slice(0, 40)}”. It may have been renamed or removed.`} action={<TextLink as={Link} href="/projects" label="All projects" />} /></div>
    </>
  );
}
