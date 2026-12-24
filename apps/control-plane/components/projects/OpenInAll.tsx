"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { TextLink } from "@dodd/ui";
import { PROJECT_RECORDS } from "@/lib/pages/project-records";

/** From a project's list to the page of all of them, with the search and the filters of now: "Open in Tasks". */
export function OpenInAll({ page, name, project }: { page: `/${string}`; name: string; project: string }) {
  const query = new URLSearchParams(useSearchParams());
  for (const part of ["tab", ...PROJECT_RECORDS]) query.delete(part);
  query.set("project", project);
  return <p className="dodd-page-links"><TextLink as={Link} href={`${page}?${query.toString().replace(/%2C/g, ",")}`} label={`Open in ${name}`} /></p>;
}
