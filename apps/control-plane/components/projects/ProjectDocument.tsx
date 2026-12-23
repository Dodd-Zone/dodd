"use client";

// A report or a trusted app in its sandboxed frame, and the bridge (gh-contract 4.3, 4.6,
// 4.9). The frame is `sandbox="allow-scripts"` with no same-origin, form, popup, modal or
// top-navigation right; its document carries its own header policy. The bridge is the only
// way out: a message counts only when it comes from this frame's window with origin "null"
// and is at most 64 KiB. `navigate` follows an allow-listed dashboard path, or an https link
// after the owner confirms it here. `action` (apps only) goes to one fixed route with the
// artifact this page serves; the frame's own fields other than `action` and `input` are
// dropped. A write or proposal is forwarded only after the frame took focus through the
// owner's input in this page view; an outward action always needs the click in this page's
// dialog. Loading and refreshing therefore change nothing.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { BRIDGE_VERSION, MAX_MESSAGE, READ_ACTIONS, bridgeMessage, frameNonce, navigationTarget, readyWithNonce } from "@/lib/project-bridge";

type Artifact = { algorithm: "sha256"; digest: string; bytes: number };
type Answer = { ok: boolean; result?: unknown; code?: string; digest?: string; prompt?: { action: string; destination: string; effect: string } };
type Pending = { id: string; action: string; input: unknown; digest: string; prompt: NonNullable<Answer["prompt"]> };

