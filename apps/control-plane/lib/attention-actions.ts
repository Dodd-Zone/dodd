// The buttons a Needs-you item carries, and the order they show in. Plain data
// and one pure function, so both the server page and the client inspector can
// use it (components/shell/AttentionActions.tsx holds the client behavior).

export interface AttentionAction {
  label: string;
  /** POSTed as JSON. */
  post?: { url: string; body?: Record<string, unknown> };
  /** A plain link instead of a POST. */
  href?: string;
  /** Asked (an in-app confirm, components/shell/AppDialog.tsx) before posting. */
  confirm?: string;
  tone?: "danger" | "primary";
  /** Ask for text first and send it in body[field]. */
  input?: { field: string; placeholder: string };
}

/** The action Enter runs: Run now when the item has it (the design's primary
 *  for a failing job), else the first action. The rest keep their order. */
export function orderActions(actions: AttentionAction[]): AttentionAction[] {
  const at = actions.findIndex((a) => /^Run now/.test(a.label));
  if (at <= 0) return actions;
  return [actions[at], ...actions.slice(0, at), ...actions.slice(at + 1)];
}
