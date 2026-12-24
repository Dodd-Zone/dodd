"use client";

// Cards that were dropped on another column: each stands there at once, and stays there until the page has read what was saved. A second move
// of the same card waits for the first one (change-task.ts). Pinned by e2e/specs/42-tasks-board.spec.mjs.

import { useRef, useState } from "react";
import { reasonOf } from "@/components/page/record-context";
import { toast } from "@/components/shell/ToastHost";
import { ChangedElsewhere, setProperty } from "@/components/tasks/task/change-task";
import type { Task } from "@/lib/tasks-client";

interface Move {
  /** Which move of the page this was: the answer to an earlier one says nothing about where the card stands now. */
  turn: number;
  to: string;
  /** Where this page has sent the card since it last stood still: any of these can be stored when the next move has its turn. */
  sent: string[];
  state: "saving" | "saved" | "failed" | "changed";
  /** The task as the last move of it left it. */
  stored?: Task;
}

export function useTaskMoves(reread: () => void) {
  const [moves, setMoves] = useState<Record<string, Move>>({});
  const turns = useRef(0);

  /** The newer of what the page has read and what a move has saved. */
  const latest = (task: Task): Task => {
    const stored = moves[task.id]?.stored;
    return stored && stored.updated > task.updated ? { ...task, ...stored } : task;
  };
  const placed = (task: Task) => (moves[task.id]?.state === "saving" ? moves[task.id]!.to : undefined);
  const wrong = (task: Task) => { const state = moves[task.id]?.state; return state === "failed" || state === "changed" ? state : undefined; };

  const move = async (task: Task, to: string) => {
    const now = latest(task);
    const sent = placed(task) === undefined ? [] : moves[task.id]!.sent;
    const turn = ++turns.current;
    setMoves((all) => ({ ...all, [task.id]: { turn, to, sent: [...sent, to], state: "saving", stored: all[task.id]?.stored } }));
    const end = await setProperty(now, "status", to, now.status, ...sent).then(
      (stored): Pick<Move, "state" | "stored"> => ({ state: "saved", stored }),
      (err: unknown): Pick<Move, "state" | "stored"> => {
        const changed = err instanceof ChangedElsewhere;
        toast(`“${task.title}” was not moved: ${reasonOf(err)}${changed ? ". See where it stands now, then move it again if it should go" : ""}`, { tone: "error" });
        return { state: changed ? "changed" : "failed" };
      },
    );
    setMoves((all) => {
      const mine = all[task.id]!;
      const stored = end.stored ?? mine.stored;
      return { ...all, [task.id]: mine.turn === turn ? { ...mine, ...end, stored } : { ...mine, stored } };
    });
    reread();
  };
  /** Somebody has looked at the task: what went wrong with its move is over. */
  const seen = (id: string) => setMoves((all) => (all[id] && all[id].state !== "saving" ? { ...all, [id]: { ...all[id], state: "saved" } } : all));

  return { latest, placed, wrong, move, seen };
}
