import type { ElementType, ReactElement } from 'react';
import { iconTree } from '../icons/svg.ts';
import { toReact } from '../react.ts';
import { RunDots, type RunDotsProps } from '../run-dots/RunDots.tsx';
import { glyphTree } from '../status/glyphs.ts';
import { textOf } from '../text.ts';
import { isSafeHref } from '../text-link/tree.ts';

/** `stale` is a source whose last answer is too old, `unavailable` one that can't be read, `recovered` one that failed and is well since. */
export const HEALTH_STATES = ['healthy', 'recovered', 'failed', 'stale', 'unavailable', 'loading'] as const;
export type HealthState = (typeof HEALTH_STATES)[number];

export interface HealthLine {
  /** The source: "Jobs", "Backups". */
  name: string;
  /** Decided by the host. Missing, or a word this version does not know: `unavailable`. */
  state: HealthState | null | undefined;
  /** What is known: "46 of 47 ok in 24h", "stale for 2h". Left out, the state itself is named; an unavailable line names it first in any case. */
  text?: string | null;
  /** At the end of the line: "last 02:00", "maintenance-review · 03:00", or several, such as versions. */
  detail?: string | readonly string[] | null;
  /** The page of what `detail` names, such as the failed run. Without a detail the words of the line are the link. */
  href?: string | null;
  /** The runs behind it: under the line when `dense`, else at its end. */
  runs?: Pick<RunDotsProps, 'runs' | 'label' | 'dense'>;
}

export interface HealthStripProps {
  /** Names the list, for assistive technology. */
  label?: string;
  /** One line per source; an empty one is a source that sent nothing. When all is quiet the host can pass one: `{ name: 'All healthy', state: 'healthy' }`. */
  lines: readonly (HealthLine | null | undefined)[] | null | undefined;
  /** The host's router link. */
  as?: ElementType;
  className?: string;
}

/** Said for a line without a text; a healthy one then shows its name alone. */
const WORDS: Record<HealthState, string> = { healthy: '', recovered: 'ok since', failed: 'failed', stale: 'stale', unavailable: 'status unavailable', loading: 'Loading…' };
/** A circle with a dash: not one of the eight statuses, because nothing is known here. */
const NOTHING_KNOWN = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" focusable="false"><circle cx="8" cy="8" r="5.25" /><path d="M6 8h4" /></svg>
);
const GLYPHS: Record<HealthState, ReactElement | null> = {
  // No check beside the word "failed", and nothing that asks for a look: an arrow back, without a colour.
  recovered: toReact(iconTree('restore')),
  healthy: toReact(glyphTree('done')), failed: toReact(glyphTree('failed')), stale: toReact(glyphTree('waiting')), unavailable: NOTHING_KNOWN, loading: null,
};

function Line({ line, as: Link }: { line: HealthLine | null | undefined; as: ElementType }): ReactElement {
  const { name, state: given, text, detail, href, runs } = line ?? ({} as Partial<HealthLine>);
  const state = HEALTH_STATES.find((s) => s === given) ?? 'unavailable';
  // The text of an unavailable source may be its last good answer, so it never stands alone.
  const said = state === 'loading' ? WORDS.loading : state === 'unavailable' ? [...new Set([WORDS[state], textOf(text)])].filter(Boolean).join(' · ') : textOf(text) || WORDS[state];
  // An older answer is not shown as if it were current: nothing while it loads, no runs when they can't be read now.
  const details = state === 'loading' ? [] : [detail].flat().map(textOf).filter(Boolean);
  const link = href && isSafeHref(href) && state !== 'loading' ? { className: 'dodd-focus', href } : undefined;
  const Words = link && !details.length ? Link : 'span';
  const dots = runs && state !== 'loading' && state !== 'unavailable' ? <RunDots {...runs} /> : null;
  return (
    <li data-state={state}>
      <span data-part="source">
        <span data-part="glyph" aria-hidden="true">{GLYPHS[state]}</span>
        <Words data-part="text" {...(details.length ? undefined : link)}>
          {state === 'loading' ? null : <span data-part="spoken">{`${state}: `}</span>}
          {`${textOf(name) || 'Unknown source'}${said ? ` · ${said}` : ''}`}
        </Words>
      </span>
      {details.length || (dots && !runs?.dense) ? (
        <span data-part="end">
          {link && details.length
            ? <Link data-part="detail" {...link}>{details.join(' · ')}</Link>
            : details.map((d, i) => <span key={i} data-part="detail">{d}</span>)}
          {runs?.dense ? null : dots}
        </span>
      ) : null}
      {runs?.dense && dots ? <span data-part="below">{dots}</span> : null}
    </li>
  );
}

/** Health strip: one line per source, whether it is well, and where to look when it is not. Without a line it is unavailable, never healthy. Style it with `health-strip.css`, `run-dots.css` and `focus.css`. */
export function HealthStrip({ label = 'Health', lines, as = 'a', className }: HealthStripProps): ReactElement {
  const name = textOf(label) || 'Health';
  const shown: (HealthLine | null | undefined)[] = Array.isArray(lines) ? Array.from(lines) : [];
  return (
    <ul className={className ? `dodd-health-strip ${className}` : 'dodd-health-strip'} role="list" aria-label={name}>
      {(shown.length ? shown : [{ name, state: null }]).map((line, i) => <Line key={i} line={line} as={as} />)}
    </ul>
  );
}
