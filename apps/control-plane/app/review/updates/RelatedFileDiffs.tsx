// The per-file review of an update: the removed and added text the approval digest
// covers, one LineDiff per file (frames 0095 and 0096). It imports no CSS module and
// nothing from next, so scripts/related-review.selftest.ts and
// scripts/review-view.selftest.ts can render it.
import React from "react";
import { LineDiff } from "@/components/ui/LineDiff";
import { NO_ROWS_NOTE, blockDiff, fileOutcomeWord, fullyShown, hasNoRows, type ReviewFile, type ReviewModel } from "@/lib/review-state";

export type RelatedFileReview = ReviewFile;
export { fullyShown };

export function RelatedFileDiffs({ files, receipt }: { files: ReviewFile[]; receipt: ReviewModel["receipt"] }) {
  return <div className="rv-diffs">{files.map((file, i) => <div key={file.path} id={`file-${i + 1}`} className="rv-file">
    <p className="rv-file-meta">{i + 1}. {fileOutcomeWord(file, receipt)} · changed block begins at line {file.diff.startLine}</p>
    <LineDiff path={file.path} diff={blockDiff(file)} />
    {hasNoRows(file) && <p role="note" className="rv-file-meta">{NO_ROWS_NOTE}</p>}
    {file.diff.truncated && <p role="alert">This file&apos;s change is too large to show in full, so the set cannot be approved here.</p>}
  </div>)}</div>;
}
