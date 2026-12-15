// Shared badges for a task's due date, its priority and its state. Used on
// Today, the Tasks list and board, the task detail and read views, and the
// Missions map, so a due date or a priority reads the same on every page.
//
// Every badge is a Carbon status tag: 20px, 3px corners, a tint fill, an icon
// and a mono word; colour is never the only signal. Due dates: coral only for
// late, amber only for today, a muted outline when quiet. Styles:
// app/styles/status.css.
// Server-safe: no hooks, so lists render them on either side.

import { Icon } from "@/components/ui/Icon";
import { dueLabel } from "@/lib/tasks-client";

export type DueTone = "late" | "today" | "soon" | "later" | "planned" | "none";

/** What a due date means today. `planned` is a task with no deadline but a do-on
 *  (scheduled) day still ahead; `soon` is within the next 7 days. */
export function dueTone(due: string | undefined, today: string, scheduled?: string): DueTone {
  if (due) {
    if (due < today) return "late";
    if (due === today) return "today";
    const days = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
    return days <= 7 ? "soon" : "later";
  }
  if (scheduled && scheduled > today) return "planned";
  return "none";
}

/** When a task is due, as a badge: "13 days late", "Due today", "Due Fri", "Planned Tue", "No date".
 *  `showNone` renders the quiet "No date" badge (lists that align a column); off by default. */
export function DueBadge({ due, today, scheduled, showNone = false, compact = false }: { due?: string; today: string; scheduled?: string; showNone?: boolean; compact?: boolean }) {
  const tone = dueTone(due, today, scheduled);
  if (tone === "none" && !showNone) return null;
  const label =
    tone === "late"
      ? dueLabel(due, today).replace(" days late", compact ? "d late" : " days late").replace("1 day late", compact ? "1d late" : "1 day late")
      : tone === "today"
        ? "Due today"
        : tone === "planned"
          ? `Planned ${dueLabel(scheduled, today)}`
          : tone === "none"
            ? "No date"
            : `Due ${dueLabel(due, today)}`;
  const icon = tone === "late" ? "warning" : tone === "today" ? "clock" : "today";
  return (
    <span className="badge badge-due" data-tone={tone} title={due ? `Due ${due}` : scheduled ? `Planned for ${scheduled}` : "No due date"}>
      <Icon name={icon} size={12} />
      {label}
    </span>
  );
}

/** Signal bars (3, 2 or 1 lit) for a priority's place in the settings list. */
function Bars({ lit }: { lit: number }) {
  return (
    <svg className="i" width={12} height={12} viewBox="0 0 12 12" aria-hidden="true" focusable="false">
      {[0, 1, 2].map((i) => (
        <rect key={i} x={1 + i * 4} y={8 - i * 3} width={2.6} height={3 + i * 3} rx={0.8} fill="currentColor" opacity={i < lit ? 1 : 0.25} />
      ))}
    </svg>
  );
}

/** A priority as a badge: bars plus its id. `rank` is its place in the task
 *  settings (0 = highest); `tone` is the one the settings give it (danger tints it).
 *  Without a rank, p1/p2/p3 map to 0/1/2. */
export function PriorityBadge({ id, rank, tone, label }: { id?: string; rank?: number; tone?: string; label?: string }) {
  if (!id) return null;
  const r = rank ?? ({ p1: 0, p2: 1, p3: 2 } as Record<string, number>)[id] ?? 2;
  const lit = Math.max(1, 3 - r);
  return (
    <span className="badge badge-prio" data-tone={tone && tone !== "none" ? tone : undefined} data-rank={r} title={label ?? `Priority ${id}`}>
      <Bars lit={lit} />
      {id.toUpperCase()}
    </span>
  );
}

export type TaskState = "live" | "doing" | "agent" | "waiting" | "blocked";

// Tones follow the Carbon status tag (DESIGN.md): running work is blue, waiting
// amber, blocked coral; an agent owning the task is neutral.
const STATE: Record<TaskState, { icon: "bot" | "play" | "clock" | "error"; word: string; tone?: string }> = {
  live: { icon: "bot", word: "Live", tone: "info" },
  doing: { icon: "play", word: "In progress", tone: "info" },
  agent: { icon: "bot", word: "Agent" },
  waiting: { icon: "clock", word: "Waiting", tone: "warn" },
  blocked: { icon: "error", word: "Blocked", tone: "danger" },
};

/** A task's state when the state is the point: a live session on it, work in
 *  progress, owned by an agent, waiting or blocked. */
export function StateBadge({ state, title }: { state: TaskState; title?: string }) {
  const s = STATE[state];
  return (
    <span className="badge badge-state" data-tone={s.tone} title={title}>
      <Icon name={s.icon} size={12} />
      {s.word}
    </span>
  );
}
