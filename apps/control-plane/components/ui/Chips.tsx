// Shared chip primitives. Render the functional-contract markup verbatim:
//   .kind-chip[data-kind] > .kind-chip-dot   (colored via globals.css)
//   .status-badge.{active,draft,on-hold,complete}
//   .kind-dot[data-kind]
// These class/attribute hooks are part of the DESIGN-BRIEF Functional contract
// and must not be renamed.

import { kindLabel, kindDotKind } from "@/lib/kind-meta";
import { Icon, type IconName } from "@/components/ui/Icon";
import type { JobRunBrief } from "@/lib/types";
import { formatCost, formatDuration } from "@/lib/pulse-format";

// ---- Severity chip (Atlas / Coral) ----
// Severity always shows an icon, a word and a color, so it reads with the
// color removed. Critical is red, attention amber, notice neutral (no tint),
// success green. The app's Needs-you ranking has three levels (critical,
// attention, notice); success is for states that are fine.
export type Severity = "critical" | "attention" | "notice" | "success";

const SEVERITY: Record<Severity, { icon: IconName; word: string }> = {
  critical: { icon: "error", word: "Critical" },
  attention: { icon: "warning", word: "Attention" },
  notice: { icon: "info", word: "Notice" },
  success: { icon: "success", word: "OK" },
};

export function SeverityChip({ severity, label }: { severity: Severity; label?: string }) {
  const s = SEVERITY[severity];
  return (
    <span className="sev-chip" data-severity={severity}>
      <Icon name={s.icon} size={14} />
      <span className="sev-chip-word">{label ?? s.word}</span>
    </span>
  );
}

// ---- Run strip ----
// The recent runs of a job as small bars, oldest on the left, up to 20. A
// failed run is taller as well as red, so the strip reads without color; a
// degraded run is in between. A job that never ran is a dotted line.
// The text alternative lists every run, oldest first.
const STRIP_MAX = 20;

function runKind(r: JobRunBrief): "ok" | "degraded" | "failed" | "running" | "skipped" {
  // Refused because the run lock was busy: nothing ran, so it is not a failure bar.
  if (r.lockBusy) return "skipped";
  if (r.status === "failed") return "failed";
  if (r.status === "running") return "running";
  if (r.status === "skipped") return "skipped";
  return r.degraded ? "degraded" : "ok";
}

function runTitle(r: JobRunBrief): string {
  const what = r.status === "success" && r.degraded ? "degraded" : `${r.outcome ?? r.status}${r.cleanupNotVerified ? " — process cleanup not verified, leftover processes may still run" : ""}`;
  const cost = r.costUsd ? `, ${formatCost(r.costUsd)}` : "";
  const blocked = r.deniedTools?.length ? `, blocked: ${r.deniedTools.join(", ")}` : "";
  return `${new Date(r.startedAt).toLocaleString()}: ${what} (${r.trigger}, ${formatDuration(r.durationMs)}${cost}${blocked})`;
}

export function RunStrip({ runs, size = "default" }: { runs: JobRunBrief[]; size?: "default" | "small" }) {
  const shown = runs.slice(-STRIP_MAX);
  const kinds = shown.map(runKind);
  const alt = kinds.length ? kinds.join(", ") : "never run";
  return (
    <span className="runs" data-size={size === "small" ? "small" : undefined} data-empty={kinds.length ? undefined : "true"} role="img" aria-label={`Recent runs, oldest first: ${alt}`}>
      {shown.map((r, i) => (
        // The tooltip carries a local-time date, which the server and the browser can format differently.
        <i key={r.id} className="run" data-run={kinds[i]} title={runTitle(r)} suppressHydrationWarning />
      ))}
    </span>
  );
}

export function KindChip({ kind }: { kind: string }) {
  return (
    <span className="kind-chip" data-kind={kindDotKind(kind)}>
      <span className="kind-chip-dot" />
      {kindLabel(kind)}
    </span>
  );
}

export function KindDot({ kind }: { kind: string }) {
  return <span className="kind-dot" data-kind={kindDotKind(kind)} />;
}

export function StatusBadge({ status }: { status?: string | null }) {
  if (!status) return null;
  const cls = String(status).toLowerCase().replace(/[^a-z-]/g, "");
  return <span className={`status-badge ${cls}`}>{status}</span>;
}
