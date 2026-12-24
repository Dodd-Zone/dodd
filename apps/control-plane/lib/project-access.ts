// What App access shows and sends (G9; gh-contract 4.5, 4.6). Pure: the page hands in the
// capability list the grants route reports (`viewCapabilities`), and gets rows in plain words, the
// grant a click would send, and nothing else. Nothing here grants anything: only the owner's click
// on the tab does, through POST /api/projects/<KEY>/app/grants.

export type CapKind = "action" | "save" | "feed" | "trigger";
export type CapReason = "not-registered" | "not-granted" | "not-configured" | "not-declared";

export interface CapabilityInput { kind: CapKind; name: string; state: "on" | "off"; reason?: CapReason }
export interface EarlierSelection { actions: string[]; saves: string[]; feeds: string[]; triggers: string[] }

export interface AccessRow {
  /** `kind:name`, unique in the list. */
  id: string;
  kind: CapKind;
  name: string;
  /** What it is called on the page. */
  title: string;
  /** What the app can do with it, said as its consequence. */
  effect: string;
  /** In the owner's grant for this revision. */
  granted: boolean;
  /** Declared by the approved view.yaml, so it can be granted. */
  declared: boolean;
  /** Working now: declared, granted and (for a feed or trigger) configured on this machine. */
  on: boolean;
  /** Said when a granted capability does nothing. */
  note?: string;
  /** Granted for an earlier revision of the app: offered, never ticked. */
  earlier: boolean;
}

/** Why nothing of an app runs, whether something is wrong with it, and where it is decided: at this app, or for all of them. */
const CLOSED = {
  none: { words: "This app waits for your approval. Nothing is approved on this computer yet, so the first approval in Review is for all skills, checks and apps together.", wrong: false, all: true },
  corrupt: { words: "This app doesn't run: the record of what you approved is damaged or can't be read. Approve the skills, checks and apps in Review again.", wrong: true, all: true },
  unapproved: { words: "Waiting for approval", wrong: false, all: false },
  damaged: { words: "The approved copy of this app is damaged, so it doesn't run.", wrong: true, all: false },
  invalid: { words: "The approved app is not valid, so it doesn't run.", wrong: true, all: false },
};
export const appReviewHref = (key: string) => `/review?item=${encodeURIComponent(`activation:view:${key}/app`)}`;
export function closedApp(key: string, app: { status: keyof typeof CLOSED; reason?: string }): { words: string; wrong: boolean; href: string } {
  const { words, wrong, all } = CLOSED[app.status];
  return { words: app.reason ? `${words} (${app.reason})` : words, wrong, href: all ? "/review?kind=activation" : appReviewHref(key) };
}

const ACTION: Record<string, [title: string, effect: string]> = {
  "task.get": ["Read project tasks", "See the open and finished tasks of this project."],
  "task.update": ["Change project tasks", "Change a task of this project. It can never move a task to another project or change its mission or roadmap links."],
  "knowledge.propose": ["Suggest knowledge changes", "Suggest a change for your review. Nothing changes before you apply it in Review."],
  "project.data.save": ["Save files", "Save the files named below in this project's own folder on this computer."],
  "project.feed.read": ["Read feeds", "Read the last value of the feeds you grant below."],
  "project.trigger": ["Send requests", "Send a request that you set up to a place outside this computer. Each one asks you first."],
};

const wordsOf = (kind: CapKind, name: string): [title: string, effect: string] =>
  kind === "action" ? ACTION[name] ?? [name, "This version of Dodd doesn't know what it does."]
  : kind === "save" ? [`Save the file “${name}”`, "Write it for this project only, up to 256 KB, in the form that the app declared."]
  : kind === "feed" ? [`Read the feed “${name}”`, "Read the last value of this feed, which you set up for this project."]
  : [`Send the request “${name}”`, "Send it to the place that you set up, once you confirm each one."];

const NOTE: Record<string, string> = {
  "not-configured": "It is not set up on this computer, so it does nothing.",
  "not-declared": "The approved app no longer asks for it.",
  "not-registered": "This version of Dodd has nothing of this name.",
};

/** Granted means in the owner's grant for this revision: working, or granted and set aside for a reason named in `NOTE`. */
const GRANTED_REASONS: ReadonlySet<CapReason | undefined> = new Set([undefined, "not-configured", "not-declared"]);
/** A saved file, a feed and a trigger each work only through the action that carries it. */
const CARRIER: Partial<Record<CapKind, string>> = { save: "project.data.save", feed: "project.feed.read", trigger: "project.trigger" };

/** The capability list as rows, each kind and name in order. A row is On only when it really works: its action too. */
export function accessRows(capabilities: readonly CapabilityInput[], earlier: EarlierSelection | null): AccessRow[] {
  const was = (kind: CapKind, name: string) =>
    Boolean(earlier && (kind === "action" ? earlier.actions : kind === "save" ? earlier.saves : kind === "feed" ? earlier.feeds : earlier.triggers).includes(name));
  const rows = capabilities.map((c): AccessRow => {
    const granted = c.state === "on" ? true : GRANTED_REASONS.has(c.reason);
    const [title, effect] = wordsOf(c.kind, c.name);
    const declared = c.reason !== "not-declared" && c.reason !== "not-registered";
    return {
      id: `${c.kind}:${c.name}`, kind: c.kind, name: c.name, title, effect, granted, declared, on: c.state === "on",
      ...(c.reason && c.reason !== "not-granted" ? { note: NOTE[c.reason] } : {}),
      earlier: !granted && was(c.kind, c.name),
    };
  });
  // The grant lists names and actions separately, but the action route needs both: a granted save, feed or
  // trigger does nothing until the action that carries it is granted and on.
  const working = new Set(rows.filter((r) => r.kind === "action" && r.on).map((r) => r.name));
  for (const r of rows) {
    const carrier = CARRIER[r.kind];
    if (carrier && r.on && !working.has(carrier)) { r.on = false; r.note = `It does nothing without “${ACTION[carrier]![0]}”, which is not granted.`; }
  }
  const order: CapKind[] = ["action", "save", "feed", "trigger"];
  return rows.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name));
}

/** What each action of the app is called, and how much works through it now: itself, and the files, feeds or requests that it carries. */
export type ActionRights = Record<string, { title: string; rights: string[] }>;
export const actionRights = (rows: readonly AccessRow[]): ActionRights =>
  Object.fromEntries(rows.filter((r) => r.kind === "action").map(({ name, title }) => [name, { title, rights: rows.filter((r) => r.on && (r.kind === "action" ? r.name : CARRIER[r.kind]) === name).map((r) => r.id) }]));

export interface GrantBody { actions: string[]; saves: string[]; feeds: string[]; triggers: string[] }

/**
 * The grant that results from adding `add` and removing `remove` (row ids) to what is granted now. Only
 * declared capabilities are sent: the route refuses a name the approved app does not declare, so one that
 * is granted and no longer declared simply drops out on the next click.
 */
export function nextGrant(rows: readonly AccessRow[], add: ReadonlySet<string>, remove: ReadonlySet<string>): GrantBody {
  const keep = rows.filter((r) => r.declared && ((r.granted && !remove.has(r.id)) || add.has(r.id)));
  const names = (kind: CapKind) => keep.filter((r) => r.kind === kind).map((r) => r.name);
  return { actions: names("action"), saves: names("save"), feeds: names("feed"), triggers: names("trigger") };
}
