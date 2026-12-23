// The buttons a Needs-you item carries, as GET /api/brief and the Missions page read them. Plain data.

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
