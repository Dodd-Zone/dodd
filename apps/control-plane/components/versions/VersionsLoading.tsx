"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { VersionsList } from "./VersionsList";

/** The list without its rows, while /system is read for this tab; `children` for its other tabs. */
export function VersionsLoading({ children }: { children: ReactNode }) {
  return useSearchParams().get("tab") === "versions" ? <VersionsList /> : children;
}
