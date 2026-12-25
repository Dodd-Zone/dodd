// The page's recent errors, for the "Technical details" of a feedback report (docs/dashboard/feedback.md).
// Held in memory, gone with a reload, sent nowhere.
//
// Those details must never hold a token, a folder, a person's name or the name of a task or project, and
// no filter can promise that about free text. So a line is put together from words that are all known
// here: the time, a method, the route of the dashboard's API that was asked, with ":id" for every part
// a caller names, a status, or the kind of an error. No message, no query, no stack.
//
// Client-safe and pure up to installPageErrors(). scripts/page-errors.selftest.ts holds ROUTES to app/api.

// One route a line, sorted, so that two changes seldom meet.
/** The routes under app/api. */
export const ROUTES: readonly string[] = [
  "activation",
  "activity",
  "brief",
  "bulk-read",
  "counts",
  "decisions",
  "decisions/[id]/answer",
  "decisions/[id]/withdraw",
  "feed",
  "feed/events",
  "feedback",
  "feedback/[id]",
  "feedback/[id]/image",
  "feedback/context",
  "feedback/record",
  "fs",
  "health",
  "health/content",
  "health/events",
  "health/problem",
  "inbound",
  "inbound/archive",
  "inbound/promote",
  "inbound/record",
  "inbox",
  "inbox/archive",
  "inbox/events",
  "inbox/note",
  "inbox/record",
  "inbox/restore",
  "inbox/triage",
  "install/history",
  "install/update",
  "items",
  "items/create",
  "items/move-inbox",
  "items/preview",
  "items/render",
  "jobs",
  "jobs/[name]",
  "jobs/[name]/enabled",
  "jobs/[name]/log",
  "jobs/[name]/note",
  "jobs/[name]/schedule",
  "jobs/[name]/trigger",
  "jobs/facts",
  "jobs/outside",
  "jobs/pause",
  "jobs/record",
  "knowledge-updates",
  "lesson",
  "lessons",
  "lessons/[id]",
  "lessons/candidates",
  "library/events",
  "library/picture",
  "library/record",
  "missions/events",
  "missions/full",
  "missions/move",
  "missions/record",
  "names",
  "overview/events",
  "packs/[id]/enabled",
  "project-context",
  "projects/[key]",
  "projects/[key]/app/actions",
  "projects/[key]/app/capabilities",
  "projects/[key]/app/grants",
  "projects/[key]/assets/logo",
  "projects/[key]/documents/[tab]",
  "projects/[key]/feeds",
  "projects/[key]/settings",
  "projects/[key]/source",
  "projects/[key]/worktrees",
  "projects/events",
  "proposals",
  "providers/homes",
  "pulse",
  "reports",
  "reports/read",
  "reports/render",
  "review/ask-for-changes",
  "review/history",
  "review/history/record",
  "review/item",
  "review/queue",
  "review/record",
  "review/reject-several",
  "roadmaps",
  "roadmaps/events",
  "roadmaps/pr-status",
  "rounds/dismiss",
  "rounds/document",
  "rounds/draft",
  "rounds/events",
  "rounds/record",
  "rounds/send",
  "rounds/take",
  "rounds/undo",
  "search",
  "sessions",
  "sessions/[id]/track",
  "sessions/list",
  "sessions/record",
  "tags",
  "tasks",
  "tasks/[id]",
  "tasks/[id]/comments",
  "tasks/[id]/sessions",
  "tasks/links",
  "tasks/projects",
  "tasks/record",
  "tasks/settings",
  "tasks/trash",
  "tasks/usage",
  "ties",
  "versions/record",
  "views",
  "workspace-config",
];
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const ERRORS = new Set(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError", "AggregateError", "SecurityError", "QuotaExceededError", "NotFoundError", "NotAllowedError", "DataCloneError", "InvalidStateError", "NetworkError", "TimeoutError"]);
export const KEPT = 10;

const named = (word: string) => word.startsWith("[");
const PATTERNS = ROUTES.map((route) => route.split("/"));
/** Which of two routes that fit the same address the dashboard takes: a fixed word before a named part. */
const weight = (route: string[]) => route.map((word) => (named(word) ? "0" : "1")).join("");

/** `/api/tasks/T-0001?x=1` as `/api/tasks/:id`, an address no route takes as `/api/:id`; null for what is not an address of this dashboard's API. */
export function apiAddress(url: string, origin: string): string | null {
  const to = URL.parse(url, origin);
  if (!to || to.origin !== origin) return null;
  const [first, ...rest] = to.pathname.split("/").filter(Boolean);
  if (first !== "api") return null;
  const route = PATTERNS.filter((words) => words.length === rest.length && words.every((word, i) => named(word) || word === rest[i]))
    .sort((a, b) => weight(b).localeCompare(weight(a)))[0];
  return `/api/${route ? route.map((word) => (named(word) ? ":id" : word)).join("/") : ":id"}`;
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
