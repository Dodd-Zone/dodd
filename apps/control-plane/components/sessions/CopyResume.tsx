"use client";

// Copies the command that reopens a session in a terminal:
//   cd "<project folder>"; claude --resume <id>     (or the agent's own: codex resume <id>)
// --resume looks the session up under its project folder, hence the cd. When
// that folder is gone (a removed worktree) the button says so instead of
// copying a command that would fail.

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { resumeCommand } from "@/lib/page-format";
import { SESSION_AGENTS, sessionAgent, type SessionAgent, type SessionAgentId } from "@/lib/session-agents";

async function writeClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Fallback for a page without clipboard permission.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if (!ok) throw new Error("copy failed");
  }
}

export function CopyResume({
  session,
  variant = "button",
  agent: agentProp,
  agentId,
  label: buttonLabel,
  className,
}: {
  session: { sessionId: string; cwd?: string | null; cwdExists?: boolean };
  /** "icon": the small square on a list row; "button": the labelled one in the detail. */
  variant?: "icon" | "button";
  /** Whose session it is: its resume command. Claude Code by default. */
  agent?: SessionAgent;
  /** The same by id, for a server component: an agent carries a function, which cannot cross to the client. */
  agentId?: SessionAgentId;
  /** The idle text of the labelled button (default "Copy resume command"). */
  label?: string;
  /** Replaces the button's classes (the labelled variant's default is the Sessions detail's). */
  className?: string;
}) {
  const agent = agentProp ?? sessionAgent(agentId) ?? SESSION_AGENTS[0];
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const gone = session.cwdExists === false;
  const command = resumeCommand(session, agent.resume);
  const title = gone
    ? `The project folder no longer exists (${session.cwd}), so this session cannot be resumed there`
    : `Copy: ${command}`;

  async function copy(e: MouseEvent) {
    e.stopPropagation();
    try {
      await writeClipboard(command);
      setState("copied");
    } catch {
      setState("failed");
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 1600);
  }

  const label = state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : (buttonLabel ?? "Copy resume command");
  return (
    <button
      type="button"
      className={className ?? (variant === "icon" ? "ss-copy" : "btn tiny secondary ss-copy-btn")}
      data-state={state !== "idle" ? state : undefined}
      onClick={copy}
      disabled={gone}
      title={title}
      // The icon button has no visible text, so it carries its whole name. The labelled one is named by what it shows
      // plus a hidden tail naming the session: the name must start with the visible text (WCAG 2.5.3).
      aria-label={variant === "icon" ? (gone ? "Folder gone: cannot resume, the project folder no longer exists" : `Copy the resume command for session ${session.sessionId.slice(0, 8)}`) : undefined}
    >
      {state === "copied" ? (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
          <path d="m5 12 5 5 9-10" />
        </svg>
      ) : (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="m4 17 6-6-6-6" />
          <path d="M12 19h8" />
        </svg>
      )}
      {variant === "button" ? (
        <>
          <span>{gone ? "Folder gone" : label}</span>
          <span className="sr-only">{gone ? ` (session ${session.sessionId.slice(0, 8)} cannot be resumed: its project folder no longer exists)` : ` for session ${session.sessionId.slice(0, 8)}`}</span>
        </>
      ) : null}
    </button>
  );
}
