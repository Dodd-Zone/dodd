// One plain sentence for a problem, with the raw text kept for a "Details" fold (V60-20, design review S3).
//
// A source's error or a pack validator's message is often a tool's own words: "gh exit 4: To get started with
// GitHub CLI…", "module 'notes' in pack 'notes-pack': job 'stray' is not a job contribution in dodd.pack.yaml;
// it is not loaded". The page leads with one sentence the owner can act on and folds the raw text away.
// Client-safe and pure. Pinned by scripts/plain-problem.selftest.ts.

export interface PlainProblem {
  /** One sentence for the page. */
  lead: string;
  /** The raw text, when the lead is not the whole of it. */
  detail?: string;
}

/** The longest first sentence still shown as the lead. */
const MAX_LEAD = 160;
/** Signs that a sentence is a tool's output, not prose: quoted ids, exit codes, file names, a "key: value" chain. */
const RAW = /'[^']*'|\bexit \d|\.ya?ml\b|\.json\b|[A-Z][A-Z0-9_]{3,}=|:\s|`/;

function firstSentence(text: string): { head: string; rest: string } {
  const m = /^(.+?[.!?])\s+(?=\S)/s.exec(text);
  return m ? { head: m[1], rest: text.slice(m[0].length) } : { head: text, rest: "" };
}

/** A known validator message, as a sentence. */
function known(raw: string): string | null {
  const pack = /\bin pack '([^']+)'/.exec(raw)?.[1];
  const where = pack ? ` in ${pack}` : "";
  const job = /\bjob '([^']+)' is not a job contribution\b/.exec(raw)?.[1];
  if (job) return `Job ${job}${where} is not loaded: its pack does not declare it.`;
  const page = /\bpage '([^']+)' is off: optional pack '([^']+)' is not installed\b/.exec(raw);
  if (page) return `Page ${page[1]}${where} is off until ${page[2]} is installed.`;
  return null;
}

/**
 * Split `raw` into a lead sentence and the rest. A known validator message gets its own sentence; otherwise the
 * first sentence leads when it reads as prose, and `fallback` leads when it does not.
 */
export function plainProblem(raw: string, fallback: string): PlainProblem {
  const text = raw.trim();
  if (!text) return { lead: fallback };
  const k = known(text);
  if (k) return { lead: k, detail: text };
  const { head, rest } = firstSentence(text);
  if (head.length <= MAX_LEAD && !RAW.test(head)) return rest ? { lead: head, detail: rest } : { lead: head };
  return { lead: fallback, detail: text };
}