export function ProjectDocument({ projectKey, tab, src, mode, label, artifact }: {
  projectKey: string; tab: string; src: string; mode: "report" | "app"; label: string; artifact?: Artifact;
}) {
  const router = useRouter();
  const frame = useRef<HTMLIFrameElement>(null);
  const focused = useRef(false);
  const [height, setHeight] = useState(480);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // The frame left the document this page served (a link, a refresh, a script): it is closed
  // and nothing it sends counts any more. Our document loads exactly once per page view.
  const loads = useRef(0);
  const [left, setLeft] = useState(false);
  // The frame gets its src only after this component mounted, so its load listener sees the first load.
  const [mounted, setMounted] = useState(false);
  // The channel (D28): a nonce in this document's URL fragment, then a MessagePort. The window
  // carries only `ready` with the nonce; the port is live after the kit's `hello` repeats it.
  const nonce = useRef("");
  const port = useRef<MessagePort | null>(null);
  const live = useRef(false);
  useEffect(() => {
    nonce.current = frameNonce();
    setMounted(true);
    return () => { port.current?.close(); port.current = null; live.current = false; };
  }, []);
  const [refused, setRefused] = useState<string | null>(null);
  const [external, setExternal] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const reply = useCallback((id: string, answer: Answer) => {
    const { digest: _d, prompt: _p, ...shown } = answer;
    // Only over the live port: never to whatever document is in the frame now.
    if (live.current) port.current?.postMessage({ dodd: BRIDGE_VERSION, type: "reply", id, ...shown });
  }, []);

  const call = useCallback(async (id: string, action: string, input: unknown, confirm?: string) => {
    let answer: Answer;
    try {
      const res = await fetch(`/api/projects/${projectKey}/app/actions`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, input, artifact, ...(confirm ? { confirm } : {}) }),
      });
      answer = (await res.json()) as Answer;
      if (!res.ok && answer.ok !== false) answer = { ok: false, code: "failed" };
    } catch { answer = { ok: false, code: "failed" }; }
    if (!answer.ok && answer.code === "confirm-required" && answer.digest && answer.prompt) {
      setPending({ id, action, input, digest: answer.digest, prompt: answer.prompt });
      return;
    }
    if (!answer.ok && answer.code === "out-of-scope") setRefused(action);
    reply(id, answer);
  }, [artifact, projectKey, reply]);

  useEffect(() => {
    // The frame took focus through the owner's input in this page view: the window loses
    // focus to the iframe element. A new page view starts unfocused.
    const onBlur = () => setTimeout(() => { if (document.activeElement === frame.current) focused.current = true; }, 0);
    const onPortMessage = (event: MessageEvent) => {
      if (loads.current > 1) return;
      let size = Infinity;
      try { size = JSON.stringify(event.data).length; } catch { /* unserialisable */ }
      if (size > MAX_MESSAGE) return;
      const d = event.data as Record<string, unknown> | null;
      if (!live.current) {
        // The first message must repeat the nonce: a page that caught the port without it gets nothing.
        if (d?.dodd === BRIDGE_VERSION && d.type === "hello" && d.nonce === nonce.current) { live.current = true; setReady(true); }
        return;
      }
      const m = bridgeMessage(event.data);
      if (!m || m.type === "ready") return;
      if (m.type === "resize") setHeight(Math.max(120, Math.min(20000, Math.round(m.height!))));
      else if (m.type === "navigate") {
        const target = navigationTarget(m.href);
        if (target?.kind === "dashboard") router.push(target.href);
        else if (target?.kind === "external") setExternal(target.href);
      } else if (m.type === "action") {
        if (mode !== "app") return;
        if (!READ_ACTIONS.has(m.action!) && !focused.current) { reply(m.id, { ok: false, code: "needs-input" }); return; }
        void call(m.id, m.action!, m.input);
      }
    };
    // The window: only the first `ready` with this document's nonce, before any second load. Every
    // other window message is ignored; the bridge itself runs over the port.
    const onMessage = (event: MessageEvent) => {
      const win = frame.current?.contentWindow;
      if (!win || port.current || loads.current > 1 || event.source !== win || event.origin !== "null") return;
      if (!readyWithNonce(event.data, nonce.current)) return;
      const channel = new MessageChannel();
      port.current = channel.port1;
      channel.port1.onmessage = onPortMessage;
      win.postMessage({ dodd: BRIDGE_VERSION, type: "port" }, "*", [channel.port2]);
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("message", onMessage);
    return () => { window.removeEventListener("blur", onBlur); window.removeEventListener("message", onMessage); };
  }, [call, mode, reply, router]);

  useEffect(() => {
    if (mode !== "app" || ready || !mounted) return;
    const timer = setTimeout(() => setFailed(true), 5000);
    return () => clearTimeout(timer);
  }, [mode, ready, mounted]);

  if (left) {
    return (
      <p className="a-banner" data-severity="warn" role="alert" data-fallback="navigated">
        <span>This {mode === "app" ? "app" : "page"} tried to open another page inside its frame, so it was closed. <Link href={`/projects/${projectKey}?tab=${tab}`}>Load it again</Link> or <Link href={`/projects/${projectKey}?tab=overview`}>open the Overview</Link>.</span>
      </p>
    );
  }
  if (failed && !ready) {
    return (
      <p className="a-banner" data-severity="notice" role="status" data-fallback="timeout">
        <span>The app did not start within 5 seconds, so it is not shown. <Link href={`/projects/${projectKey}?tab=overview`}>Open the Overview</Link>.</span>
      </p>
    );
  }
  return (
    <div className="pj-doc" data-mode={mode} data-ready={ready || undefined}>
      {refused ? (
        <p className="a-banner" data-severity="warn" role="alert" data-refused={refused}>
          <span>This view is no longer allowed to use <code>{refused}</code>. <Link href={`/projects/${projectKey}?tab=settings#pj-access`}>Review its access</Link>.</span>
        </p>
      ) : null}
      <iframe
        ref={frame}
        className="pj-frame"
        title={label}
        src={mounted ? `${src}#n=${nonce.current}` : undefined}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        allow=""
        style={{ height }}
        data-tab={tab}
        onLoad={() => {
          if (!mounted) return;
          loads.current += 1;
          if (loads.current > 1) {
            // Left its document: the channel and the owner's focus end with it.
            port.current?.close(); port.current = null; live.current = false; focused.current = false;
            setLeft(true);
          }
        }}
      />
      {external ? (
        <div className="pj-dialog" role="dialog" aria-modal="true" aria-labelledby="pj-ext-title">
          <h2 id="pj-ext-title">Open a link outside Dodd?</h2>
          <p>The page asks to open <code>{external}</code> in a new tab.</p>
          <div className="pj-dialog-actions">
            <button type="button" className="pj-more" onClick={() => setExternal(null)}>Cancel</button>
            <button type="button" className="c-btn c-btn--open" autoFocus onClick={() => { window.open(external, "_blank", "noopener,noreferrer"); setExternal(null); }}>Open link</button>
          </div>
        </div>
      ) : null}
      {pending ? (
        <div className="pj-dialog" role="dialog" aria-modal="true" aria-labelledby="pj-confirm-title" data-confirm={pending.action}>
          <h2 id="pj-confirm-title">Send this request?</h2>
          <dl className="pj-facts">
            <dt>Effect</dt><dd>{pending.prompt.effect}</dd>
            <dt>Destination</dt><dd><code>{pending.prompt.destination}</code></dd>
            <dt>From</dt><dd>{label} ({projectKey})</dd>
          </dl>
          <p>This leaves this machine and cannot be taken back.</p>
          <div className="pj-dialog-actions">
            <button type="button" className="pj-more" onClick={() => { reply(pending.id, { ok: false, code: "declined" }); setPending(null); }}>Cancel</button>
            <button type="button" data-confirm-send className="c-btn c-btn--primary" autoFocus onClick={() => { const p = pending; setPending(null); void call(p.id, p.action, p.input, p.digest); }}>Send</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
