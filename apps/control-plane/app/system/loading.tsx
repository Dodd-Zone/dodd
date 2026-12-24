"use client";

import { useSearchParams } from "next/navigation";
import { FeedbackList } from "@/components/feedback/FeedbackList";
import { JobsList } from "@/components/jobs/JobsList";
import { ProvidersList } from "@/components/providers/ProvidersList";
import { VersionsList } from "@/components/versions/VersionsList";

/** Each tab of this address draws its own list without rows. */
export default function Loading() {
  const tab = useSearchParams().get("tab");
  return tab === "providers" ? <ProvidersList /> : tab === "versions" ? <VersionsList /> : tab === "feedback" ? <FeedbackList /> : <JobsList />;
}
