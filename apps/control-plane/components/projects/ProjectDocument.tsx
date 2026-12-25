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
// So nothing here may ever give the frame focus: that would count as the owner's input.

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button, InlineAlert, LinkButton, Skeleton } from "@dodd/ui";
import { askDashboard, untilBack } from "@/components/page/page-asks";
import { toast } from "@/components/shell/ToastHost";
import type { ActionRights } from "@/lib/project-access";
import { BRIDGE_VERSION, MAX_MESSAGE, READ_ACTIONS, bridgeMessage, frameNonce, foldsGate, navigationTarget, readyWithNonce, type Folds } from "@/lib/project-bridge";
import { refusedLink } from "@/lib/refused-link";
import { useProjectPage } from "./project-context";
import { DocumentQuestion, type Question } from "./DocumentQuestion";
import { TabLink } from "./TabLink";
import { useDeadFrame } from "./use-dead-frame";

type Artifact = { algorithm: "sha256"; digest: string; bytes: number };
type Answer = { ok: boolean; result?: unknown; code?: string; digest?: string; prompt?: { action: string; destination: string; effect: string } };

/** How long the document may take until the page says that something is wrong. */
const START_MS = 5000;
/** A frame is as tall as its report says, up to here (kit.js has the same number). */
const TALLEST = 100_000;
/** So long after a new frame has started the page still keeps the room of the one before: the new one settles its height meanwhile. */
const SETTLE_MS = 1000;
/** So close together a refused request and the press that the browser reports after it belong together. */
const PRESS_MS = 300;
/** A document that Dodd serves has sent its first message when it is loaded. */
const REFUSED_MS = 150;
/** More questions than that at once come from no press: the rest are declined. */
const MOST_QUESTIONS = 5;

interface DocumentProps {
  projectKey: string;
  tab: string;
  src: string;
  mode: "report" | "app";
  label: string;
  artifact?: Artifact;
  /** What the app may do, by the name it calls it. Not there while the grants can't be read. */
  access?: ActionRights;
}

/** The room of the lines over the report. What stands there all the time doesn't count, so its fold that the reader opens doesn't either. */
function linesAbove(root: HTMLElement) {
  const report = root.querySelector(":scope > [data-mode]")!.getBoundingClientRect().top;
  const about = root.querySelector(":scope > [data-part='about']")!.getBoundingClientRect().height;
  return report - root.parentElement!.getBoundingClientRect().top - about;
}

/**
 * A line that comes or goes above the report, such as the one about a newer version, moves what is under it. For a reader who is down in the
 * report the page moves along, so the text stays where it is in the window. `above`: the room of the lines the last time.
 */
function keepPlace(root: HTMLElement, above: RefObject<number | null>) {
  const now = linesAbove(root), by = above.current === null ? 0 : now - above.current;
  above.current = now;
  if (!by) return;
  const report = root.querySelector(":scope > [data-mode]")!.getBoundingClientRect().top;
  let box = root.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (report - by < (box?.getBoundingClientRect().top ?? 0)) (box ?? document.scrollingElement!).scrollTop += by;
}

/** The folds that the reader left in the frame of a report, and the version it showed. Kept while that tab of the project is shown, nowhere else. */
type Left = Folds & { version: string; file?: string };

/** What stands on the page: the version of the document and the last reading of it, and which frame of it. */
interface Shown<T> {
  version: string;
  of: T;
  tries: number;
  /** Its document has started: there is something to read, which nothing takes away without a press. */
  drawn: boolean;
  /** Reload was pressed at this reading: what the next one brings is shown, too. */
  asked: object | null;
}

/**
 * `version`: what the document is made of. Another one gets a new frame, and so does Reload: of a report once it has read the page again and
 * found the document there. A report that is being read keeps its frame
 * until the reader asks for the new version. `read`: what the page has read, another object with each reading. `about` stands over the
 * document and `notices` over its card, both said of the version in the frame. `lost`: the latest reading has no document; a report that is
 * being read stays under that line (`below`), and else only the line stands there.
 */
