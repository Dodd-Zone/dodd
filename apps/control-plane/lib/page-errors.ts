// The page's recent errors, for the "Technical details" of a feedback report (docs/dashboard.md,
// "Feedback"). Held in memory, gone with a reload, sent nowhere.
//
// Those details must never hold a token, a folder, a person's name or the name of a task or project, and
// no filter can promise that about free text. So a line is put together from words that are all known
// here: the time, a method, an address of the dashboard's API with every part that is not one of its own
// words as ":id", a status, or the kind of an error. No message, no query, no stack.
//
// Client-safe and pure up to installPageErrors(). scripts/page-errors.selftest.ts holds SEGMENTS to app/api.

/** The fixed words of the addresses under app/api. */
export const SEGMENTS: ReadonlySet<string> = new Set([
  "actions", "activation", "activity", "answer", "app", "archive", "ask-for-changes", "assets", "brief", "bulk-read", "candidates", "capabilities",
  "comments", "content", "context", "counts", "create", "decisions", "documents", "enabled", "events", "feed", "feedback", "feeds", "fs", "grants",
  "health", "history", "image", "inbound", "inbox", "install", "item", "items", "jobs", "knowledge-updates", "lessons", "library", "link", "links",
  "list", "logo", "missions", "move", "move-inbox", "next-steps", "note", "packs", "pause", "pr-status", "preview", "project-context", "projects",
  "proposals", "pulse", "queue", "read", "record", "reject-several", "render", "repair", "reports", "review", "roadmaps", "schedule", "search",
  "sessions", "settings", "tags", "task", "tasks", "ties", "track", "trash", "triage", "trigger", "update", "views", "withdraw", "workspace-config",
]);
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const ERRORS = new Set(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError", "AggregateError", "SecurityError", "QuotaExceededError", "NotFoundError", "NotAllowedError", "DataCloneError", "InvalidStateError", "NetworkError", "TimeoutError"]);
export const KEPT = 10;

/** `/api/tasks/T-0001?x=1` as `/api/tasks/:id`; null for what is not an address of this dashboard's API. */
export function apiAddress(url: string, origin: string): string | null {
  const to = URL.parse(url, origin);
  if (!to || to.origin !== origin) return null;
  const [first, ...rest] = to.pathname.split("/").filter(Boolean);
  if (first !== "api") return null;
  return `/api/${rest.map((part) => (SEGMENTS.has(part) ? part : ":id")).join("/")}`;
}

const lines: string[] = [];
const clock = (at: Date) => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
function add(what: string, at = new Date()): void {
  lines.push(`${clock(at)} ${what}`);
  if (lines.length > KEPT) lines.splice(0, lines.length - KEPT);
}

/** A request to the API that failed: `status` is a number, or "no answer". */
export function recordRequest(method: string, url: string, status: number | "no answer", origin: string, at?: Date): void {
  const address = apiAddress(url, origin);
  if (!address) return;
  const verb = method.toUpperCase();
  add(`${METHODS.has(verb) ? verb : "?"} ${address} ${status}`, at);
}

/** An error of the page's own code: its kind only. */
export function recordError(error: unknown, at?: Date): void {
  const name = (error as { name?: unknown } | null | undefined)?.name;
  add(typeof name === "string" && ERRORS.has(name) ? name : "Error", at);
}

/** Oldest first. */
export const recentErrors = (): string[] => [...lines];
export const forgetErrors = (): void => void lines.splice(0);

let installed = false;
/** Watches the page: errors nobody caught, and requests to the API that failed. It changes nothing about either. */
export function installPageErrors(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (e) => recordError(e.error));
  window.addEventListener("unhandledrejection", (e) => recordError(e.reason));
  const real = window.fetch;
  window.fetch = function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = typeof Request === "function" && input instanceof Request ? input : null;
    const method = init?.method ?? request?.method ?? "GET";
    const url = request ? request.url : String(input);
    const answer = real.call(window, input, init);
    answer.then(
      (res) => { if (res.status >= 500) recordRequest(method, url, res.status, window.location.origin); },
      // Given up by the page itself (a newer search, a closed panel): nothing went wrong.
      (e: unknown) => { if ((e as { name?: unknown } | null)?.name !== "AbortError" && !(init?.signal ?? request?.signal)?.aborted) recordRequest(method, url, "no answer", window.location.origin); },
    );
    return answer;
  };
}
