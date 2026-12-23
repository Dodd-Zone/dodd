"use client";

// The live-updates pill of a roadmap's page: the page follows the roadmap,
// task, decision and presence files through one event stream and refreshes
// itself.
// Styles: app/styles/roadmaps.css.

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { sameDashboard } from "@/components/page/use-refresh";

type LiveState = "connecting" | "live" | "off";

export function useRoadmapLive(): LiveState {
  const router = useRouter();
  const [live, setLive] = useState<LiveState>("connecting");
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource("/api/roadmaps/events");
    es.onopen = () => setLive("live");
    es.onerror = () => setLive("off");
    es.onmessage = () => void sameDashboard().then((same) => { if (same) router.refresh(); });
    return () => es.close();
  }, [router]);
  return live;
}

export function RoadmapLive({ state }: { state: LiveState }) {
  return (
    <span
      className="rm-live"
      data-state={state}
      role="status"
      aria-live="polite"
      title="Live updates: automatically refreshes when roadmap, task, decision, or presence files change"
    >
      <i className="rm-live-dot" />
      {state === "live" ? "live" : state === "connecting" ? "connecting" : "offline"}
    </span>
  );
}
