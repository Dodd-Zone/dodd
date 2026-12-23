"use client";

import { useSearchParams } from "next/navigation";
import { ProvidersList } from "@/components/providers/ProvidersList";
import PageLoading from "@/components/shell/PageLoading";
import { VersionsLoading } from "@/components/versions/VersionsLoading";

/** Providers and Versions are tabs of this address and draw their own list without rows. */
export default function Loading() {
  return useSearchParams().get("tab") === "providers" ? <ProvidersList /> : <VersionsLoading><PageLoading /></VersionsLoading>;
}
