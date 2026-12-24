"use client";

import { notFound } from "next/navigation";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { PageError } from "@/lib/pages/page-view";
import { ProjectUnread } from "./ProjectUnread";

const Lost = createContext<PageError | null>(null);
const tabOf = (address: string) => new URLSearchParams(address).get("tab");

/** Why the project can't be read now, while its page stands there from before. */
export const useLost = () => useContext(Lost);

/**
 * Around the page of a project. When a later read can't say what the project is, the page of the last good one stays, with what was
 * typed in it, and says so (ProjectPage). Only a first read, or another address, shows ProjectUnread; `gone`, or that there is none.
 * `list`: the open tab is a list. It has all rows, and filters them itself, so with other filters it is still the same page.
 */
export function ProjectKeeper({ projectKey, address, list = false, unread, gone, children }: { projectKey: string; address: string; list?: boolean; unread?: PageError; gone?: boolean; children?: ReactNode }) {
  const [good, setGood] = useState(unread ? null : { address, list, children });
  if (!unread && good?.children !== children) setGood({ address, list, children });
  const same = good?.address === address || Boolean(good?.list && tabOf(good.address) === tabOf(address));
  if (gone && !same) notFound();
  if (unread && !same) return <ProjectUnread projectKey={projectKey} source={unread} />;
  return <Lost.Provider value={unread ?? null}>{unread ? good!.children : children}</Lost.Provider>;
}
