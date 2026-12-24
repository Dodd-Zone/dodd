"use client";

// What a report or app of a project may do only after a press here: open a link in the web, or send a request that leaves this PC. An
// address that Dodd doesn't open is shown here, to be copied.
// The guard of the plugin knows `data-confirm` and `pj-confirm-title` (plugins/dodd/hooks/lessons-hook.mjs), so that no agent presses Send.

import type { MouseEvent, RefObject } from "react";
import { Button, CopyButton, Dialog, RiskMark, usePressGuard } from "@dodd/ui";

export type Question = { n?: number } & (
  | { kind: "link"; href: string }
  | { kind: "address"; href: string }
  | { kind: "request"; id: string; action: string; input: unknown; digest: string; prompt: { action: string; destination: string; effect: string } }
);

/** The focus starts on Cancel, and a press in the first half second counts for nothing, also one on the cross or beside the dialog: the frame decides when it asks, and may do that under a press or a key that was meant for the page. */
export function DocumentQuestion({ question, from, cancel, onAnswer }: { question: Question; from: string; cancel: RefObject<HTMLButtonElement | null>; onAnswer: (yes: boolean) => void }) {
  const tooSoon = usePressGuard(true);
  const press = (yes: boolean) => (e: MouseEvent) => { if (!tooSoon(e)) onAnswer(yes); };
  /** Escape and Back come without a press. */
  const no = (e?: MouseEvent) => { if (!e || !tooSoon(e)) onAnswer(false); };
  const back = <Button ref={cancel} onClick={press(false)}>Cancel</Button>;
  if (question.kind === "link") {
    return (
      <Dialog className="dodd-project-question" title="Open a link outside Dodd?" onClose={no} start={cancel} footer={<div data-part="buttons">{back}<Button variant="primary" onClick={press(true)}>Open link</Button></div>}>
        <p>{from} wants to open this address in a new tab:</p>
        <p><code>{question.href}</code></p>
      </Dialog>
    );
  }
  if (question.kind === "address") {
    return (
      <Dialog className="dodd-project-question" title="Dodd can't open this link" onClose={no} start={cancel} footer={<div data-part="buttons"><Button ref={cancel} onClick={press(false)}>Close</Button></div>}>
        <p>{from} leads to an address without https. Copy it to open it yourself:</p>
        <p data-part="address"><code>{question.href}</code> <CopyButton value={question.href} label="Copy the address" words="Copy" /></p>
      </Dialog>
    );
  }
  const { action, prompt } = question;
  return (
    <Dialog
      className="dodd-project-question" title={<span id="pj-confirm-title">Send this request?</span>} data-confirm={action} onClose={no} start={cancel}
      footer={<div data-part="buttons">{back}<Button variant="primary" data-confirm-send="" onClick={press(true)}>Send</Button></div>}
    >
      <RiskMark risk="outside" />
      <dl>
        <dt>Effect</dt><dd>{prompt.effect}</dd>
        <dt>Destination</dt><dd><code>{prompt.destination}</code></dd>
        <dt>From</dt><dd>{from}</dd>
      </dl>
      <p>This leaves this computer and can’t be taken back.</p>
    </Dialog>
  );
}
