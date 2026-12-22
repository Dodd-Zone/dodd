"use client";

// The panel before the task is there: loading, or gone from disk.

import Link from "next/link";
import { Inspector } from "@/components/ui/Inspector";
import { RegisterInspector } from "@/components/register/RegisterInspector";
import { EmptyBlock } from "@/components/ui/StateBlocks";

export function TaskMissing({ id, missing, inRegister, overlay, onClose }: { id: string; missing: boolean; inRegister: boolean; overlay?: boolean; onClose: () => void }) {
  // D25 (DESIGN.md): a task that is gone says so in the kit's empty block, with the way back.
  const body = missing ? (
    <div role="status">
      <EmptyBlock
        title="This task is no longer here"
        actions={overlay ? <Link href="/tasks" className="abtn">Back to Tasks</Link> : <button type="button" className="abtn" onClick={onClose}>Back to Tasks</button>}
      >
        No task {id}. It may have been renamed or removed on disk.
      </EmptyBlock>
    </div>
  ) : (
    <p className="tk-empty">Loading {id}…</p>
  );
  if (inRegister) {
    return (
      <RegisterInspector title={missing ? "Task not found" : id} recordKey={missing ? id : undefined} onClose={onClose} backLabel="Tasks">
        <div className="tk-detail tk-detail--inspector tk-detail--register">{body}</div>
      </RegisterInspector>
    );
  }
  return (
    <Inspector title={missing ? "Task not found" : id} meta={missing ? id : undefined} open onClose={onClose} closeLabel="Back" overlay={overlay}>
      {body}
    </Inspector>
  );
}
