"use client";

// The open session beside the list: the transcript of the page before this one, until this page has its three panes.

import { useEffect, useState } from "react";
import { OldPanel } from "@/components/page/OldPanel";
import { useRecordName } from "@/components/shell/RecordTitle";
import { getSessionDetail } from "@/lib/api-client";
import { rowLabel } from "@/lib/page-format";
import { sessionAddress, WHERE, type ListedSession } from "@/lib/pages/session-fields";
import { sessionAgent } from "@/lib/session-agents";
import { parseSessionAddress } from "@/lib/session-list";
import type { SessionDetail } from "@/lib/types";
import { SessionDetailPane } from "./SessionDetailPane";

/** Give it the `address` as its key: another session is another panel. `row`: what the list has of it, which can be nothing. */
export function SessionPanel({ address, row, onClose }: { address: string; row?: ListedSession; onClose: () => void }) {
  const to = parseSessionAddress(sessionAddress(address)) ? sessionAddress(address) : null;
  const [read, setRead] = useState<{ detail: SessionDetail | null; error: string | null } | null>(to ? null : { detail: null, error: null });
  // One that goes on is read again with the list.
  const version = row?.lastAt;
  useEffect(() => {
    if (!to) return;
    let here = true;
    getSessionDetail(to).then(
      (detail) => { if (here) setRead({ detail, error: null }); },
      (e: Error) => { if (here) setRead((before) => (before?.detail ? before : { detail: null, error: e.message })); },
    );
    return () => { here = false; };
  }, [to, version]);

  const detail = read?.detail ?? null;
  const title = row?.title ?? (detail ? rowLabel(detail) : "Session");
  useRecordName(address, row || detail ? title : null);
  return (
    <OldPanel open title={title} meta={detail?.where ? WHERE[detail.where] : undefined} onClose={onClose}>
      <SessionDetailPane
        embedded detail={detail} loading={!read} error={read?.error ?? null} onClose={onClose}
        // Only Codex says what started it.
        agent={sessionAgent(detail?.originator === undefined ? "claude" : "codex")!}
      />
    </OldPanel>
  );
}
