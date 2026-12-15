// What the Access tab shows and sends (G9; gh-contract 4.5, 4.6). Pure: the page hands in the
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

const ACTION_EFFECT: Record<string, string> = {
  "task.get": "Read this project's tasks.",
  "task.update": "Change a task of this project, with its last-seen revision. It can never move a task to another project or change its mission or roadmap links.",
  "knowledge.propose": "Propose a knowledge change for your review. It never applies: you still click Apply in Review.",
  "project.data.save": "Save the named files below under this project's local folder.",
  "project.feed.read": "Read the cached value of the feeds granted below.",
  "project.trigger": "Send a configured request outside this machine. Every call still asks you first.",
};

export const KIND_WORD: Record<CapKind, string> = { action: "Action", save: "Saved file", feed: "Feed", trigger: "Trigger" };

const effectOf = (kind: CapKind, name: string) =>
  kind === "action" ? ACTION_EFFECT[name] ?? "An action this version of Dodd does not describe."
  : kind === "save" ? `Write “${name}” data for this project only, up to 256 KiB, in the shape the app declared.`
  : kind === "feed" ? `Read the cached value of the “${name}” feed you configured for this project.`
  : `Send the “${name}” request you configured for this project, to its destination, once you confirm each call.`;

const NOTE: Record<string, string> = {
  "not-configured": "Granted, but not set up on this machine, so it does nothing.",
  "not-declared": "Granted before, but the approved app no longer asks for it.",
  "not-registered": "This version of Dodd has no such capability.",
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
    const declared = c.reason !== "not-declared" && c.reason !== "not-registered";
    return {
      id: `${c.kind}:${c.name}`, kind: c.kind, name: c.name, effect: effectOf(c.kind, c.name), granted, declared, on: c.state === "on",
      ...(c.reason && c.reason !== "not-granted" ? { note: NOTE[c.reason] } : {}),
      earlier: !granted && was(c.kind, c.name),
    };
  });
  // The grant lists names and actions separately, but the action route needs both: a granted save, feed or
  // trigger does nothing until the action that carries it is granted and on.
  const working = new Set(rows.filter((r) => r.kind === "action" && r.on).map((r) => r.name));
  for (const r of rows) {
    const carrier = CARRIER[r.kind];
    if (carrier && r.on && !working.has(carrier)) { r.on = false; r.note = `Off: needs ${carrier}, which is not granted.`; }
  }
  const order: CapKind[] = ["action", "save", "feed", "trigger"];
  return rows.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name));
}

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
