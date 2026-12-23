"use client";

import { useSearchParams } from "next/navigation";
import { ProvidersList } from "@/components/providers/ProvidersList";
import PageLoading from "@/components/shell/PageLoading";

/** Providers is a tab of this address and draws its own list without rows. */
export default function Loading() {
  return useSearchParams().get("tab") === "providers" ? <ProvidersList /> : <PageLoading />;
}
