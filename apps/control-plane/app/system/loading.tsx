"use client";

import { useSearchParams } from "next/navigation";
import { JobsList } from "@/components/jobs/JobsList";
import { ProvidersList } from "@/components/providers/ProvidersList";

/** Each tab of this address draws its own list without rows. */
export default function Loading() {
  return useSearchParams().get("tab") === "providers" ? <ProvidersList /> : <JobsList />;
}
