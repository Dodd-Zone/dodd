import type { ReactElement } from 'react';
import { textOf } from '../text.ts';

/**
 * How a run ended, or that it still runs. `skipped` is a run that never started, also one that was refused. Anything else, such as a
 * state this version does not know, is drawn and called `unknown`: it never counts as ok.
 */
export const RUN_STATES = ['ok', 'failed', 'degraded', 'running', 'skipped', 'unknown'] as const;
export type RunState = (typeof RUN_STATES)[number];

/** One shape per state on a 12 grid (D33). The ring of a running one is open, so that it differs from a skipped one without colour. */
const RING = <circle cx="6" cy="6" r="5" strokeWidth="1.5" />;
const SHAPES: Record<RunState, ReactElement> = {
  ok: <circle cx="6" cy="6" r="6" fill="currentColor" stroke="none" />,
  failed: <path d="M2 2l8 8M10 2l-8 8" strokeWidth="2.25" strokeLinecap="round" />,
  degraded: <>{RING}<path d="M6 1a5 5 0 0 0 0 10z" fill="currentColor" stroke="none" /></>,
  running: <path d="M6 1.25A4.75 4.75 0 1 0 10.75 6" strokeWidth="2.5" />,
  skipped: RING,
  unknown: <path d="M1.5 6h9" strokeWidth="2" />,
};

export interface RunDotsProps {
  /** Oldest first. Null while they can't be read, which is not the same as no runs. */
  runs: readonly (RunState | null | undefined)[] | null | undefined;
  /** What ran, for assistive technology: "Nightly backups". */
  label?: string;
  /** Small dots that wrap, for a day or more of runs. Their text counts the states instead of listing the runs. */
  dense?: boolean;
  loading?: boolean;
  className?: string;
}

/** Run dots: the last runs of a job, one dot each. Style it with `run-dots.css`. */
export function RunDots({ runs, label, dense = false, loading = false, className }: RunDotsProps): ReactElement {
  const name = textOf(label);
  const named = (text: string) => (name ? `${name}, ${text[0].toLowerCase()}${text.slice(1)}` : text);
  const root = { className: className ? `dodd-run-dots ${className}` : 'dodd-run-dots', 'data-dense': dense ? '' : undefined };
  const known = !loading && Array.isArray(runs);
  if (!known || runs.length === 0) {
    const text = loading ? 'Loading…' : known ? 'No runs yet' : 'Runs unavailable';
    return <span {...root} {...(name ? { role: 'img', 'aria-label': named(text) } : undefined)}><span data-part="empty">{text}</span></span>;
  }
  // Array.from also visits the holes of a sparse array.
  const states = Array.from(runs as readonly unknown[], (run) => RUN_STATES.find((state) => state === run) ?? 'unknown');
  const many = states.length === 1 ? '1 run' : `${states.length} runs`;
  const counts = RUN_STATES.map((state) => [states.filter((s) => s === state).length, state] as const).filter(([n]) => n > 0);
  const text = dense ? `${many}: ${counts.map((c) => c.join(' ')).join(', ')}` : `Last ${many.replace(/^1 /, '')}${states.length === 1 ? '' : ', oldest first'}: ${states.join(', ')}`;
  return (
    <span {...root} role="img" aria-label={named(text)}>
      {states.map((state, i) => <svg key={i} data-part="dot" data-state={state} viewBox="0 0 12 12" fill="none" stroke="currentColor" aria-hidden="true" focusable="false">{SHAPES[state]}</svg>)}
    </span>
  );
}
