"use client";

import { notFound } from "next/navigation";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { PageError } from "@/lib/pages/page-view";
import { ProjectUnread } from "./ProjectUnread";

const Lost = createContext<PageError | null>(null);
/** Why the project can't be read now, while its page stands there from before. */
export const useLost = () => useContext(Lost);

/**
 * Around the page of a project. When a later read can't say what the project is, the page of the last good one stays, with what was
 * typed in it, and says so (ProjectPage). Only a first read, or another address, shows ProjectUnread; `gone`, or that there is none.
 */
export function ProjectKeeper({ projectKey, address, unread, gone, children }: { projectKey: string; address: string; unread?: PageError; gone?: boolean; children?: ReactNode }) {
  const [good, setGood] = useState(unread ? null : { address, children });
  if (!unread && good?.children !== children) setGood({ address, children });
  if (gone && good?.address !== address) notFound();
  if (unread && good?.address !== address) return <ProjectUnread projectKey={projectKey} source={unread} />;
  return <Lost.Provider value={unread ?? null}>{unread ? good!.children : children}</Lost.Provider>;
}
