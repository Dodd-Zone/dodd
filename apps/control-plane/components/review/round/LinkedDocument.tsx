"use client";

// The document of a round or of one of its questions: beside the questions, where it stays in view while they scroll; as a pop-up where the
// window has no room for both; and in their place on a phone. Only Markdown under content/ is read (lib/pages/round-document.ts), and it is cleaned before it is drawn.

import Link from "next/link";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Button, Dialog, InlineAlert, PanelSection, Skeleton, TextLink, usePanelForm } from "@dodd/ui";
import { notAnswering } from "@/components/page/away";
import { RenderedDocument } from "@/components/ui/RenderedDocument";
import { itemHref } from "@/lib/pages/library-fields";
import type { RecordView } from "@/lib/pages/record-view";
import type { RoundDocument } from "@/lib/pages/round-document";
import { clean } from "@/lib/review-queue";
import { documentId } from "@dodd/tasks/round-model";

/** What opens it. `id`: the question's, or "round". */
export function DocumentLink({ id, document: { path, title }, open, onPress }: { id: string; document: { path: string; title: string }; open: boolean; onPress: (e: MouseEvent) => void }) {
  if (!documentId(path)) return <span className="qf-meta">{clean(title)}: {clean(path)} isn&apos;t a document under content/, so it can&apos;t be opened here.</span>;
  return <TextLink className="qf-open" href={`?document=${id}`} aria-expanded={open} onClick={onPress} label={clean(title)} />;
}

export function LinkedDocument({ title, path, onClose }: { title: string; path: string; onClose: () => void }) {
  const [view, setView] = useState<RecordView<RoundDocument> | { fault: string } | null>(null), [tries, setTries] = useState(0);
  const box = useRef<HTMLElement>(null), id = documentId(path), form = usePanelForm();
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    if (form === "page") box.current?.scrollIntoView({ block: "start" }); // it takes the place of questions that were scrolled
  }, [form]);
  useEffect(() => {
    if (!id) return;
    const stop = new AbortController();
    fetch(`/api/rounds/document?${new URLSearchParams({ id })}`, { signal: stop.signal })
      .then(async (res) => (res.ok ? ((await res.json()) as RecordView<RoundDocument>) : { fault: `The dashboard answered with an error (${res.status}).` }))
      .catch(() => ({ fault: notAnswering() }))
      .then((now) => { if (!stop.signal.aborted) setView(now); });
    return () => stop.abort();
  }, [id, tries]);
  const fault = !id ? "Only a Markdown file under content/ can be opened here." : !view ? null : "fault" in view ? view.fault : view.error ? view.error.reason : view.missing ? `There is no ${path}.` : null;
  const text = fault ? <InlineAlert tone="error" text={fault} onRetry={id ? () => { setView(null); setTries((n) => n + 1); } : undefined} /> : view && "html" in view ? (
    <>
      <RenderedDocument html={view.html} headingLevel={3} />
      {view.inLibrary ? <p><TextLink as={Link} href={itemHref(id!)} label="Open it in the Library" /></p> : null}
    </>
  ) : <Skeleton label="Reading the document" rows={6} />;
  if (form === "sheet") return <Dialog className="qf-over" title={title} onClose={() => onClose()}>{text}</Dialog>;
  return (
    <aside className="qf-document" aria-label="Linked document" ref={box} tabIndex={-1}>
      <PanelSection title={title} action={<Button variant="quiet" icon="x" label="Close the document" onClick={onClose} />}>{text}</PanelSection>
    </aside>
  );
}
