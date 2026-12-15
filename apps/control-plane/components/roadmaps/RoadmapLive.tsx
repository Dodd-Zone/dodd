"use client";

// The live-updates pill of the roadmap pages: the page follows the roadmap,
// task, decision and presence files through one event stream and refreshes
// itself. Shared by the list and the detail so both read it the same way.
// Styles: app/styles/roadmaps.css.

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type LiveState = "connecting" | "live" | "off";

export function useRoadmapLive(): LiveState {
  const router = useRouter();
  const [live, setLive] = useState<LiveState>("connecting");
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource("/api/roadmaps/events");
    es.onopen = () => setLive("live");
    es.onerror = () => setLive("off");
    es.onmessage = () => router.refresh();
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