export function ProjectDocument<T extends object>({ version, read, fileOf, about, notices, lost, fresh = 0, reload = true, ...document }: DocumentProps & {
  /** Goes up when the owner has had the file made anew: the new one is shown without another press. */
  fresh?: number;
  /** False: another button stands for it. */
  reload?: boolean;
  /** Of a report: its file. The same tab with another file is another report. */
  fileOf?: (read: T) => string;
  version: string; read: T; about?: (read: T) => ReactNode; notices?: (read: T) => ReactNode; lost?: (below: boolean) => ReactNode;
}) {
  const { refresh, refreshing, changed } = useProjectPage();
  const root = useRef<HTMLDivElement>(null);
  const folds = useRef<Left>(null);
  const [shown, setShown] = useState<Shown<T>>({ version, of: read, tries: 0, drawn: false, asked: null });
  const reading = !lost && shown.asked !== null && shown.asked !== read; // the one that Reload asked for has arrived
  if (reading) setShown({ version, of: read, tries: shown.tries + 1, drawn: false, asked: null });
  else if (shown.version !== version && (document.mode !== "report" || !shown.drawn)) setShown({ version, of: read, tries: shown.tries, drawn: false, asked: null });
  else if (shown.version === version && shown.of !== read) setShown({ ...shown, of: read, asked: null });
  else if (lost && shown.asked) setShown({ ...shown, asked: null }); // it brought no document: a later one waits for a press
  /** The file has changed under a report that is being read. */
  const newer = shown.version !== version && document.mode === "report" && shown.drawn;
  const said = newer ? shown.of : read;
  const above = useRef<number>(null);
  useLayoutEffect(() => {
    if (root.current) keepPlace(root.current, above);
    else above.current = null;
  });
  // A turned phone or a narrower window breaks the lines into other lines. No line came or went, so the page stays where it is: what the
  // lines take now is measured again. It runs after the effect above, which has moved the page for a line by then.
  const bare = Boolean(lost) && !shown.drawn; // nothing but the line stands here
  useEffect(() => {
    const around = root.current?.parentElement;
    if (!around) return;
    const sizes = new ResizeObserver(() => { if (root.current) above.current = linesAbove(root.current); });
    sizes.observe(around);
    return () => sizes.disconnect();
  }, [bare]);
  /** The room of the frame that is replaced stays until the next one has its height, so the page doesn't move. */
  const [room, setRoom] = useState(0);
  useEffect(() => {
    if (!room) return;
    // Reload asks first: until its reading has arrived, and then the frame that it starts, the room is held longer.
    const timer = setTimeout(() => setRoom(0), shown.drawn && !shown.asked ? SETTLE_MS : START_MS);
    return () => clearTimeout(timer);
  }, [room, shown.drawn, shown.asked]);
  /** The last reading, also for what waits until Dodd is back. */
  const latest = useRef(read);
  useLayoutEffect(() => { latest.current = read; });
  /** A new frame, with the newest version, at the same place in the page. */
  const anew = () => {
    setRoom(root.current?.offsetHeight ?? 0);
    setShown((was) => ({ version, of: read, tries: was.tries + 1, drawn: false, asked: null }));
  };
  const drawn = useCallback(() => setShown((was) => (was.drawn ? was : { ...was, drawn: true })), []);
  /** The reading whose document was refused, and the version that has had a second frame for it. */
  const refused = useRef<{ read: object; version: string }>(null), second = useRef("");
  /** The version whose frame got no presses and has had a new one for it. Once, so that it never goes round. */
  const renewed = useRef("");
  /** Gives it a new frame, or says that it has had one. */
  const renew = () => {
    if (lost || renewed.current === shown.version) return false; // a new frame of a file that can't be read now would show nothing
    renewed.current = shown.version;
    anew();
    return true;
  };
  /** Reload or Retry was pressed and its reading is on the way. Only then they are busy: a busy button refuses the press, and the page also reads by itself. */
  const [pressed, setPressed] = useState(false);
  const [wasReading, setWasReading] = useState(refreshing);
  if (wasReading !== refreshing) {
    setWasReading(refreshing);
    if (!refreshing) setPressed(false);
  }
  const busy = pressed && refreshing;
  /** A new frame loads its document from Dodd. While nobody answers, the open report stays, and it goes on once Dodd is back. */
  const whenThere = (go: () => void) => void askDashboard().then((answer) => (answer === "away" ? untilBack().then(go) : go()));
  /**
   * Of a report: reads the page again, and the frame is replaced when that reading is here. A document that it can't find any more stays open
   * under its line. An app has nothing that stays: its new frame starts at once.
   */
  const ask = () => {
    refused.current = null; // the next reading must not start one more over the frame that it starts
    second.current = renewed.current = "";
    if (document.mode === "report") {
      setRoom(root.current?.offsetHeight ?? 0);
      setShown((was) => ({ ...was, asked: latest.current }));
    } else anew();
    refresh();
  };
  // `pressed` is set where the press's own reading starts: set before, it would be cleared by a reading of the page that ends meanwhile.
  const again = () => {
    if (lost) {
      setPressed(true);
      return refresh(); // what is open stays; once the file is back, a newer version is announced like any other
    }
    whenThere(() => {
      setPressed(true);
      ask();
    });
  };
  useEffect(() => {
    const was = refused.current;
    if (!was || was.read === read) return;
    refused.current = null;
    // The same words as before, so the refused frame would stay. Once: what is refused again is said there.
    if (was.version !== version || second.current === version) return;
    second.current = version;
    setShown((was) => ({ ...was, tries: was.tries + 1 }));
  }, [read, version]);
  const brought = useRef(fresh);
  useEffect(() => {
    if (brought.current === fresh) return;
    brought.current = fresh;
    ask();
  }, [fresh]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each new file
  const show = () => {
    root.current?.focus({ preventScroll: true }); // at the press: the button goes with the line it stands in
    whenThere(ask);
  };
  /** A question of the document is open; an address that is only shown asks nothing. */
  const asking = useRef(false);
  useEffect(() => {
    if (!asking.current) return;
    asking.current = false;
    toast(`${document.label} has changed, so its question is gone. What it asked for was not done.`);
  }, [shown.version]); // eslint-disable-line react-hooks/exhaustive-deps -- only a new version takes a question away
  if (lost && !shown.drawn) return lost(false);
  return (
    <>
      {notices?.(said)}
      <div ref={root} tabIndex={-1} className="dodd-project-document dodd-focus" style={room ? { minHeight: room } : undefined}>
        <div data-part="about">
          <div data-part="words">{about?.(said)}</div>
          {reload ? <Button variant="secondary" icon="refresh" busy={busy} busyLabel="Reloading…" onClick={again}>Reload</Button> : null}
        </div>
        {lost ? <div data-part="lost">{lost(true)}</div> : newer ? <div data-part="newer"><InlineAlert tone="info" text="This report has a newer version." action={<Button variant="secondary" onClick={show}>Show it</Button>} /></div> : null}
        <Frame key={`${shown.version}:${shown.tries}`} {...document} file={fileOf?.(said)} version={shown.version} folds={folds} onRetry={again} onDrawn={drawn} onRefused={() => { refused.current = { read, version }; changed(); }} onRevoked={changed} onDead={renew} asking={asking} retrying={busy} focusAfter={root} />
      </div>
    </>
  );
}

function Frame({ projectKey, tab, src, mode, label, artifact, access, file, version, folds, onRetry, onDrawn, onRefused, onRevoked, onDead, asking, retrying, focusAfter }: DocumentProps & { file?: string; version: string; folds: RefObject<Left | null>; onRetry: () => void; onDrawn: () => void; onRefused: () => void; onRevoked: () => void; onDead: () => boolean; asking: RefObject<boolean>; retrying: boolean; focusAfter: RefObject<HTMLDivElement | null> }) {
  const router = useRouter();
  const frame = useRef<HTMLIFrameElement>(null);
  const [mayFold] = useState(() => foldsGate());
  const focused = useRef(false);
  /** When a request was refused, because the owner had pressed nothing in the frame yet. */
  const refusedAt = useRef(-Infinity);
  const unseen = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Of the document. null: an app, or a report that uses its window. The frame has the window's height then, less what stands over it. */
  // An app starts with another height than it gets: one whose size never changed was often dead (use-dead-frame.ts).
  const [height, setHeight] = useState<number | null>(mode === "app" ? 480 : null);
  /** An open frame stays with the address it began with. */
  const [address] = useState(src);
  const [ready, setReady] = useState(false);
  useEffect(() => { if (ready) onDrawn(); }, [ready, onDrawn]);
  /** Why there is nothing to see, and whether the frame had the focus then. */
  const [fault, setFault] = useState<{ kind: "timeout" | "navigated"; held: boolean } | null>(null);
  const failed = useCallback((kind: "timeout" | "navigated") => setFault({ kind, held: frame.current !== null && document.activeElement === frame.current }), []);
  // The frame left the document this page served (a link, a refresh, a script): it is closed
  // and nothing it sends counts any more. Our document loads exactly once per frame.
  const loads = useRef(0);
  // The frame gets its src only after this component mounted, so its load listener sees the first load.
  const [mounted, setMounted] = useState(false);
  const silent = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The channel (D28): a nonce in this document's URL fragment, then a MessagePort. The window
  // carries only `ready` with the nonce; the port is live after the kit's `hello` repeats it.
  const nonce = useRef("");
  const port = useRef<MessagePort | null>(null);
  const live = useRef(false);
  useEffect(() => {
    nonce.current = frameNonce();
    setMounted(true);
    return () => { port.current?.close(); port.current = null; live.current = false; clearTimeout(unseen.current); clearTimeout(silent.current); };
  }, []);
  /** The action that was refused, and what works through it as far as the page knows. It is said until something more does. */
  const [refused, setRefused] = useState<{ action: string; title?: string; rights?: string[] } | null>(null);
  const { title = refused?.title ?? refused?.action, rights = [] } = (refused && access?.[refused.action]) || {};
  if (refused && access && refused.rights?.join() !== rights.join()) setRefused(refused.rights && rights.some((id) => !refused.rights!.includes(id)) ? null : { ...refused, title, rights });
  /** What the page says the app may do, the same as last read, and the actions whose refusal had it read again. */
  const granted = useRef(access), known = useRef(access), reread = useRef(new Set<string>());
  useEffect(() => { granted.current = access; if (access) known.current = access; }, [access]);
  /** One after the other: the first one is shown. */
  const [questions, setQuestions] = useState<Question[]>([]);
  const waiting = useRef<Question[]>([]);
  const asked = useRef(0);
  /** Cancel of the question that is open. */
  const cancel = useRef<HTMLButtonElement>(null);
  const keep = useCallback((next: Question[]) => { waiting.current = next; asking.current = next.some((q) => q.kind !== "address"); setQuestions(next); }, [asking]);
  /** `n` is ours: the frame chooses its ids, and two questions with one id would be one dialog. */
  const ask = useCallback((question: Question) => keep([...waiting.current, { ...question, n: ++asked.current }]), [keep]);
  /** An address is asked about, or shown, once at a time. */
  const askOnce = useCallback((question: Extract<Question, { href: string }>) => {
    if (waiting.current.length < MOST_QUESTIONS && !waiting.current.some((q) => "href" in q && q.href === question.href)) ask(question);
  }, [ask]);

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
    if (!live.current) return; // the frame is closed: nobody waits for it
    if (!answer.ok && answer.code === "confirm-required" && answer.digest && answer.prompt) {
      if (waiting.current.length >= MOST_QUESTIONS) return reply(id, { ok: false, code: "declined" });
      ask({ kind: "request", id, action, input, digest: answer.digest, prompt: answer.prompt });
      return;
    }
    if (!answer.ok && answer.code === "out-of-scope") {
      // While the grants can't be read, any right that is there afterwards is news.
      setRefused(granted.current ? { action } : { action, title: known.current?.[action]?.title, rights: [] });
      // The page may still say that it is granted. Once: an app that asks again and again must not have the page read each time.
      if (granted.current?.[action]?.rights.length && !reread.current.has(action)) { reread.current.add(action); onRevoked(); }
    } else if (answer.ok) {
      setRefused((was) => (was?.action === action ? null : was));
      reread.current.delete(action);
    }
    reply(id, answer);
  }, [artifact?.digest, projectKey, reply, ask, onRevoked]); // eslint-disable-line react-hooks/exhaustive-deps -- the digest is the artifact

  /** The answer to the first question. */
  const answered = (yes: boolean) => {
    const [question, ...rest] = waiting.current;
    if (!question) return;
    keep(rest);
    if (question.kind === "link") {
      if (yes) window.open(question.href, "_blank", "noopener,noreferrer");
    } else if (question.kind === "address") {
      // It was only shown.
    } else if (yes) void call(question.id, question.action, question.input, question.digest);
    else reply(question.id, { ok: false, code: "declined" });
  };

  // After the last question the focus stays at this document: to the frame it may not go back.
  const open = questions.length > 0, wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body) focusAfter.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open, focusAfter]);

  useEffect(() => {
    // The frame took focus through the owner's input in this page view: the window loses
    // focus to the iframe element. A new page view starts unfocused.
    const onBlur = () => setTimeout(() => {
      if (!frame.current || document.activeElement !== frame.current) return;
      // The request of a very quick press is here before the browser reports the press, and was refused. Nothing to say if the press sends another one.
      if (!focused.current && performance.now() - refusedAt.current < PRESS_MS) unseen.current = setTimeout(() => toast("The app's request came before Dodd saw your press, so nothing was sent. Press again."), PRESS_MS);
      focused.current = true;
      // The browser reports a quick press in the frame only after the question it asked is open: the focus belongs to the question.
      cancel.current?.focus();
    }, 0);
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
      if (m.type === "resize") setHeight(m.fills ? null : Math.max(120, Math.min(TALLEST, Math.round(m.height!))));
      else if (m.type === "folds") { if (mode === "report" && mayFold(performance.now())) folds.current = { version, file, all: m.all!, list: m.folds! }; }
      else if (m.type === "navigate") {
        const target = navigationTarget(m.href, window.location.origin);
        // Another tab of this project takes the place of this one, as in the tab strip (TabLink).
        if (target?.kind === "dashboard" && target.href.startsWith(`/projects/${projectKey}?`)) router.replace(target.href, { scroll: false });
        else if (target?.kind === "dashboard") router.push(target.href);
        else if (target?.kind === "external") askOnce({ kind: "link", href: target.href });
        // A report sends one only for a press; an app can send as many as it likes.
        else if (!target && (mode === "report" || focused.current)) {
          const no = refusedLink(m.href!, mode, window.location.origin);
          if ("address" in no) askOnce({ kind: "address", href: no.address });
          else toast(no.text, { tone: "error" });
        }
      } else if (m.type === "action") {
        if (mode !== "app") return;
        // Never kept until the press is reported: then a request sent on load would go on with the owner's next press.
        if (!READ_ACTIONS.has(m.action!) && !focused.current) { refusedAt.current = performance.now(); reply(m.id, { ok: false, code: "needs-input" }); return; }
        if (!READ_ACTIONS.has(m.action!)) clearTimeout(unseen.current);
        void call(m.id, m.action!, m.input);
      }
    };
    // The newest of these answers, also for a port that was opened before.
    if (port.current) port.current.onmessage = onPortMessage;
    // The window: only the first `ready` with this document's nonce, before any second load. Every
    // other window message is ignored; the bridge itself runs over the port.
    const onMessage = (event: MessageEvent) => {
      const win = frame.current?.contentWindow;
      if (!win || port.current || loads.current > 1 || event.source !== win || event.origin !== "null") return;
      if (!readyWithNonce(event.data, nonce.current)) return;
      const channel = new MessageChannel();
      port.current = channel.port1;
      channel.port1.onmessage = onPortMessage;
      // A report gets the folds the reader left in the frame before this one.
      const left = mode === "report" && folds.current && folds.current.file === file ? { folds: folds.current.list, all: folds.current.all, same: folds.current.version === version } : {};
      win.postMessage({ dodd: BRIDGE_VERSION, type: "port", ...left }, "*", [channel.port2]);
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("message", onMessage);
    return () => { window.removeEventListener("blur", onBlur); window.removeEventListener("message", onMessage); };
  }, [call, mode, reply, router, askOnce, projectKey, version, file, folds, mayFold]);

  useEffect(() => {
    if (ready || !mounted) return;
    const timer = setTimeout(() => failed("timeout"), START_MS);
    return () => clearTimeout(timer);
  }, [ready, mounted, failed]);

  const left = fault?.kind === "navigated";
  // A report that comes after all is shown. An app that starts late is not: nobody waits for what it does then.
  const late = fault?.kind === "timeout" && !(mode === "report" && ready);
  /** The frame gets no presses, and nothing brought it back. */
  const [dead, setDead] = useState(false);
  // What the owner typed or pressed in it would be gone with the frame: then only the owner decides.
  useDeadFrame(frame, ready && !left && !late, () => { if (focused.current || !onDead()) setDead(true); }, () => setDead(false));
  const it = mode === "app" ? "The app" : "The report";
  const [question] = questions;
  return (
    <div className="pj-doc" data-mode={mode} data-ready={(ready && !left && !late) || undefined}>
      {left || late ? (
        <div data-fallback={fault!.kind}>
          <InlineAlert
            tone="error" takeFocus={fault!.held} onRetry={onRetry} retrying={retrying} focusAfter={focusAfter}
            text={left ? `${it} tried to open another page in its frame, so it was closed.` : `${it} didn't start within 5 seconds${mode === "app" ? ", so it was closed" : ""}.`}
          />
        </div>
      ) : !ready ? <Skeleton label={`Loading ${label}`} rows={8} /> : null}
      {refused && !left && !late ? (
        <div data-refused={refused.action}>
          <InlineAlert tone="info" text={`The app has no access to “${title}”.`} action={<LinkButton as={TabLink} href={`/projects/${encodeURIComponent(projectKey)}?tab=settings#pj-access`} label="App access" />} />
        </div>
      ) : null}
      {dead && !left && !late ? (
        <div data-part="dead">
          <InlineAlert tone="error" text={`${it} doesn't get your presses. Reload the page to use it.`} action={<Button variant="secondary" onClick={() => window.location.reload()}>Reload the page</Button>} />
        </div>
      ) : null}
      {left || (late && mode === "app") ? null : (
        <iframe
          ref={frame}
          title={label}
          src={mounted ? `${address}#n=${nonce.current}` : undefined}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          allow=""
          tabIndex={mode === "report" && !ready ? -1 : undefined}
          aria-hidden={(mode === "report" && !ready) || undefined}
          style={height === null ? undefined : { height }}
          data-tab={tab}
          onLoad={() => {
            if (!mounted) return;
            loads.current += 1;
            // The page names the version it speaks of, and another one is refused: after Back, or when the file changed on the way. So the page is read again, once.
            if (loads.current === 1) silent.current = setTimeout(() => { if (!port.current) onRefused(); }, REFUSED_MS);
            if (loads.current > 1) {
              // Left its document: the channel and the owner's focus end with it, and it isn't started again by itself.
              clearTimeout(silent.current);
              port.current?.close(); port.current = null; live.current = false; focused.current = false;
              keep([]);
              failed("navigated");
            }
          }}
        />
      )}
      {question && !left && !late ? <DocumentQuestion key={question.n} question={question} from={`${label} (${projectKey})`} cancel={cancel} onAnswer={answered} /> : null}
    </div>
  );
}
