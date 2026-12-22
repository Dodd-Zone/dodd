// Overview widgets (gh-contract 4.8, frames 0015 and 0146): each `ui.widgets[]` entry as a
// card, rendered by Dodd from a project file or a feed's cached value. A widget never runs
// project code. Every state has a word: a revoked feed says so and shows no value.
// Server-safe: no hooks. Styles: app/styles/projects.css.

import type { WidgetState } from "@dodd/project-context/project-feeds";

export interface WidgetCard { id: string; label: string; state: WidgetState; /** How long ago a feed's value was fetched. */ age?: string }

const WORD: Record<WidgetState["state"], string> = {
  ok: "", invalid: "Invalid value", missing: "No data yet", pending: "No value yet: press Refresh", revoked: "Revoked: no longer configured for this project", error: "Could not be read",
};
const STATUS_WORD = { ok: "OK", warn: "Warning", danger: "Problem" } as const;

export function ProjectWidgets({ widgets }: { widgets: WidgetCard[] }) {
  if (!widgets.length) return null;
  return (
    <section className="pj-widgets" aria-label="Widgets">
      {widgets.map(({ id, label, state, age }) => (
        <article key={id} className="pj-widget" data-state={state.state} data-status={state.state === "ok" ? state.value.status : undefined}>
          <h2>{state.state === "ok" && state.value.label ? state.value.label : label}</h2>
          {state.state === "ok" ? (
            <>
              <p className="pj-widget-value">{String(state.value.value)}{state.value.unit ? <span> {state.value.unit}</span> : null}</p>
              <p className="pj-widget-meta">
                {state.value.status ? <span data-tone={state.value.status}>{STATUS_WORD[state.value.status]}</span> : null}
                <span>Updated <time dateTime={state.value.updatedAt}>{state.value.updatedAt.replace("T", " ").slice(0, 16)}</time></span>
                {age ? <span>Fetched {age}</span> : null}
              </p>
            </>
          ) : (
            <p className="pj-widget-meta">{WORD[state.state]}{state.state === "error" || state.state === "invalid" ? ` (${state.reason})` : ""}</p>
          )}
        </article>
      ))}
    </section>
  );
}
