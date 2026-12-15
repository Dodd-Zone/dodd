// What the source reader (Project context, a selected source) says about proposals, and what it
// sends when you propose a change (contract-review.md, frames 0138 and 0140). Pure and
// client-safe, so scripts/source-reader.selftest.ts pins it.
//
// The engine has no "protected" marker for a source, so nothing here claims one: the reader only
// shows the open proposals that include this source and offers "Propose a change", which
// prepares a proposal and applies nothing.

import type { ProjectUpdateSummary } from "@dodd/project-context";
import { isOpen, updateWord } from "@/lib/review-index";
import type { ReviewRole } from "@/lib/review-state";

/** The editor holds the whole text in the page, so a document over this is proposed by an agent instead. */
export const EDIT_LIMIT = 200_000;

export interface SourceProposal {
  id: string;
  title: string;
  word: string;
  glyph: string;
  role: ReviewRole;
  href: string;
}

/** Open proposals of this project that include the source, by every file a proposal concerns (a set is listed under each of
 *  its files), in the Review page's words. "Open" is what the Review page counts as waiting for a decision: a set that was
 *  applied and then changed is History there, and is left out here. An external-root source is not a content file, so no
 *  proposal concerns it. */
export function openProposalsFor(project: string, source: { path: string; rootId?: string }, proposals: ProjectUpdateSummary[]): SourceProposal[] {
  if (source.rootId) return [];
  return proposals
    .filter((u) => u.project === project && isOpen(u) && u.paths.includes(source.path))
    .map((u) => {
      const w = updateWord(u);
      return { id: u.id, title: u.reason, word: w.word, glyph: w.glyph, role: w.role, href: `/review/updates?${new URLSearchParams({ project, proposalId: u.id })}` };
    });
}

/** The text can seed the editor only when it is the whole document (the read can stop short if the source changes while it is read) and small enough. */
export function editableText(text: string | undefined, totalChars: number): "yes" | "partial" | "unavailable" | "too-large" {
  if (text === undefined) return "unavailable";
  if (text.length !== totalChars) return "partial";
  return text.length > EDIT_LIMIT ? "too-large" : "yes";
}

/** The request body for POST /api/knowledge-updates. The same keys the engine's `propose` takes; nothing is applied. */
export function proposeBody(a: { project: string; sourceId: string; digest: string; text: string; reason: string }) {
  return { action: "propose", project: a.project, sourceId: a.sourceId, expectedDigest: a.digest, text: a.text, reason: a.reason.trim() } as const;
}
