// Client-safe helpers for answering a question from a page (Needs you, Roadmap):
// the request body a button sends, and what the response means for the page.

/** A request id for one shown question: 32 hex characters, from
 *  crypto.getRandomValues, which also works on non-secure origins. */
export function newRequestId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The answer body: with the precondition the page showed and its request id
 *  (a numbered claim), or only the choice when the page had no precondition. */
export function answerBody(choice: string, expected?: string, requestId?: string): Record<string, string> {
  return expected && requestId ? { choice, expected, request_id: requestId } : { choice };
}

export interface AnswerOutcome {
  ok: boolean;
  /** Reload the page's data: after a save, and after a 409 (the question changed). */
  refresh: boolean;
  /** Shown to the user: the error, or a saved answer whose delivery did not complete. */
  message: string | null;
}

type Delivery = { status?: string; error?: string };

export function answerOutcome(status: number, data: { error?: string; delivery?: Delivery }): AnswerOutcome {
  if (status === 409) return { ok: false, refresh: true, message: data.error ?? "This question changed since the page loaded; reloading." };
  if (status < 200 || status >= 300) return { ok: false, refresh: false, message: data.error ?? `HTTP ${status}` };
  const d = data.delivery;
  if (d?.status === "no-task") return { ok: true, refresh: true, message: "Saved, but the task this question named no longer exists, so the answer was not delivered to it." };
  if (d?.status === "error" || d?.status === "busy" || d?.status === "damaged") return { ok: true, refresh: true, message: `Saved; delivery to the task is still pending${d.error ? `: ${d.error}` : "."}` };
  return { ok: true, refresh: true, message: null };
}
