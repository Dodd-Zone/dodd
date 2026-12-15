"use client";

// Markdown as React elements, never as HTML. Used for text the dashboard did
// not write: session transcripts (pasted pages, tool output, HTML fragments)
// and brain dump notes (raw pastes from Slack and the web). There is no
// sanitiser in this app, so marked + dangerouslySetInnerHTML is not an option
// for those. This covers what that text uses: fenced code, headings, bullet
// and numbered lists, tables (kept as monospace), **bold**, `code`, links and
// [[wiki-links]]. Everything else is text.
//
// A <pasted_content> block (what the desktop app wraps a paste in) shows as a
// collapsed "Pasted text" box instead of its raw tags.

import { useState, type ReactNode } from "react";

/** How long a message is before it is shown collapsed. */
const COLLAPSE_CHARS = 1400;

export interface SafeMarkdownLinks {
  /** A [[target|label]] link; omitted, the label shows as text. */
  wiki?: (target: string, label: string, key: string) => ReactNode;
  /** A [label](path) link whose path is not http(s); omitted, the label shows with the path as its tooltip. */
  path?: (path: string, label: string, key: string) => ReactNode;
}

type Block =
  | { kind: "code"; lang: string; text: string }
  | { kind: "paste"; text: string }
  | { kind: "text"; text: string };

function splitBlocks(src: string): Block[] {
  const out: Block[] = [];
  const re = /```([\w+-]*)[^\n]*\n([\s\S]*?)(?:```|$)|<pasted_content\b[^>]*>([\s\S]*?)(?:<\/pasted_content[^>]*>|$)/g;
  let last = 0;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m.index > last) out.push({ kind: "text", text: src.slice(last, m.index) });
    if (m[3] !== undefined) out.push({ kind: "paste", text: m[3].replace(/^\n+|\n+$/g, "") });
    else out.push({ kind: "code", lang: m[1] || "", text: m[2].replace(/\n$/, "") });
    last = re.lastIndex;
    if (m[0] === "") re.lastIndex++;
  }
  if (last < src.length) out.push({ kind: "text", text: src.slice(last) });
  return out;
}

/** **bold**, `code`, [[wiki]], [label](url) and bare http(s) links inside one line. */
function inline(text: string, key: string, links: SafeMarkdownLinks): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[\[([^\]|\n]+?)(?:\|([^\]\n]+))?\]\]|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s)<>"']+)/g;
  let last = 0;
  let i = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[1] !== undefined) out.push(<code key={k}>{m[1]}</code>);
    else if (m[2] !== undefined) out.push(<strong key={k}>{m[2]}</strong>);
    else if (m[3] !== undefined) {
      const target = m[3].trim();
      const label = (m[4] ?? m[3]).trim();
      out.push(links.wiki ? links.wiki(target, label, k) : <span key={k} className="tx-wiki">{label}</span>);
    } else if (m[5] !== undefined) {
      const href = m[6];
      if (/^https?:\/\//.test(href)) {
        out.push(
          <a key={k} href={href} target="_blank" rel="noopener noreferrer">
            {m[5]}
          </a>,
        );
      } else {
        out.push(links.path ? links.path(href, m[5], k) : <span key={k} className="tx-path" title={href}>{m[5]}</span>);
      }
    } else {
      out.push(
        <a key={k} href={m[7]} target="_blank" rel="noopener noreferrer">
          {m[7]}
        </a>,
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/;

function TextBlock({ text, k, links }: { text: string; k: string; links: SafeMarkdownLinks }) {
  const paras = text.split(/\n{2,}/).filter((p) => p.trim());
  return (
    <>
      {paras.map((p, pi) => {
        const lines = p.replace(/^\n+|\n+$/g, "").split("\n");
        const key = `${k}-${pi}`;
        if (lines.every((l) => l.trim().startsWith("|"))) {
          return (
            <pre key={key} className="tx-table">
              {lines.join("\n")}
            </pre>
          );
        }
        const h = lines.length === 1 ? lines[0].match(/^\s*#{1,6}\s+(.*)$/) : null;
        if (h) return <div key={key} className="tx-h">{inline(h[1], key, links)}</div>;
        if (lines.every((l) => BULLET.test(l) || /^\s{2,}\S/.test(l))) {
          const numbered = /^\s*\d/.test(lines[0]);
          const items: string[] = [];
          for (const l of lines) {
            if (BULLET.test(l)) items.push(l.replace(BULLET, ""));
            else items[items.length - 1] += ` ${l.trim()}`;
          }
          const List = numbered ? "ol" : "ul";
          return (
            <List key={key} className="tx-list">
              {items.map((it, ii) => (
                <li key={ii}>{inline(it, `${key}-${ii}`, links)}</li>
              ))}
            </List>
          );
        }
        return (
          <p key={key} className="tx-p">
            {lines.map((l, li) => (
              <span key={li}>
                {li ? <br /> : null}
                {inline(l, `${key}-${li}`, links)}
              </span>
            ))}
          </p>
        );
      })}
    </>
  );
}

function Paste({ text }: { text: string }) {
  const lines = text.split("\n").length;
  return (
    <details className="tx-paste">
      <summary>
        Pasted text <span className="tx-dim">{lines} line{lines === 1 ? "" : "s"}</span>
      </summary>
      <pre>{text}</pre>
    </details>
  );
}

export function SafeMarkdown({
  text,
  truncated = false,
  collapse = true,
  links = {},
}: {
  text: string;
  /** The source was cut before it reached here; says so at the end. */
  truncated?: boolean;
  /** Fold long text behind "Show all" (on by default). */
  collapse?: boolean;
  links?: SafeMarkdownLinks;
}) {
  const long = collapse && text.length > COLLAPSE_CHARS;
  const [open, setOpen] = useState(false);
  const blocks = splitBlocks(text);
  return (
    <div className="tx" data-collapsed={long && !open ? "true" : undefined}>
      <div className="tx-body">
        {blocks.map((b, i) =>
          b.kind === "code" ? (
            <pre key={i} className="tx-code" data-lang={b.lang || undefined}>
              <code>{b.text}</code>
            </pre>
          ) : b.kind === "paste" ? (
            <Paste key={i} text={b.text} />
          ) : (
            <TextBlock key={i} text={b.text} k={String(i)} links={links} />
          ),
        )}
        {truncated && (!long || open) ? <p className="tx-dim">The rest of this message is not shown (it is over 6,000 characters).</p> : null}
      </div>
      {long ? (
        <button type="button" className="tx-more" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? "Show less" : "Show all"}
        </button>
      ) : null}
    </div>
  );
}
