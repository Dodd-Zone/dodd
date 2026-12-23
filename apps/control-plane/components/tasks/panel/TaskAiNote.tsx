"use client";

// For a task an agent covers: whether it is ready to hand over, and the launch command to copy.

import { briefOf } from "@dodd/tasks/derive";
import { Icon } from "@/components/ui/Icon";
import { launchCommand, type Task } from "@/lib/tasks-client";

export function TaskAiNote({ task, body, copied, setCopied }: { task: Task; body: string; copied: boolean; setCopied: (copied: boolean) => void }) {
  const brief = briefOf(body);
  return (
    task.owner === "ai" ? (
      <div className="tk-ai">
        <Icon name="bot" />
        <span>
          <strong>AI-covered.</strong>{" "}
          {brief ? (
            <>Ready to hand to an agent you start yourself.</>
          ) : (
            <>Add a <code>## Brief</code> section to the notes below (what to do, where, what done looks like) to make it ready for an agent.</>
          )}
        </span>
        {brief ? (
          <>
            <button
              type="button"
              className="abtn abtn--primary"
              onClick={() => {
                void navigator.clipboard?.writeText(launchCommand(task)).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {copied ? "Copied" : "Copy launch command"}
            </button>
          </>
        ) : null}
      </div>
    ) : null
  );
}
