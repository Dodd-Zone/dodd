"use client";

// What the panel of a waiting item (ReviewPanel.tsx) and that of a decided one (ReviewHistory.tsx) show in the same way.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useContext, useMemo, type ReactNode } from "react";
import { Button, CodeBlock, CompareFiles, Disclosure, LocalTabs, PanelSection, RowFact, TextLink, Time, type ComparedFile } from "@dodd/ui";
import type { CleanHtml } from "@dodd/ui/document/html";
import { ListContext } from "@/components/page/record-context";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { RenderedDocument } from "@/components/ui/RenderedDocument";
import { TECHNICAL } from "@/lib/feedback-words";
import { askedWord, textTitle, type ReviewAskedBy, type ReviewFile, type ReviewKind } from "@/lib/review-queue";

/** The time of the page, which is when its list was read. */
export function useClock() {
  const { asOf } = useContext(ListContext);
  return { now: asOf ?? new Date().toISOString(), timeZone: useWorkspaceZone() ?? "UTC" };
}
export const Since = ({ value, format }: { value: string; format: "waited" | "ago" }) => <Time value={value} {...useClock()} format={format} />;

/** Who it came from, in the head of the panel. An agent begins no sentence here: "Asked by an agent". Every other name is a title. */
export const Asked = ({ kind, by: { kind: who, label, href } }: { kind: ReviewKind; by: ReviewAskedBy }) => (
  <span className="rq-by">{askedWord(kind)} <RowFact as={Link} text={who === "agent" ? label.replace(/^A/, "a") : label} href={href} /></span>
);

/** The fold with what the store keeps about this revision; nothing without any. `detail`: said beside its name. */
export function Revision({ revision, detail }: { revision: readonly { label: string; value: string }[]; detail?: string }) {
  if (!revision.length) return null;
  return (
    <div className="dodd-panel-section">
      <Disclosure label="Revision details" detail={detail}><dl className="rq-facts">{revision.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl></Disclosure>
    </div>
  );
}

/** Keeps a part of the open item in the address, without an entry in the history. */
function setPart(name: "pane" | "file", value: string | null) {
  const to = new URL(window.location.href);
  if (value === null) to.searchParams.delete(name);
  else to.searchParams.set(name, value);
  window.history.replaceState(null, "", to);
}
/** The tabs stand in the header and their panels in the body: both follow the address. */
export function Panes({ files, children }: { files: readonly unknown[]; children: ReactNode }) {
  const pane = useSearchParams().get("pane");
  return (
    <LocalTabs id="review-pane" tabs={[{ id: "summary", label: "Summary" }, { id: "compare", label: "Compare files", count: files.length }]} value={pane === "compare" ? pane : "summary"} onValueChange={(to) => setPart("pane", to === "compare" ? to : null)}>
      {children}
    </LocalTabs>
  );
}

/** `after`: what the second version is called. */
export function Compare({ files, after }: { files: readonly ReviewFile[]; after: string }) {
  const at = Number(useSearchParams().get("file") ?? 1) - 1;
  const file = files[at] ? at : 0;
  const compared = useMemo(() => files.map((f): ComparedFile => ({ path: f.path, before: f.before, after: f.proposed, firstLine: f.line, stale: f.holds === "other", cut: f.cut, fault: f.fault })), [files]);
  const { note } = files[file]!;
  return (
    <div className="dodd-panel-section">
      {note ? <p className="rq-line">{note}</p> : null}
      <CompareFiles files={compared} file={file} onFileChange={(to) => setPart("file", to ? String(to + 1) : null)} sides={["Before", after]} />
    </div>
  );
}

/** Shows the files. The name that was pressed goes out of view with its tab, so the focus goes to the tab that shows now. */
function openFile(pressed: HTMLElement, at: number) {
  pressed.closest(".dodd-panel")?.querySelector<HTMLElement>("[role='tab'][aria-selected='false']")?.focus();
  setPart("file", at ? String(at + 1) : null);
  setPart("pane", "compare");
}
/** The files by name, each a button that opens it beside its other version. `words`: of one that wasn't there before, of one that isn't after, and of any other. */
export function Files({ files, words: [added, removed, changed], level }: { files: readonly ReviewFile[]; words: readonly [string, string, string]; level: 2 | 3 }) {
  if (!files.length) return null;
  return (
    <PanelSection title="Files" count={files.length} level={level}>
      <ul className="rq-list">
        {files.map((f, i) => (
          <li key={f.path}>
            <Button variant="quiet" onClick={(e) => openFile(e.currentTarget, i)}>{f.path}</Button> <span>{f.fault ? "can't be shown" : f.before === null ? added : f.proposed === null ? removed : changed}</span>
          </li>
        ))}
      </ul>
    </PanelSection>
  );
}

export function Facts({ facts }: { facts: readonly { label: string; value: string; href?: string | null }[] }) {
  if (!facts.length) return null;
  return (
    <div className="dodd-panel-section">
      <dl className="rq-facts">{facts.map((f) => <div key={`${f.label} ${f.value}`}><dt>{f.label}</dt><dd>{f.href ? <TextLink as={Link} href={f.href} className="rq-way" label={f.value} /> : f.value}</dd></div>)}</dl>
    </div>
  );
}

/** The document of an item. What an agent wrote beside its question has a box, as every text that isn't Dodd's. `asked`: the heading for the other kinds. */
export const Words = ({ kind, text, asked, level }: { kind: ReviewKind; text: CleanHtml; asked: string; level: 2 | 3 }) => {
  const title = textTitle(kind, asked), document = <RenderedDocument html={text} headingLevel={level === 2 ? 3 : 4} />;
  return <PanelSection title={title} level={level}>{title === asked ? document : <div className="rq-theirs">{document}</div>}</PanelSection>;
};

/** One kind of evidence, under its name. */
export function Part({ name, level, children }: { name: string; level: 2 | 3; children: ReactNode }) {
  const Heading = level === 2 ? "h3" : "h4";
  return <div className="rq-part"><Heading>{name}</Heading><ul className="rq-list">{children}</ul></div>;
}

/** Texts as somebody wrote them. */
export function Texts({ texts, level }: { texts: readonly { label: string; value: string; code: boolean }[]; level: 2 | 3 }) {
  return texts.map((t) => t.label === TECHNICAL ? <div key={t.label} className="dodd-panel-section"><Disclosure label={t.label}><CodeBlock code={t.value} numbers={false} /></Disclosure></div> : <PanelSection key={t.label} title={t.label} level={level}>{t.code ? <CodeBlock code={t.value} numbers={false} /> : <p className="rq-line rq-written rq-theirs">{t.value}</p>}</PanelSection>);
}
